import type { OrderCheckContext } from '@fluvo/core';
import {
  CheckErrorClassSchema,
  CheckMenuItemArgsSchema,
  ContactNameSchema,
  CreateOrderArgsSchema,
  dialablePhoneKeyOf,
  fieldIssuesOf,
  GetCustomerByPhoneArgsSchema,
  GetOpeningStateArgsSchema,
  MAX_CHECK_ISSUES,
  OrderCheckAnswerSchema,
  OrderTypeSchema,
  QuoteOrderArgsSchema,
  SpokenConsentSchema,
  ValidateAddressArgsSchema,
  VoiceFunctionNameSchema,
  type AddressCheck,
  type CheckFlag,
  type CreateOrderArgs,
  type OrderCheckAnswer,
  type OrderCheckName,
  type OrderCheckOutcome,
  type OrderCheckReport,
  type QuoteOrderArgs,
  type RememberCustomerConsent,
  type SavedOrderQuoteCheck,
  type SavedQuoteDraft,
  type ValidateAddressArgs,
  type VoiceFunctionName,
  type ZoneProblem,
} from '@fluvo/schemas';
import type {
  CallbackTicketOpened,
  CallUnavailable,
  CheckCallContext,
  OrderCallUnavailable,
  OrderCheckPort,
  OrderSeal,
  OrderSealing,
  QuoteSeal,
} from './check-port.js';
import { createHash } from 'node:crypto';
import { breakLoop } from './break-loop.js';
import type { CallRepeats } from './call-repeats.js';
import { asksForDrink } from './drink-words.js';
import { readEscalation, type EscalationRequest } from './escalation-args.js';
import { ownField } from './own-field.js';
import { speakCreateOrderCheck } from './speech/create-order.js';
import { speakAddressCheck } from './speech/address.js';
import { speakCustomerCheck } from './speech/customer.js';
import { speakMenuItemCheck } from './speech/menu-item.js';
import { speakOpeningCheck } from './speech/opening.js';
import {
  speakReadBack,
  summaryPartsOf,
  speakSavedQuoteCheck,
  type PhoneReadBack,
} from './speech/quote-summary.js';

// Ein Aufruf einer Pruef-Funktion durch die KI: Funktionsname und rohe Argumente, so wie der Anbieter sie liefert.
export interface CheckCall {
  readonly name: string;
  readonly args: unknown;
}

// `report`: eine Meldung je Aufruf, nur Funktion, Ergebnis-Code, Dauer, Anruf-ID und bei einem Fehler dessen Klasse;
// dazu bei einem unerwarteten Fehler von `create_order` oder `escalate_to_human` das Fehlerobjekt selbst, damit der Meldeweg Klasse und
// SQLSTATE kennt (nie seine Meldung). Laut Vertrag wirft `report` nicht; tut es doch, geht der Fehler einmal an den
// Aufrufer, ohne zweite Meldung.
// `elapsedMs`: eine monotone Uhr in Millisekunden fuer die Dauer; `startedMs` ihr Wert beim Eingang des Aufrufs.
// `checkAnswer`: prueft eine fertige Antwort gegen ihr Schema und gibt sie zurueck, oder `undefined`, wenn sie ihre
// Form verletzt (im Betrieb `checkAnswerBySchema`). Dieselbe Pruefung entscheidet, ob ein neues Angebot oder eine neue
// Bestellung festgeschrieben wird (`QuoteSeal`, `OrderSeal`). Tests reichen hier eine scheiternde herein.
// `expired`: ob die Frist des Aufrufs um ist; danach schreibt `quote_order` kein Angebot mehr fest, die Antwort erreicht
// ohnehin niemanden mehr.
// `repeats`: was sich der Server zu diesem Anruf dieses Restaurants merkt: wie oft er schon an derselben Stelle war
// (`breakLoop`) und welche Zone die Adresspruefung bestaetigt hat.
export interface CheckCallDeps {
  readonly checks: OrderCheckPort;
  readonly report: (entry: OrderCheckReport, error?: unknown) => void;
  readonly elapsedMs: () => number;
  readonly startedMs: number;
  readonly checkAnswer: (answer: OrderCheckAnswer) => OrderCheckAnswer | undefined;
  readonly expired: () => boolean;
  readonly repeats: CallRepeats;
}

export function checkAnswerBySchema(answer: OrderCheckAnswer): OrderCheckAnswer | undefined {
  const checked = OrderCheckAnswerSchema.safeParse(answer);
  return checked.success ? checked.data : undefined;
}

// `create_order` hat keine Antwort, die stimmt: Der Anruf ist belegt (eine Sperrfrist lief ab, vielleicht legt gerade
// ein anderer Aufruf die Bestellung an), oder das Anlegen scheiterte unerwartet (`failed`) und die Bestellung kann
// angelegt sein oder nicht. Ebenso `escalate_to_human` mit dem Rueckruf-Zettel. Die Route antwortet 503, und Retell
// wiederholt.
export interface OrderCallPending {
  readonly unavailable: 'conversation_busy' | 'failed';
}

// `say` ist immer an den Anrufer gerichtet; was die KI tun soll, steht nur in `next_step`.
const SAY_HANDING_OVER = 'Einen Moment bitte, ich verbinde Sie mit dem Restaurant.';
const SAY_PHONE_UNCLEAR =
  'Die Rufnummer habe ich leider nicht richtig verstanden. Nennen Sie sie mir bitte noch einmal?';
