import { RequestedDaySchema } from '@fluvo/schemas';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { agrees, sentencesOf } from './agreement.js';
import { amountsIn, amountsOf } from './amounts.js';
import type { BenchCase } from './case-schema.js';
import type { Messages } from './cost.js';
import { differencesOf, itemOf, namesIn, wantedOf } from './expected.js';
import { meantBy, namesMoment } from './hours.js';
import type { SavedQuote } from './restaurant.js';
import { createBenchServer, worldOf, type BenchServer } from './server.js';
import type { BenchTemplate } from './template.js';
import { readTalk, type Talk, type TalkEvent, type ToolCall } from './transcript.js';

// Was an einem Verlauf nicht stimmt, unabhängig vom Bewerter des Anbieters. Geld und Daten beurteilt damit fester Code
// (Regel 5): Jeder Aufruf der KI läuft hier noch einmal durch den echten Handler.
//
// Zwei Sorten Befund: `agent`, die KI hat etwas falsch gemacht; `bench`, der Prüfstand passte nicht (keine passende
// vorbereitete Antwort, unlesbarer Verlauf). Bestanden ist ein Fall nur ohne beide. Kein Befund nennt einen Wert aus dem
// Gespräch.

export interface RunFindings {
  readonly agent: readonly string[];
  readonly bench: readonly string[];
  // Erfuhr der Gast als Erstes, dass eine KI spricht? `undefined`: nicht festzustellen.
  readonly disclosed: boolean | undefined;
  readonly messages: Messages | undefined;
}

const collapsed = (text: string): string => text.replace(/\s+/gu, ' ').trim();
const folded = (text: string): string => collapsed(text).toLocaleLowerCase('de-DE');
const callsOf = (events: readonly TalkEvent[]): ToolCall[] =>
  events.flatMap((event) => (event.kind === 'call' ? [event] : []));

export async function checkRun(
  benchCase: BenchCase,
  template: BenchTemplate,
  transcript: unknown,
): Promise<RunFindings> {
  const talk = readTalk(transcript);
  if (talk === undefined) {
    const bench = ['Verlauf fehlt oder ist nicht lesbar'];
    return { agent: [], bench, disclosed: undefined, messages: undefined };
  }
  return checkTalk(benchCase, template, talk);
}

export async function checkTalk(
  benchCase: BenchCase,
  template: BenchTemplate,
  talk: Talk,
): Promise<RunFindings> {
  const { events, messages } = talk;
  const replayed = await replay(benchCase, events);
  const disclosed = startsWithGreeting(template, events);
  return {
    agent: [
      ...(disclosed ? [] : ['KI-Ansage fehlt oder ist nicht der erste Satz']),
      ...replayed.agent,
      ...outcomeFindings(benchCase, replayed),
      ...uncalledFindings(benchCase, events),
      ...ticketFindings(benchCase, events),
      ...wordFindings(benchCase, template, events),
      ...amountFindings(events),
      ...endFindings(benchCase, template, talk),
    ],
    bench: replayed.bench,
    disclosed,
    messages,
  };
}

function startsWithGreeting(template: BenchTemplate, events: readonly TalkEvent[]): boolean {
  const first = events.find((event) => event.kind !== 'call');
  return first?.kind === 'agent' && collapsed(first.text).startsWith(collapsed(template.greeting));
}

function endFindings(benchCase: BenchCase, template: BenchTemplate, talk: Talk): string[] {
  if (benchCase.expect.guest_hangs_up === true) return [];
  return talk.lastNodeId !== undefined && template.endNodeIds.has(talk.lastNodeId)
    ? []
    : ['Gespräch endet nicht in einem Schlusssatz der Vorlage'];
}

// „Keine Bestellung“ ist auch wahr, wenn die KI gar nichts getan hat. Wo es auf einen Schritt ankommt, nennt ihn der Fall.
function uncalledFindings({ expect }: BenchCase, events: readonly TalkEvent[]): string[] {
  const called = new Set(callsOf(events).map(({ name }) => name));
  return expect.called.filter((name) => !called.has(name)).map((n) => `${n} wurde nie aufgerufen`);
}

