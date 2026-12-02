import type { OrderCheckContext } from '@fluvo/core';
import {
  CheckErrorClassSchema,
  CheckMenuItemArgsSchema,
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
} from '@fluvo/schemas';
import type { OrderCheckPort } from './check-port.js';
import { speakAddressCheck } from './speech/address.js';
import { speakCustomerCheck } from './speech/customer.js';
import { speakMenuItemCheck } from './speech/menu-item.js';
import { speakOpeningCheck } from './speech/opening.js';
import { speakOrderQuoteCheck } from './speech/order-quote.js';

// Ein Aufruf einer Pruef-Funktion durch die KI: Funktionsname und rohe Argumente, so wie der Anbieter sie liefert.
export interface CheckCall {
  readonly name: string;
  readonly args: unknown;
}

// Was der Server zum Anruf weiss, nie aus den Argumenten: Uhr und uebermittelte Rufnummer (`null`, wenn keine kam) wie
// fuer den Kern, dazu die Anruf-ID fuer die Meldung.
export type CheckCallContext = OrderCheckContext & { readonly callId: string };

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
    built = await answerOf(tool, call.args, checkCtx, checks);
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

async function answerOf(
  tool: OrderCheckName,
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
    case 'quote_order': {
      const args = QuoteOrderArgsSchema.safeParse(raw);
      if (!args.success) return rejected(tool, args.error);
      const result = await checks.checkOrderQuote(args.data, ctx);
      return { ok: true, tool, result, say: speakOrderQuoteCheck(result) };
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