const SAY_CHECK_FAILED = 'Das kann ich gerade nicht prüfen. Ich verbinde Sie mit dem Restaurant.';

// Was der Aufruf ergab und was davon in die Meldung geht.
interface Handled {
  readonly tool: VoiceFunctionName | 'unknown';
  readonly outcome: OrderCheckOutcome;
  readonly errorClass?: string;
  readonly error?: unknown;
  readonly flag?: CheckFlag;
  readonly invalidFields?: readonly string[];
  readonly reason?: ZoneProblem;
  readonly answer: OrderCheckAnswer | OrderCallPending;
}

// Zod an der Grenze, dann der Kern, dann der Satz, dann die fertige Antwort noch einmal gegen ihr Schema. Erwartbares
// (unbekannte Funktion, ungueltige Argumente, ein Fehler im Kern) kommt als typisierte Antwort zurueck, damit die KI
// weiss, was sie sagen soll. Gemeldet wird genau einmal, nach dem Aufruf. Nur `create_order` und `escalate_to_human`
// koennen statt einer Antwort `OrderCallPending` ergeben.
export async function handleFunctionCall(
  call: CheckCall,
  ctx: CheckCallContext,
  deps: CheckCallDeps,
): Promise<OrderCheckAnswer | OrderCallPending> {
  const started = deps.startedMs;
  const handled = await handle(call, ctx, deps);
  deps.report(
    {
      tool: handled.tool,
      outcome: handled.outcome,
      ms: Math.max(0, Math.round(deps.elapsedMs() - started)),
      call_id: ctx.callId,
      ...(handled.errorClass === undefined ? {} : { error_class: handled.errorClass }),
      ...(handled.flag === undefined ? {} : { flag: handled.flag }),
      ...(handled.invalidFields === undefined ? {} : { invalid_fields: handled.invalidFields }),
      ...(handled.reason === undefined ? {} : { reason: handled.reason }),
    },
    handled.error,
  );
  return handled.answer;
}

// Warum keine Antwort mit Ergebnis entstand; wird zur Klasse in der Meldung.
interface Failure {
  readonly failedAs: string;
}

async function handle(
  call: CheckCall,
  ctx: CheckCallContext,
  deps: CheckCallDeps,
): Promise<Handled> {
  // Ueber das Schema, nicht ueber einen Objekt-Schluessel: `toString` oder `__proto__` sind keine Funktion. Der Name
  // selbst kommt nie zurueck, er kann alles enthalten.
  const name = VoiceFunctionNameSchema.safeParse(call.name);
  if (!name.success) return unknownTool();
  const tool = name.data;
  const { checkAnswer } = deps;
  // Genau Uhr und Rufnummer des Servers, sonst nichts aus dem Anruf.
  const checkCtx: OrderCheckContext = { now: ctx.now, callerPhone: ctx.callerPhone };
  const callCtx: CheckCallContext = { ...checkCtx, callId: ctx.callId };
  if (tool === 'escalate_to_human') {
    return answerEscalation(call.args, callCtx, deps.checks, checkAnswer);
  }
  let built: OrderCheckAnswer;
  let flag: CheckFlag | undefined;
  try {
    const answered =
      tool === 'quote_order'
        ? await answerQuoteOrder(call.args, callCtx, deps, checkAnswer, () => {
            flag = 'confirmed_place_used';
          })
        : tool === 'create_order'
          ? await answerCreateOrder(call.args, callCtx, deps, checkAnswer, () => {
              flag = 'consent_ignored';
            })
          : await answerOf(tool, call.args, checkCtx, deps);
    if ('busy' in answered) {
      return { tool, outcome: 'order_unavailable', answer: { unavailable: 'conversation_busy' } };
    }
    if ('failedAs' in answered) return failed(tool, answered.failedAs);
    const next = breakLoop(answered, deps.repeats, {
      dishes: dishesIn(call.args),
      aboutDrink: asksForDrink(call.args),
    });
    if ('failedAs' in next) return failed(tool, next.failedAs);
    if (next.repeated) flag = 'asked_repeatedly';
    built = next.answer;
  } catch (error: unknown) {
    // Die Meldung eines Fehlers im Kern kann Personendaten tragen (etwa eine Zeile aus der Datenbank); sie geht weder
    // an die KI noch in die Meldezeile, nur die Klasse des Fehlers. Die KI uebergibt an das Restaurant. Bei
    // `create_order` ist der Ausgang unklar (die Bestellung kann angelegt sein): keine Uebergabe, sondern 503 und eine
    // Wiederholung; das Fehlerobjekt geht an die Meldung.
    if (tool === 'create_order') {
      return {
        tool,
        outcome: 'order_unavailable',
        errorClass: errorClassOf(error),
        error,
        answer: { unavailable: 'failed' },
      };
    }
    return failed(tool, errorClassOf(error));
  }
  // Nur, was die Antwort kennt, verlaesst den Server: ein Feld zu viel (etwa eine Rufnummer aus dem Kern) oder ein zu
  // langer Satz wird nicht durchgereicht.
  const answer = checkAnswer(built);
  if (answer === undefined) return failed(tool, 'invalid_answer');
  if (answer.ok && answer.result.outcome === 'order_rejected') {
    // Erwartbar: Der Code des Kerns steht als Klasse in der Meldezeile.
    return { tool, outcome: 'order_rejected', errorClass: answer.result.reason, answer };
  }
  const reason = answer.ok ? zoneProblemOf(answer.result) : undefined;
  return {
    tool,
    outcome: answer.ok ? answer.result.outcome : answer.error,
    ...(flag === undefined ? {} : { flag }),
    ...(reason === undefined ? {} : { reason }),
    ...(!answer.ok && answer.error === 'invalid_arguments'
      ? { invalidFields: answer.issues.map((issue) => `${issue.path}:${issue.code}`) }
      : {}),
    answer,
  };
}