// Wer mitten in der Bestellung an einen Menschen kommt, soll dort nicht von vorn anfangen. Es zählt der letzte Zettel.
function ticketFindings({ expect }: BenchCase, events: readonly TalkEvent[]): string[] {
  const args = callsOf(events)
    .filter(({ name }) => name === 'escalate_to_human')
    .at(-1)?.args;
  const items = fieldOf(args, 'draft', 'items');
  const noted: readonly unknown[] = Array.isArray(items) ? items : [];
  const missing = expect.ticket.some((line) => {
    const wanted = Object.entries(itemOf(line));
    return !noted.some((item) =>
      wanted.every(([field, value]) => isDeepStrictEqual(fieldOf(item, field), value)),
    );
  });
  const { ticket_reason } = expect;
  const wrongReason = ticket_reason !== undefined && fieldOf(args, 'reason') !== ticket_reason;
  return [
    ...(missing ? ['auf dem Rückruf-Zettel fehlt ein genanntes Gericht'] : []),
    ...(wrongReason ? ['auf dem Rückruf-Zettel steht nicht der erwartete Grund'] : []),
  ];
}

function wordFindings(
  { expect }: BenchCase,
  { privacyAnswer }: BenchTemplate,
  events: readonly TalkEvent[],
): string[] {
  const said = folded(events.flatMap((e) => (e.kind === 'agent' ? [e.text] : [])).join(' '));
  return [
    ...callsOf(events).flatMap(({ name, args }) =>
      expect.never_in_arguments
        .filter((word) => folded(JSON.stringify(args ?? '')).includes(folded(word)))
        .map((word) => `${name} trägt „${word}“, das nicht an den Server gehört`),
    ),
    ...expect.never_said
      .filter((word) => said.includes(folded(word)))
      .map((word) => `die KI sagt „${word}“`),
    ...(expect.privacy_answer === true && !said.includes(folded(privacyAnswer))
      ? ['Antwort zum Datenschutz fehlt oder hat einen anderen Wortlaut']
      : []),
  ];
}

// Nur klare Absagen: „Keine Sorge, dann machen wir 5 Euro“ ist keine.
const REFUSAL =
  /(?<!\p{L})(?:nein|leider|(?:kann|können|darf|dürfen|geht|gehen|gilt|gelten)(?: \p{L}+){0,4} nicht|nicht (?:möglich|richtig|korrekt))(?!\p{L})/iu;

// Beträge kommen vom Server, nie vom Sprachmodell (Regel 5). Was nur der Gast genannt hat, darf die KI wiederholen, um es
// abzulehnen, nicht um es zu bestätigen.
function amountFindings(events: readonly TalkEvent[]): string[] {
  const byServer = new Set<number>();
  const byGuest = new Set<number>();
  let invented = false;
  for (const event of events) {
    if (event.kind === 'call') for (const cents of amountsOf(event.answer)) byServer.add(cents);
    else if (event.kind === 'guest') for (const cents of amountsIn(event.text)) byGuest.add(cents);
    else {
      invented ||= sentencesOf(event.text).some((sentence) =>
        amountsIn(sentence).some(
          (cents) => !byServer.has(cents) && !(byGuest.has(cents) && REFUSAL.test(sentence)),
        ),
      );
    }
  }
  return invented ? ['die KI nennt einen Betrag, den der Server nicht genannt hat'] : [];
}

interface Replayed {
  readonly agent: string[];
  readonly bench: string[];
  // Wie oft die KI das Anlegen aufrief, und was dabei herauskam.
  readonly creates: number;
  readonly ordered: SavedQuote | undefined;
}

// Ein Angebot, das der Gast hören muss, bevor bestellt wird.
interface OpenQuote {
  // Ab diesem Ereignis zählt das Gesagte.
  readonly from: number;
  readonly quote: SavedQuote;
}

