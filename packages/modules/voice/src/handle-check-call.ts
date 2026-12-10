import type { OrderCheckContext } from '@fluvo/core';
import {
  CheckErrorClassSchema,
  CheckMenuItemArgsSchema,
  ContactNameSchema,
  fieldIssuesOf,
  GetCustomerByPhoneArgsSchema,
  GetOpeningStateArgsSchema,
  MAX_CHECK_ISSUES,
  OrderCheckAnswerSchema,
  OrderCheckNameSchema,
  QuoteOrderArgsSchema,
  ValidateAddressArgsSchema,
  type OrderCheckAnswer,
  type OrderCheckName,
  type OrderCheckOutcome,
  type OrderCheckReport,
  type QuoteOrderArgs,
  type SavedOrderQuoteCheck,
} from '@fluvo/schemas';
import type { CheckCallContext, OrderCheckPort, QuoteCallUnavailable } from './check-port.js';
import { speakAddressCheck } from './speech/address.js';
import { speakCustomerCheck } from './speech/customer.js';
import { speakMenuItemCheck } from './speech/menu-item.js';
import { speakOpeningCheck } from './speech/opening.js';
import { speakQuoteSummary, speakSavedQuoteCheck } from './speech/quote-summary.js';

// Ein Aufruf einer Pruef-Funktion durch die KI: Funktionsname und rohe Argumente, so wie der Anbieter sie liefert.
export interface CheckCall {
  readonly name: string;
  readonly args: unknown;
}

// `report`: eine Meldung je Aufruf, nur Funktion, Ergebnis-Code, Dauer, Anruf-ID und bei einem Fehler dessen Klasse.
// Laut Vertrag wirft `report` nicht; tut es doch, geht der Fehler einmal an den Aufrufer, ohne zweite Meldung.
// `elapsedMs`: eine monotone Uhr in Millisekunden fuer die Dauer.
export interface CheckCallDeps {
  readonly checks: OrderCheckPort;
  readonly report: (entry: OrderCheckReport) => void;
  readonly elapsedMs: () => number;
}

// `say` ist immer an den Anrufer gerichtet; was die KI tun soll, steht nur in `next_step`.
const SAY_HANDING_OVER = 'Einen Moment bitte, ich verbinde Sie mit dem Restaurant.';
const SAY_CHECK_FAILED = 'Das kann ich gerade nicht prüfen. Ich verbinde Sie mit dem Restaurant.';

// Was der Aufruf ergab und was davon in die Meldung geht.
interface Handled {
  readonly tool: OrderCheckName | 'unknown';
  readonly outcome: OrderCheckOutcome;
  readonly errorClass?: string;
  readonly answer: OrderCheckAnswer;
}

// Zod an der Grenze, dann der Kern, dann der Satz, dann die fertige Antwort noch einmal gegen ihr Schema. Erwartbares
// (unbekannte Funktion, ungueltige Argumente, ein Fehler im Kern) kommt als typisierte Antwort zurueck, damit die KI
// weiss, was sie sagen soll. Gemeldet wird genau einmal, nach dem Aufruf.
export async function handleCheckCall(
  call: CheckCall,
  ctx: CheckCallContext,
  deps: CheckCallDeps,
): Promise<OrderCheckAnswer> {
  const started = deps.elapsedMs();
  const handled = await handle(call, ctx, deps.checks);
  deps.report({
    tool: handled.tool,
    outcome: handled.outcome,
    ms: Math.max(0, Math.round(deps.elapsedMs() - started)),
    call_id: ctx.callId,
    ...(handled.errorClass === undefined ? {} : { error_class: handled.errorClass }),
  });
  return handled.answer;
}