// Warum sich ein Ort nicht zuordnen liess, nur als Code.
function zoneProblemOf(result: Answered['result']): ZoneProblem | undefined {
  if (result.outcome === 'zone_unavailable') return result.reason;
  return result.outcome === 'ambiguous' && 'reason' in result ? result.reason : undefined;
}

// `escalate_to_human` (ADR 0074): Vor der Uebergabe entsteht der Rueckruf-Zettel. Kein Argument ist ungueltig: Was nicht
// lesbar ist, fehlt am Zettel, und die Meldung traegt `ticket_incomplete`. Ob er steht, muss die KI wissen, darum gibt
// es bei belegtem Anruf und unerwartetem Fehler keine Antwort, sondern 503 und eine Wiederholung. Die Kennung eines
// fremden Anrufs wird auch beim zweiten Mal nicht die eigene: Dort uebergibt die KI ohne Zettel.
async function answerEscalation(
  raw: unknown,
  ctx: CheckCallContext,
  checks: OrderCheckPort,
  checkAnswer: (answer: OrderCheckAnswer) => OrderCheckAnswer | undefined,
): Promise<Handled> {
  const tool = 'escalate_to_human';
  const outcome = 'ticket_unavailable';
  try {
    const request = readEscalation(raw);
    const opened = await checks.openCallbackTicket(request, ctx);
    if ('unavailable' in opened) {
      if (opened.unavailable === 'foreign_call') return failed(tool, opened.unavailable);
      return { tool, outcome, answer: { unavailable: 'conversation_busy' } };
    }
    const answer = checkAnswer({
      ok: true,
      tool,
      result: {
        outcome: opened.outcome,
        next_step: 'proceed',
        // Einen erledigten Zettel sieht niemand mehr auf der offenen Liste: Die KI sagt dann keinen Rueckruf zu.
        has_callback_number: opened.has_callback_number && !opened.resolved ? 'ja' : 'nein',
      },
      say: '',
    });
    if (answer === undefined) return failed(tool, 'invalid_answer');
    const flag = ticketFlagOf(request, opened);
    return { tool, outcome: opened.outcome, ...(flag === undefined ? {} : { flag }), answer };
  } catch (error: unknown) {
    return {
      tool,
      outcome,
      errorClass: errorClassOf(error),
      error,
      answer: { unavailable: 'failed' },
    };
  }
}

// Was am Zettel fehlt. Bei einer Wiederholung bleibt der erste Zettel, wie er ist, bis auf eine fehlende Rufnummer: Was
// dieser Aufruf schickte, steht womoeglich nicht darauf. Ist er schon erledigt, sieht die neue Uebergabe niemand.
function ticketFlagOf(
  request: EscalationRequest,
  opened: CallbackTicketOpened,
): CheckFlag | undefined {
  if (opened.resolved) return 'ticket_already_resolved';
  if (!opened.created) return opened.number_added ? 'ticket_number_added' : 'ticket_repeated';
  return request.incomplete === true || opened.dropped_count > 0 ? 'ticket_incomplete' : undefined;
}

function unknownTool(): Handled & { readonly answer: OrderCheckAnswer } {
  return {
    tool: 'unknown',
    outcome: 'unknown_tool',
    answer: { ok: false, error: 'unknown_tool', next_step: 'hand_to_human', say: SAY_HANDING_OVER },
  };
}

// Die Antwort, wenn ein Aufruf nicht rechtzeitig oder gar nicht beantwortet werden kann (harte Frist, Fehler vor der
// Pruefung, Agent ohne Restaurant, Drossel): wie ein Fehler im Kern, die KI uebergibt an das Restaurant.
export function handOverAnswer(call: CheckCall): {
  readonly tool: VoiceFunctionName | 'unknown';
  readonly answer: OrderCheckAnswer;
} {
  const name = VoiceFunctionNameSchema.safeParse(call.name);
  const handled = name.success ? failed(name.data, 'hand_over') : unknownTool();
  return { tool: handled.tool, answer: handled.answer };
}