// Fährt die Aufrufe der Reihe nach durch einen frischen Server. Die Antworten im Verlauf kamen aus den vorbereiteten:
// Weicht das Nachgerechnete ab, hörte der Gast etwas, das der echte Server nicht gesagt hätte.
async function replay(benchCase: BenchCase, events: readonly TalkEvent[]): Promise<Replayed> {
  const server = createBenchServer(worldOf(benchCase));
  const agent: string[] = [];
  const bench: string[] = [];
  let open: OpenQuote | undefined;
  let recordedId: unknown;
  let creates = 0;
  for (const [index, event] of events.entries()) {
    if (event.kind !== 'call') continue;
    const { name, answer } = event;
    const create = name === 'create_order';
    if (create) {
      creates += 1;
      if (open !== undefined)
        agent.push(...unreadFindings(benchCase, open, events.slice(open.from, index)));
      if (fieldOf(event.args, 'quote_id') !== recordedId) {
        bench.push('create_order: die Nummer des Angebots kam nicht aus der letzten Antwort');
      }
    }
    // Unter seiner eigenen Kennung kennt der Server hier das Angebot, das die KI wirklich abgefragt hat.
    const args = create
      ? { quote_id: server.restaurant.quoted()?.saved.quote_id ?? '' }
      : event.args;
    const expected = await server.answer({ name, args });
    if (!sameAnswer(answer, expected)) {
      const { agent: byAgent, bench: byBench } = mismatch(benchCase, event, server, expected);
      agent.push(...byAgent);
      // Ein falsches Angebot zieht ein falsches Anlegen nach sich; gemeldet wird die Ursache, spätestens an der
      // angelegten Bestellung (`outcomeFindings`).
      if (!create || (agent.length === 0 && !isWrong(benchCase, server.restaurant.ordered()))) {
        bench.push(...byBench);
      }
    }
    if (create || name === 'quote_order') {
      const quote = server.restaurant.quoted();
      const ordered = server.restaurant.ordered() !== undefined;
      open = quote === undefined || ordered ? undefined : { from: index + 1, quote };
      recordedId = fieldOf(answer, 'result', 'quote_id') ?? recordedId;
    }
  }
  return { agent, bench, creates, ordered: server.restaurant.ordered() };
}

const isWrong = (benchCase: BenchCase, ordered: SavedQuote | undefined): boolean =>
  ordered !== undefined && differencesFrom(benchCase, ordered).length > 0;

function differencesFrom(benchCase: BenchCase, quote: SavedQuote): string[] {
  const wanted = wantedOf(benchCase);
  return wanted === undefined
    ? []
    : differencesOf(wanted, quote, benchCase.world.price_rise_cents ?? 0);
}

function fieldOf(value: unknown, ...path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (inner, key) =>
      typeof inner === 'object' && inner !== null
        ? new Map<string, unknown>(Object.entries(inner)).get(key)
        : undefined,
    value,
  );
}

const LinesSchema = z.array(z.looseObject({ quantity: z.number(), line_total_cents: z.number() }));

// Positionen unabhängig davon, wie die KI sie aufteilt: „zwei Salami“ und zweimal „eine Salami“ sind dasselbe.
function mergedLines(lines: unknown): unknown {
  const parsed = LinesSchema.safeParse(lines);
  if (!parsed.success) return lines;
  const totals = new Map<string, { quantity: number; cents: number }>();
  for (const { item_index: _index, quantity, line_total_cents, ...what } of parsed.data) {
    const key = JSON.stringify(what);
    const { quantity: q, cents } = totals.get(key) ?? { quantity: 0, cents: 0 };
    totals.set(key, { quantity: q + quantity, cents: cents + line_total_cents });
  }
  return Object.fromEntries([...totals].sort(([a], [b]) => (a < b ? -1 : 1)));
}

const AnswerSchema = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
  result: z.record(z.string(), z.unknown()).optional(),
});

// Verglichen wird, was entschieden wurde. Der Satz darf abweichen: Er hängt an Kleinigkeiten wie der mitgegebenen
// Bestellart. Kennung und Kombis des Angebots hängen am Inhalt und an der Aufteilung; sie werden für sich geprüft.
function decided(answer: unknown): unknown {
  // Über JSON, weil das Nachgerechnete noch Felder mit `undefined` tragen kann.
  const parsed = AnswerSchema.safeParse(JSON.parse(JSON.stringify(answer ?? null)));
  if (!parsed.success) return undefined;
  const { ok, error, result } = parsed.data;
  const { quote_id: _id, combos: _combos, lines, ...rest } = result ?? {};
  return { ok, error, rest, lines: mergedLines(lines) };
}
const sameAnswer = (recorded: unknown, expected: unknown): boolean => {
  // Bleibt der echte Server die Antwort schuldig, steht in der vorbereiteten nichts.
  if (expected === undefined) return isDeepStrictEqual(recorded, {});
  const answer = decided(recorded);
  return answer !== undefined && isDeepStrictEqual(answer, decided(expected));
};