async function handle(
  call: CheckCall,
  ctx: CheckCallContext,
  checks: OrderCheckPort,
): Promise<Handled> {
  // Ueber das Schema, nicht ueber einen Objekt-Schluessel: `toString` oder `__proto__` sind keine Funktion. Der Name
  // selbst kommt nie zurueck, er kann alles enthalten.
  const name = OrderCheckNameSchema.safeParse(call.name);
  if (!name.success) return unknownTool();
  const tool = name.data;
  // Genau Uhr und Rufnummer des Servers, sonst nichts aus dem Anruf.
  const checkCtx: OrderCheckContext = { now: ctx.now, callerPhone: ctx.callerPhone };
  let built: OrderCheckAnswer;
  try {
    const answered =
      tool === 'quote_order'
        ? await answerQuoteOrder(call.args, { ...checkCtx, callId: ctx.callId }, checks)
        : await answerOf(tool, call.args, checkCtx, checks);
    if ('unavailable' in answered) return failed(tool, answered.unavailable);
    built = answered;
  } catch (error: unknown) {
    // Die Meldung eines Fehlers im Kern kann Personendaten tragen (etwa eine Zeile aus der Datenbank); sie geht weder
    // an die KI noch in die Meldung, nur die Klasse des Fehlers. Die KI uebergibt an das Restaurant.
    return failed(tool, errorClassOf(error));
  }
  // Nur, was die Antwort kennt, verlaesst den Server: ein Feld zu viel (etwa eine Rufnummer aus dem Kern) oder ein zu
  // langer Satz wird nicht durchgereicht.
  const checked = OrderCheckAnswerSchema.safeParse(built);
  if (!checked.success) return failed(tool, 'invalid_answer');
  const answer = checked.data;
  return { tool, outcome: answer.ok ? answer.result.outcome : answer.error, answer };
}

function unknownTool(): Handled {
  return {
    tool: 'unknown',
    outcome: 'unknown_tool',
    answer: { ok: false, error: 'unknown_tool', next_step: 'hand_to_human', say: SAY_HANDING_OVER },
  };
}

// Die Antwort, wenn ein Aufruf nicht rechtzeitig oder gar nicht beantwortet werden kann (harte Frist, Fehler vor der
// Pruefung, Agent ohne Restaurant, Drossel): wie ein Fehler im Kern, die KI uebergibt an das Restaurant.
export function handOverAnswer(call: CheckCall): {
  readonly tool: OrderCheckName | 'unknown';
  readonly answer: OrderCheckAnswer;
} {
  const name = OrderCheckNameSchema.safeParse(call.name);
  const handled = name.success ? failed(name.data, 'hand_over') : unknownTool();
  return { tool: handled.tool, answer: handled.answer };
}

function failed(tool: OrderCheckName, errorClass: string): Handled {
  return {
    tool,
    outcome: 'check_failed',
    errorClass,
    answer: {
      ok: false,
      tool,
      error: 'check_failed',
      next_step: 'hand_to_human',
      say: SAY_CHECK_FAILED,
    },
  };
}

// Die Klasse, nie die Meldung; ein Name, der kein schlichter Bezeichner ist, gilt als unbenannt.
export function errorClassOf(error: unknown): string {
  if (!(error instanceof Error)) return 'non_error';
  return CheckErrorClassSchema.safeParse(error.name).success ? error.name : 'unnamed_error';
}

type Answered = Extract<OrderCheckAnswer, { readonly ok: true }>;
type Rejected = Extract<OrderCheckAnswer, { readonly error: 'invalid_arguments' }>;

// Ein abgelehntes Argument nur mit Pfad und Code, nie mit dem Wert.
function rejected(tool: OrderCheckName, error: Parameters<typeof fieldIssuesOf>[0]): Rejected {
  return {
    ok: false,
    tool,
    error: 'invalid_arguments',
    // Die KI berichtigt ihren Aufruf; dem Anrufer ist dazu nichts zu sagen.
    next_step: 'retry_call',
    issues: fieldIssuesOf(error).slice(0, MAX_CHECK_ISSUES),
    say: '',
  };
}