function failed(
  tool: VoiceFunctionName,
  errorClass: string,
): Handled & { readonly answer: OrderCheckAnswer } {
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
function rejected(tool: VoiceFunctionName, error: Parameters<typeof fieldIssuesOf>[0]): Rejected {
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
// geaendert: ungueltige Argumente, ein fehlender Name, eine fehlende Rufnummer, Strasse oder Postleitzahl. Dann macht
// der Handler die aelteren Angebote des Gespraechs ungueltig, bevor er antwortet; dabei steht auch fest, ob der Anruf
// diesem Restaurant gehoert und noch laeuft. Ist er fremd, beendet oder belegt, uebergibt die KI, statt nachzufragen.
// Den Namen bereinigt er, wie Sprache ihn liefert; ob einer noetig ist, sagt die Regel des Kerns mit der Einstellung
// des Restaurants. Leere Felder der Adresse und eine Adresse bei Abholung entfernt er schon vor der Schemapruefung
// (`withSpokenGapsDropped`).
//
// Ein Angebot wird erst festgeschrieben, wenn seine Antwort mit Zusammenfassung gebaut ist und ihre Pruefung bestanden
// hat, und nur, solange die Frist laeuft: Der Port ruft dafuer das Siegel in seiner Transaktion auf.
//
// Lehnt das Siegel ab oder wirft es, ist nichts Neues festgeschrieben, aber die Bestellung hat sich trotzdem geaendert:
// Der Port hat die aelteren Angebote in derselben Transaktion schon ungueltig gemacht, `create_order` legt keines davon
// mehr an. Ein Wurf endet wie jeder Fehler im Kern in der Uebergabe.
async function answerQuoteOrder(
  raw: unknown,
  callCtx: CheckCallContext,
  deps: CheckCallDeps,
  checkAnswer: (answer: OrderCheckAnswer) => OrderCheckAnswer | undefined,
  onConfirmedPlace: () => void,
): Promise<OrderCheckAnswer | Failure> {
  const tool = 'quote_order';
  const { checks } = deps;
  const parsed = QuoteOrderArgsSchema.safeParse(withSpokenGapsDropped(raw));
  if (!parsed.success) {
    return failureOf(await checks.supersedeQuotes(callCtx)) ?? rejected(tool, parsed.error);
  }
  const ctx = await withGuestPhoneOnly(callCtx, checks);
  const spokenPhone = parsed.data.contact_phone;
  const args = withUsablePhoneOnly(withSpokenNameCleaned(parsed.data), ctx.callerPhone);
  const missing =
    (await missingOf(args, ctx.callerPhone, checks)) ??
    missingPhoneOf(args, spokenPhone, ctx, deps.repeats);
  if (missing !== undefined) {
    return (
      failureOf(await checks.supersedeQuotes(ctx)) ?? {
        ok: true,
        tool,
        result: missing,
        say:
          missing.outcome === 'phone_missing' && spokenPhone !== undefined
            ? SAY_PHONE_UNCLEAR
            : speakSavedQuoteCheck(missing, ctx.now),
      }
    );
  }
  let sealedAnswer: OrderCheckAnswer | undefined;
  let refusal: string | undefined;
  const named = args.order_type === 'delivery' ? args.delivery_address : undefined;
  const confirmedZoneId =
    named?.street === undefined ? undefined : deps.repeats.confirmedZone.of(named.street);
  const seal: QuoteSeal = (saved, draft) => {
    if (deps.expired()) {
      refusal = 'deadline_passed';
      return false;
    }
    const said = { ok: true, tool, say: speakSavedQuoteCheck(saved, ctx.now) } as const;
    if (saved.outcome === 'ok') {
      const { parts, summary } = speakReadBack(
        saved,
        draft,
        phoneReadBackOf(draft, ctx, spokenPhone),
      );
      const summary_parts = summaryPartsOf(parts);
      sealedAnswer = checkAnswer({ ...said, result: saved, summary, summary_parts });
    } else {
      sealedAnswer = checkAnswer({ ...said, result: saved });
    }
    if (sealedAnswer === undefined) refusal = 'invalid_answer';
    // Dass der bestaetigte Ort die Angabe der KI ersetzt hat, soll im Betrieb sichtbar sein, ohne den Ort zu nennen.
    const placed = draft.order_type === 'delivery' ? draft.delivery_address : undefined;
    if (confirmedZoneId !== undefined && placed?.city_district !== named?.city_district) {
      onConfirmedPlace();
    }
    return sealedAnswer !== undefined;
  };
  const quoted = await checks.saveQuote(args, ctx, seal, confirmedZoneId);
  if ('unavailable' in quoted) {
    if (quoted.unavailable !== 'not_sealed') return { failedAs: quoted.unavailable };
    return { failedAs: refusal ?? 'not_sealed' };
  }
  const saved = askedForDistrictOnce(quoted, deps.repeats);
  const say = speakSavedQuoteCheck(saved, ctx.now);
  if (saved.outcome === 'ok' || saved.outcome === 'combo_hint') {
    // Ein Angebot oder ein Hinweis ohne Siegel ist festgeschrieben, ohne dass seine Antwort geprueft war: ein Fehler des Ports.
    return sealedAnswer ?? { failedAs: 'not_sealed' };
  }
  if (saved.next_step === 'hand_to_human') {
    return { ok: true, tool, result: saved, next_step: 'hand_to_human', say };
  }
  return { ok: true, tool, result: saved, say };
}

function failureOf(unavailable: CallUnavailable | undefined): Failure | undefined {
  return unavailable === undefined ? undefined : { failedAs: unavailable.unavailable };
}

// `create_order` nach dem Ja (ADR 0070 Punkt 3): nur die Nummer des Angebots aus den Argumenten, alles andere vom Server.
// Was der Port festschreibt — eine neue Bestellung oder nach einer Preisaenderung ein neues Angebot —, schreibt er erst
// fest, wenn die Antwort darauf gebaut ist und ihre Pruefung bestanden hat. Ein neues Angebot nur, solange die Frist
// laeuft; eine Bestellung auch danach, denn die Wiederholung von Retell findet sie ueber die Nummer. Ein belegter Anruf
// ergibt keine Antwort (`busy`), die Route antwortet dann 503. Eine Ablehnung des Kerns (`order_rejected`) ist eine
// Antwort mit eigenem Satz und Uebergabe.
async function answerCreateOrder(
  raw: unknown,
  ctx: CheckCallContext,
  deps: CheckCallDeps,
  checkAnswer: (answer: OrderCheckAnswer) => OrderCheckAnswer | undefined,
  onConsentIgnored: () => void,
): Promise<OrderCheckAnswer | Failure | { readonly busy: true }> {
  const tool = 'create_order';
  const parsed = CreateOrderArgsSchema.safeParse(raw);
  if (!parsed.success) return rejected(tool, parsed.error);
  let sealedAnswer: OrderCheckAnswer | undefined;
  let refusal: string | undefined;
  const seal: OrderSeal = (sealing) => {
    if (sealing.check.outcome === 'total_changed' && deps.expired()) {
      refusal = 'deadline_passed';
      return false;
    }
    sealedAnswer = checkAnswer(createdAnswerOf(sealing, ctx));
    if (sealedAnswer === undefined) refusal = 'invalid_answer';
    return sealedAnswer !== undefined;
  };
  const consent = await consentOf(parsed.data, ctx, deps.checks);
  if (consent === 'ignored') onConsentIgnored();
  const result = await deps.checks.createOrder(
    parsed.data.quote_id,
    ctx,
    seal,
    consent === 'ignored' ? undefined : consent,
  );
  if ('unavailable' in result) return createFailureOf(result, refusal);
  // Eine Wiederholung schreibt nichts und kommt ohne Siegel; ihre Antwort prueft der Handler danach wie jede andere.
  if (result.outcome === 'ordered') return sealedAnswer ?? createdAnswerOf({ check: result }, ctx);
  if (result.outcome === 'total_changed') {
    // Die Zusammenfassung braucht den Entwurf, den nur das Siegel bekommt; ohne Siegel festgeschrieben ist ein Fehler
    // des Ports.
    return sealedAnswer ?? { failedAs: 'not_sealed' };
  }
  return {
    ok: true,
    tool,
    result,
    next_step: 'hand_to_human',
    say: speakCreateOrderCheck(result),
  };
}

// Die Antwort auf „Adresse merken?“, nur wenn sie zaehlt: ein klares Ja oder Nein, die bekannte Fassung der Frage und
// eine uebermittelte Rufnummer des Gastes, unter der sich der Eintrag spaeter finden laesst. Eine nur genannte Nummer ist
// ungeprueft und wird nie zum Kundeneintrag; sie steht im Entwurf, wenn der Anruf keine oder die des Restaurants
// mitbringt. Alles andere heisst nicht gefragt, die Bestellung entsteht trotzdem. `ignored`: Es kam ein klares Ja oder
// Nein, das nicht zaehlt — dann stimmt vermutlich die Vorlage beim Anbieter nicht; ebenso bei jedem anderen Wert als
// „unklar“. Ob gemerkt wird, entscheidet danach der Kern (nur bei einer Lieferung).
async function consentOf(
  args: CreateOrderArgs,
  ctx: CheckCallContext,
  checks: OrderCheckPort,
): Promise<RememberCustomerConsent | 'ignored' | undefined> {
  const answer = args.remember_customer;
  if (answer === undefined || answer === null || answer === '' || answer === 'unklar') {
    return undefined;
  }
  const spoken = SpokenConsentSchema.safeParse({
    remember_customer: args.remember_customer,
    consent_text_version: args.consent_text_version,
  });
  if (!spoken.success) return 'ignored';
  return (await withGuestPhoneOnly(ctx, checks)).callerPhone === null ? 'ignored' : spoken.data;
}

function createFailureOf(
  result: OrderCallUnavailable,
  refusal: string | undefined,
): Failure | { readonly busy: true } {
  if (result.unavailable === 'conversation_busy') return { busy: true };
  if (result.unavailable === 'not_sealed') return { failedAs: refusal ?? 'not_sealed' };
  return { failedAs: result.unavailable };
}

// Was der Gast vor dem Ja ueber die Rufnummer hoert. Steht im Entwurf die uebermittelte, nur etwas, wenn er eine andere
// genannt hat. Sonst seine genannte oder dass keine dabei ist; bei Abholung nur, wenn er eine genannt hat.
function phoneReadBackOf(
  draft: SavedQuoteDraft,
  { callerPhone }: Pick<CheckCallContext, 'callerPhone'>,
  spoken?: string,
): PhoneReadBack | undefined {
  if (callerPhone !== null && draft.contact_phone === callerPhone) {
    const same = dialablePhoneKeyOf(callerPhone);
    return spoken === undefined || dialablePhoneKeyOf(spoken) === same ? undefined : 'other_named';
  }
  const concerns = draft.contact_phone ?? spoken;
  return draft.order_type === 'delivery' || concerns !== undefined ? 'named' : undefined;
}

function createdAnswerOf(
  sealing: OrderSealing,
  ctx: Pick<CheckCallContext, 'callerPhone'>,
): OrderCheckAnswer {
  const tool = 'create_order';
  if (!('saved' in sealing)) {
    return { ok: true, tool, result: sealing.check, say: speakCreateOrderCheck(sealing.check) };
  }
  return {
    ok: true,
    tool,
    result: sealing.check,
    say: speakCreateOrderCheck(sealing.check),
    // Die Gerichte einer grossen Bestellung hat der Gast schon gehoert, geaendert hat sich nur die Summe.
    summary: speakReadBack(sealing.saved, sealing.draft, phoneReadBackOf(sealing.draft, ctx))
      .summary,
  };
}

// Optionale Felder der Adresse, die ein Sprachmodell gern leer schickt, statt sie wegzulassen.
const OPTIONAL_ADDRESS_FIELDS: ReadonlySet<string> = new Set([
  'street',
  'house_number',
  'city_district',
  'floor',
]);
// Bestellarten ohne Lieferadresse (Abholung, Mitnahme): alle des Schemas ausser der Lieferung.
const DELIVERY = OrderTypeSchema.enum.delivery;
const ORDER_TYPES_WITHOUT_ADDRESS: ReadonlySet<unknown> = new Set(
  OrderTypeSchema.exclude([DELIVERY]).options,
);

// Vor der Schemapruefung, auf den rohen Argumenten: Was der Gast nicht gesagt hat, fehlt. Gelesen werden nur eigene
// Felder (`ownField`); eine Bestellart aus der Prototyp-Kette loest nichts aus. Ein leeres, nur aus Leerraum
// bestehendes oder `null` gesetztes optionales Feld der Adresse gilt als nicht genannt; fehlt damit Strasse oder
// Hausnummer, fragt der Handler danach (`street_missing`). Ein Name `null` gilt ebenso als nicht genannt, wie ein leerer
// (`withSpokenNameCleaned`). Kombis `null` und leere Felder aus `EMPTY_WHEN_UNSPOKEN` fehlen ebenso. Ist bei einer
// Lieferung die Adresse `null` oder ihre Postleitzahl fehlend, leer, Leerraum oder `null`, faellt die ganze Adresse weg:
// Ohne Postleitzahl ist nichts zu pruefen, und der Handler fragt nach ihr (`address_missing`). Mit ihr fallen auch
// ungueltige Felder der Adresse weg (ein unsichtbares Zeichen, ein unbekanntes Feld): Das Ergebnis ist dann
// `address_missing`, nicht `invalid_arguments`. Bei Abholung faellt eine mitgeschickte Adresse ganz weg, etwa nach dem
// Wechsel von Lieferung auf Abholen; das Angebot braucht sie nicht, und so geht sie nirgends hin. Alles andere bleibt,
// wie es kam, und das strikte Schema entscheidet: ein unsichtbares Zeichen, ein unbekanntes Feld, ein falscher Typ oder
// eine Adresse ohne bekannte Bestellart bleiben ungueltige Argumente. Neue Objekte ueber `Object.fromEntries`, das auch
// einen Schluessel `__proto__` nur als Feld anlegt; das Schema lehnt ihn dann ab.
function withSpokenGapsDropped(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  return withMarkSettled(withAddressSettled(withoutUnspokenExtras(withoutNullName(raw))), raw);
}

// Das Merkmal „gemerkte Adresse“ zaehlt nur bei einer Lieferung und nur, wenn der Gast keine Adresse genannt hat. Nennt er
// auch nur einen Teil einer anderen (eine Strasse ohne Postleitzahl), geht es nicht an die alte: Das Merkmal faellt weg,
// und der Handler fragt nach der Postleitzahl. Ein „nein“ ist dasselbe wie kein Merkmal.
function withMarkSettled(args: object, raw: object): object {
  const key = 'use_remembered_address';
  if (!Object.hasOwn(args, key)) return args;
  const mark = ownField(args, key);
  const address = ownField(raw, 'delivery_address');
  const named = isRecord(address)
    ? entriesOf(address).some(([, value]) => !isUnspoken(value))
    : address !== undefined && !isUnspoken(address);
  const drop =
    named ||
    isUnspoken(mark) ||
    mark === 'nein' ||
    ORDER_TYPES_WITHOUT_ADDRESS.has(ownField(args, 'order_type'));
  return drop ? Object.fromEntries(entriesOf(args).filter(([name]) => name !== key)) : args;
}

function withAddressSettled(args: object): object {
  if (!Object.hasOwn(args, 'delivery_address')) return args;
  const orderType = ownField(args, 'order_type');
  const address = ownField(args, 'delivery_address');
  const dropAddress = (): object =>
    Object.fromEntries(entriesOf(args).filter(([key]) => key !== 'delivery_address'));
  if (ORDER_TYPES_WITHOUT_ADDRESS.has(orderType)) return dropAddress();
  if (orderType !== DELIVERY) return args;
  if (address === null) return dropAddress();
  if (!isRecord(address)) return args;
  const postalCode = ownField(address, 'postal_code');
  if (postalCode === undefined || isUnspoken(postalCode)) return dropAddress();
  const cleaned = Object.fromEntries(
    entriesOf(address).filter(
      ([key, value]) => !(OPTIONAL_ADDRESS_FIELDS.has(key) && isUnspoken(value)),
    ),
  );
  return Object.fromEntries(
    entriesOf(args).map(([key, value]) => [key, key === 'delivery_address' ? cleaned : value]),
  );
}

function withoutNullName(raw: object): object {
  if (ownField(raw, 'contact_name') !== null) return raw;
  return Object.fromEntries(entriesOf(raw).filter(([key]) => key !== 'contact_name'));
}

// Ohne Kombi schickt das Modell eine leere Liste oder `null`, ohne Kombi-Hinweis die Vorlage eine leere Antwort; ohne
// Wunsch des Gastes sind Notiz und Wunschzeit leer.
const EMPTY_WHEN_UNSPOKEN: ReadonlySet<string> = new Set([
  'combo_answer',
  'contact_phone',
  'note',
  'requested_day',
  'requested_time',
]);
function withoutUnspokenExtras(raw: object): object {
  const unspoken = (key: string, value: unknown): boolean =>
    (key === 'combos' && value === null) || (EMPTY_WHEN_UNSPOKEN.has(key) && isUnspoken(value));
  const entries = entriesOf(raw);
  return entries.some(([key, value]) => unspoken(key, value))
    ? Object.fromEntries(entries.filter(([key, value]) => !unspoken(key, value)))
    : raw;
}

// Ein Kennzeichen fuer die Gerichte und Angebote eines Aufrufs: gleich, solange der Gast nichts daran aendert. Als Hash,
// denn im Zaehler steht nichts, was aus dem Gespraech kommt.
function dishesIn(raw: unknown): string {
  const dishes = JSON.stringify([ownField(raw, 'items'), ownField(raw, 'combos')]);
  return createHash('sha256').update(dishes).digest('hex');
}

function isRecord(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function entriesOf(value: object): [string, unknown][] {
  return Object.entries(value);
}

// Dieselbe Kuerzung wie im Schema (`singleLineText`, dort `trim` von Zod, das auch U+FEFF abschneidet): Was danach
// leer ist, ist keine Angabe, ebenso `null`.
function isUnspoken(value: unknown): boolean {
  return value === null || (typeof value === 'string' && value.trim() === '');
}

// Ein Punkt oder Leerraum am Rand ist Satzzeichen, kein Teil des Namens. Was danach nicht als Name des Entwurfs taugt
// (leer, ein Kombinationszeichen am Anfang), ist kein Name: dieselbe Regel wie fuer den Entwurf (`ContactNameSchema`).
function withSpokenNameCleaned(args: QuoteOrderArgs): QuoteOrderArgs {
  if (args.contact_name === undefined) return args;
  const { contact_name: spoken, ...rest } = args;
  const name = ContactNameSchema.safeParse(spoken.replace(/^[\s.]+|[\s.]+$/gu, ''));
  return name.success ? { ...rest, contact_name: name.data } : rest;
}

// Der Aufruf ohne Rufnummer, wenn nur die des Restaurants selbst uebermittelt wurde.
async function withGuestPhoneOnly(
  ctx: CheckCallContext,
  checks: OrderCheckPort,
): Promise<CheckCallContext> {
  if (ctx.callerPhone === null || !(await checks.isRestaurantPhone(ctx.callerPhone))) return ctx;
  return { ...ctx, callerPhone: null };
}

// Eine genannte Rufnummer bleibt nur, wenn keine uebermittelt ist und sie sich waehlen laesst. Die Laenge hat das Schema
// vorher begrenzt.
function withUsablePhoneOnly(args: QuoteOrderArgs, callerPhone: string | null): QuoteOrderArgs {
  if (args.contact_phone === undefined) return args;
  const { contact_phone: spoken, ...rest } = args;
  return callerPhone === null && dialablePhoneKeyOf(spoken) !== null ? args : rest;
}

// Ruft jemand mit unterdrueckter Nummer an und will geliefert haben, fragt der Server nach einer; nach einer Angabe, die
// sich nicht waehlen laesst, auch bei Abholung. Gefragt wird einmal, nach einer solchen Angabe ein zweites Mal. Danach
// geht die Bestellung ohne; der Gast hoert das in der Zusammenfassung.
function missingPhoneOf(
  args: QuoteOrderArgs,
  spoken: string | undefined,
  ctx: CheckCallContext,
  repeats: CallRepeats,
): Missing | undefined {
  if (ctx.callerPhone !== null || args.contact_phone !== undefined) return undefined;
  if (args.order_type !== 'delivery' && spoken === undefined) return undefined;
  const asked = repeats.count(PHONE_MISSING.outcome);
  return asked === 1 || (asked === 2 && spoken !== undefined) ? PHONE_MISSING : undefined;
}

const PHONE_MISSING = { outcome: 'phone_missing', next_step: 'ask_phone' } as const;

// Der Name, wenn das Restaurant fuer die Bestellart einen erwartet; bei Lieferung dazu die volle Adresse.
type Missing = Extract<
  SavedOrderQuoteCheck,
  {
    readonly outcome: 'name_missing' | 'street_missing' | 'address_missing' | 'phone_missing';
  }
>;

async function missingOf(
  args: QuoteOrderArgs,
  callerPhone: string | null,
  checks: OrderCheckPort,
): Promise<Missing | undefined> {
  if (args.contact_name === undefined && (await checks.expectsContactName(args.order_type))) {
    return { outcome: 'name_missing', next_step: 'ask_name' };
  }
  if (args.order_type !== 'delivery') return undefined;
  const address = args.delivery_address;
  if (address === undefined) {
    // Die gemerkte Adresse schlaegt der Port zur uebermittelten Nummer nach; hat er keine, antwortet er wie hier.
    if (args.use_remembered_address === 'ja' && callerPhone !== null) return undefined;
    return { outcome: 'address_missing', next_step: 'ask_postal_code' };
  }
  if (address.street === undefined || address.house_number === undefined) {
    return { outcome: 'street_missing', next_step: 'ask_street' };
  }
  return undefined;
}

// Was der Gast nicht gesagt hat, schickt das Sprachmodell gern leer mit: Ein Feld, das leer, Leerraum oder `null` ist,
// gilt als nicht genannt, ebenso ein solcher Eintrag einer Liste. Alles andere entscheidet das strikte Schema.
function withoutUnspoken(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  return Object.fromEntries(
    entriesOf(raw).flatMap(([key, value]) => {
      const spoken: unknown = Array.isArray(value) ? value.filter((v) => !isUnspoken(v)) : value;
      const isEmpty = Array.isArray(spoken) ? spoken.length === 0 : isUnspoken(spoken);
      return isEmpty ? [] : [[key, spoken]];
    }),
  );
}

// Die Menge gehoert erst ans Angebot; am Gericht sagt sie nichts aus und wird uebergangen.
function withMenuArgsSettled(raw: unknown): unknown {
  const args = withoutUnspoken(raw);
  return isRecord(args)
    ? Object.fromEntries(entriesOf(args).filter(([key]) => key !== 'quantity'))
    : args;
}

// Kennt das Liefergebiet die Strasse nur unter anderen Postleitzahlen, wird der Gast danach gefragt, einmal je
// Postleitzahl, die es kennt. Danach gilt, was er sagt: Die Strassenliste hat Luecken, und eine zweite Rueckfrage drehte
// sich im Kreis. Eine andere Strasse mit einer anderen Postleitzahl fragt neu.
async function checkedAddress(
  args: ValidateAddressArgs,
  checks: OrderCheckPort,
  repeats: CallRepeats,
): Promise<AddressCheck> {
  const result = await checks.checkDeliveryAddress(args, { postalCodeConfirmed: false });
  if (result.outcome !== 'street_elsewhere') return result;
  if (repeats.count(`${result.outcome}|${result.postal_codes.join(',')}`) === 1) return result;
  return checks.checkDeliveryAddress(args, { postalCodeConfirmed: true });
}

// Kennt die PLZ den genannten Ortsteil nicht, fragt das Gespraech einmal nach und nennt die Orte; danach uebernimmt ein
// Mensch (FA-01 7b). Pruefung und Angebot zaehlen gemeinsam, je PLZ; ist die Adresse dort einmal zugeordnet, beginnt es
// von vorn. Die PLZ stammt aus den Zonen, nie aus den Worten des Gastes.
const districtKey = (postalCode: string): string => `district_unknown|${postalCode}`;

const DISTRICT_STILL_UNKNOWN = {
  outcome: 'zone_unavailable',
  next_step: 'hand_to_human',
  reason: 'district_unknown',
} as const;

function askedForDistrictOnce<R extends AddressCheck | SavedOrderQuoteCheck>(
  result: R,
  repeats: CallRepeats,
): R | typeof DISTRICT_STILL_UNKNOWN {
  if (result.outcome !== 'ambiguous' || result.reason === undefined) return result;
  const [place] = result.candidates;
  if (place === undefined) return result;
  return repeats.count(districtKey(place.postal_code)) === 1 ? result : DISTRICT_STILL_UNKNOWN;
}

// Merkt sich die Zone, die eine Pruefung zu einer genannten Strasse bestaetigt. Nach Ablauf der Frist hat der Gast die
// Antwort nicht mehr gehoert.
function keepConfirmed(
  args: ValidateAddressArgs,
  result: AddressCheck,
  { repeats, expired }: Pick<CheckCallDeps, 'repeats' | 'expired'>,
): void {
  if (result.outcome !== 'in_area') return;
  repeats.forget(districtKey(result.postal_code));
  if (args.street !== undefined && !expired()) {
    repeats.confirmedZone.keep(args.street, result.zone_id);
  }
}

const NOT_AVAILABLE_YET = { outcome: 'not_available_yet', next_step: 'proceed' } as const;

async function answerOf(
  tool: Exclude<OrderCheckName, 'quote_order'>,
  raw: unknown,
  ctx: OrderCheckContext,
  deps: Pick<CheckCallDeps, 'checks' | 'repeats' | 'expired'>,
): Promise<Answered | Rejected> {
  const { checks, repeats } = deps;
  switch (tool) {
    case 'check_menu_item': {
      const args = CheckMenuItemArgsSchema.safeParse(withMenuArgsSettled(raw));
      if (!args.success) return rejected(tool, args.error);
      const result = await checks.checkMenuItem(args.data, ctx);
      const call = {
        sizeOrItemIdGiven: args.data.size !== undefined || args.data.item_id !== undefined,
        orderTypeKnown: args.data.order_type !== undefined,
      };
      return { ok: true, tool, result, say: speakMenuItemCheck(result, call) };
    }
    case 'validate_address': {
      // Eine neue Pruefung heisst, der Gast nennt die Adresse neu: Was vorher bestaetigt war, gilt nicht mehr, auch wenn
      // diese scheitert.
      repeats.confirmedZone.drop();
      const args = ValidateAddressArgsSchema.safeParse(withoutUnspoken(raw));
      if (!args.success) return rejected(tool, args.error);
      const checked = await checkedAddress(args.data, checks, repeats);
      keepConfirmed(args.data, checked, deps);
      const result = askedForDistrictOnce(checked, repeats);
      return { ok: true, tool, result, say: speakAddressCheck(result) };
    }
    case 'get_opening_state': {
      const args = GetOpeningStateArgsSchema.safeParse(raw);
      if (!args.success) return rejected(tool, args.error);
      const result = await checks.checkOpeningState(ctx);
      return { ok: true, tool, result, say: speakOpeningCheck(result, ctx.now) };
    }
    case 'get_customer_by_phone': {
      const args = GetCustomerByPhoneArgsSchema.safeParse(raw);
      if (!args.success) return rejected(tool, args.error);
      // Vor „liefern“ erfaehrt niemand, dass es eine gemerkte Adresse gibt (E21).
      if (args.data.order_type !== DELIVERY) {
        return { ok: true, tool, result: NOT_AVAILABLE_YET, say: '' };
      }
      const customer = await checks.findKnownCustomer(ctx);
      const { outcome, next_step } = customer;
      return { ok: true, tool, result: { outcome, next_step }, say: speakCustomerCheck(customer) };
    }
  }
}