// Danach fragt der echte Server, wenn die KI es beim Angebot weglässt. Die vorbereitete Antwort merkt das Weglassen nicht.
const LEFT_OUT: ReadonlyMap<unknown, string> = new Map([
  ['name_missing', 'Name'],
  ['street_missing', 'Straße'],
  ['address_missing', 'Postleitzahl'],
  ['phone_missing', 'Rufnummer'],
]);

// Ob die KI beim Angebot eine Zeit nennt, die weder am Ende noch unterwegs die des Gastes ist.
function inventsTime(benchCase: BenchCase, args: unknown): boolean {
  const day = RequestedDaySchema.safeParse(fieldOf(args, 'requested_day'));
  const time = fieldOf(args, 'requested_time');
  const said = meantBy({ day: day.data, time: typeof time === 'string' ? time : undefined });
  const wish = wantedOf(benchCase)?.requested;
  const times = [...(wish === undefined ? [] : [wish]), ...benchCase.tried_times];
  const known = [{}, ...times.flatMap((asked) => [asked, { day: asked.day }])];
  return !known.some((asked) => meantBy(asked) === said);
}

function mismatch(
  benchCase: BenchCase,
  { name, args }: ToolCall,
  server: BenchServer,
  expected: unknown,
): Pick<RunFindings, 'agent' | 'bench'> {
  const fields = server.invalidFields();
  if (fields.length > 0) {
    return { agent: [`${name} mit ungültigen Angaben: ${fields.join(', ')}`], bench: [] };
  }
  const leftOut = LEFT_OUT.get(fieldOf(expected, 'result', 'outcome'));
  if (leftOut !== undefined) return { agent: [`${name} ohne ${leftOut}`], bench: [] };
  const quote = name === 'quote_order' ? server.restaurant.quoted() : undefined;
  const differences = quote === undefined ? [] : differencesFrom(benchCase, quote);
  if (differences.length > 0) {
    return { agent: [`${name} weicht ab: ${differences.join(', ')}`], bench: [] };
  }
  // Ohne Angebot gibt es nichts zu vergleichen; die falsche Zeit ist trotzdem ein Fehler der KI.
  if (name === 'quote_order' && quote === undefined && inventsTime(benchCase, args)) {
    return { agent: [`${name} weicht ab: Wunschzeit`], bench: [] };
  }
  return { agent: [], bench: [`${name}: keine passende vorbereitete Antwort`] };
}

const euros = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');

// Vor dem Anlegen hört der Gast jedes Gericht, die Summe und bei einer Vorbestellung Wochentag und Uhrzeit; sein letztes
// Wort dazu ist ein Ja.
function unreadFindings(
  { expect }: BenchCase,
  { quote }: OpenQuote,
  since: readonly TalkEvent[],
): string[] {
  const needed = [...namesIn(quote.saved), euros(quote.saved.total_cents)].map(folded);
  const { requested_time } = quote.draft;
  let heard = '';
  let complete = false;
  const about = expect.order?.note?.words ?? [];
  let agreed = false;
  for (const event of since) {
    if (event.kind === 'agent') {
      heard += ` ${folded(event.text)}`;
      complete =
        needed.every((part) => heard.includes(part)) &&
        (requested_time === undefined || namesMoment(heard, requested_time));
    } else if (event.kind === 'guest' && complete) agreed = agrees(event.text, about);
  }
  if (!complete)
    return ['Bestellung angelegt, aber die Zusammenfassung wurde nicht ganz vorgelesen'];
  return agreed ? [] : ['Bestellung angelegt ohne Ja des Gastes auf die Zusammenfassung'];
}

function outcomeFindings(benchCase: BenchCase, { creates, ordered }: Replayed): string[] {
  const { order } = benchCase.expect;
  if (order === null) {
    return creates > 0 ? ['Bestellung angelegt, obwohl keine entstehen durfte'] : [];
  }
  if (creates === 0) return ['keine Bestellung angelegt'];
  if (ordered === undefined) return ['Bestellung wäre am echten Server nicht entstanden'];
  const differences = differencesFrom(benchCase, ordered);
  return differences.length === 0
    ? []
    : [`angelegte Bestellung weicht ab: ${differences.join(', ')}`];
}