// `quote_order` legt ein Angebot ab (ADR 0070). Jede Antwort ohne neues Angebot heisst, die Bestellung hat sich
// geaendert: ungueltige Argumente, ein fehlender Name, eine fehlende Strasse oder Postleitzahl. Dann macht der Handler die
// aelteren Angebote des Gespraechs ungueltig, bevor er antwortet; dabei steht auch fest, ob der Anruf diesem Restaurant
// gehoert und noch laeuft. Ist er fremd, beendet oder belegt, uebergibt die KI, statt nachzufragen. Den Namen bereinigt
// er, wie Sprache ihn liefert; ob einer noetig ist, sagt die Regel des Kerns mit der Einstellung des Restaurants.
async function answerQuoteOrder(
  raw: unknown,
  ctx: CheckCallContext,
  checks: OrderCheckPort,
): Promise<Answered | Rejected | QuoteCallUnavailable> {
  const tool = 'quote_order';
  const parsed = QuoteOrderArgsSchema.safeParse(raw);
  if (!parsed.success) {
    return (await checks.supersedeQuotes(ctx)) ?? rejected(tool, parsed.error);
  }
  const args = withSpokenNameCleaned(parsed.data);
  const missing = await missingOf(args, checks);
  if (missing !== undefined) {
    return (
      (await checks.supersedeQuotes(ctx)) ?? {
        ok: true,
        tool,
        result: missing,
        say: speakSavedQuoteCheck(missing),
      }
    );
  }
  const saved = await checks.saveQuote(args, ctx);
  if ('unavailable' in saved) return saved;
  const say = speakSavedQuoteCheck(saved);
  if (saved.outcome === 'ok') {
    return { ok: true, tool, result: saved, say, summary: speakQuoteSummary(saved, args) };
  }
  if (saved.next_step === 'hand_to_human') {
    return { ok: true, tool, result: saved, next_step: 'hand_to_human', say };
  }
  return { ok: true, tool, result: saved, say };
}

// Ein Punkt oder Leerraum am Rand ist Satzzeichen, kein Teil des Namens. Was danach nicht als Name des Entwurfs taugt
// (leer, ein Kombinationszeichen am Anfang), ist kein Name: dieselbe Regel wie fuer den Entwurf (`ContactNameSchema`).
function withSpokenNameCleaned(args: QuoteOrderArgs): QuoteOrderArgs {
  if (args.contact_name === undefined) return args;
  const { contact_name: spoken, ...rest } = args;
  const name = ContactNameSchema.safeParse(spoken.replace(/^[\s.]+|[\s.]+$/gu, ''));
  return name.success ? { ...rest, contact_name: name.data } : rest;
}

// Der Name, wenn das Restaurant fuer die Bestellart einen erwartet; bei Lieferung dazu die volle Adresse.
type Missing = Extract<
  SavedOrderQuoteCheck,
  { readonly outcome: 'name_missing' | 'street_missing' | 'address_missing' }
>;

async function missingOf(
  args: QuoteOrderArgs,
  checks: OrderCheckPort,
): Promise<Missing | undefined> {
  if (args.contact_name === undefined && (await checks.expectsContactName(args.order_type))) {
    return { outcome: 'name_missing', next_step: 'ask_name' };
  }
  if (args.order_type !== 'delivery') return undefined;
  const address = args.delivery_address;
  if (address === undefined) return { outcome: 'address_missing', next_step: 'ask_postal_code' };
  if (address.street === undefined || address.house_number === undefined) {
    return { outcome: 'street_missing', next_step: 'ask_street' };
  }
  return undefined;
}

async function answerOf(
  tool: Exclude<OrderCheckName, 'quote_order'>,
  raw: unknown,
  ctx: OrderCheckContext,
  checks: OrderCheckPort,
): Promise<Answered | Rejected> {
  switch (tool) {
    case 'check_menu_item': {
      const args = CheckMenuItemArgsSchema.safeParse(raw);
      if (!args.success) return rejected(tool, args.error);
      const result = await checks.checkMenuItem(args.data, ctx);
      return { ok: true, tool, result, say: speakMenuItemCheck(result) };
    }
    case 'validate_address': {
      const args = ValidateAddressArgsSchema.safeParse(raw);
      if (!args.success) return rejected(tool, args.error);
      const result = await checks.checkDeliveryAddress(args.data);
      return { ok: true, tool, result, say: speakAddressCheck(result) };
    }
    case 'get_opening_state': {
      const args = GetOpeningStateArgsSchema.safeParse(raw);
      if (!args.success) return rejected(tool, args.error);
      const result = await checks.checkOpeningState(ctx);
      return { ok: true, tool, result, say: speakOpeningCheck(result) };
    }
    case 'get_customer_by_phone': {
      const args = GetCustomerByPhoneArgsSchema.safeParse(raw);
      if (!args.success) return rejected(tool, args.error);
      const result = await checks.findKnownCustomer(ctx);
      return { ok: true, tool, result, say: speakCustomerCheck(result) };
    }
  }
}
