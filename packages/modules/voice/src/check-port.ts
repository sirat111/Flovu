import {
  attachOrderToCallbackTicket,
  checkDeliveryAddress,
  checkMenuItem,
  checkOpeningState,
  checkOrderQuote,
  checkRequestedTime,
  createOrderFromQuote,
  findKnownCustomer,
  isIntakeDeviceReachable,
  isRestaurantPhone,
  openCallbackTicket,
  orderForQuote,
  readQuoteDraft,
  readQuotedTerms,
  rememberedAddressOf,
  saveConversationQuote,
  saveOrderQuote,
  supersedeConversationQuotes,
  tenantExpectsContactName,
  tenantIsTest,
  withConfirmedPlace,
  type ConversationDraft,
  type ConversationQuote,
  type OrderCheckContext,
} from '@fluvo/core';
import { isLockConflict, sql, withTenant, type Tx } from '@fluvo/db';
import {
  VOICE_CREATE_ORDER_DEADLINE_MS,
  VOICE_FUNCTION_DEADLINE_MS,
  type AddressCheck,
  type CheckMenuItemArgs,
  type CreateOrderCheck,
  type KnownCustomerCheck,
  type MenuItemCheck,
  type OpeningCheck,
  type OrderRejectionReason,
  type OrderType,
  type QuoteOrderArgs,
  type RequestedTime,
  type RequestedTimeCheck,
  type RememberCustomerConsent,
  type SavedOrderQuoteCheck,
  type SavedQuoteDraft,
  type SaveOrderQuoteResult,
  type ValidateAddressArgs,
  type VoiceProviderName,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import {
  linkCallOrder,
  lockOrCreateOwnCall,
  markCallEscalated,
  type LockedCall,
} from './call-log.js';
import { commitWaitMs, countdownFrom } from './commit-wait.js';
import type { EscalationRequest } from './escalation-args.js';

// Was der Server zum Anruf weiss, nie aus den Argumenten: Uhr und uebermittelte Rufnummer (`null`, wenn keine kam) wie
// fuer den Kern, dazu die Anruf-ID des Anbieters, ueber die der Server das Gespraech findet und die die Meldung nennt.
export type CheckCallContext = OrderCheckContext & { readonly callId: string };

// Das Gespraech eines Anrufs laesst sich gerade nicht nutzen: Der Anruf ist beendet, die Anruf-ID gehoert einem anderen
// Restaurant, oder ein anderer Aufruf haelt das Gespraech laenger als die Sperrfrist (oder verklemmte sich mit ihm).
// Die KI uebergibt dann an einen Menschen; abgelegt ist nichts. Ungueltig gemacht ist auch nichts, ausser `quote_order`
// war schon beim Ablegen des neuen Angebots: Dann sind die aelteren ungueltig, die Bestellung hat sich ja geaendert.
export interface CallUnavailable {
  readonly unavailable: 'call_ended' | 'foreign_call' | 'conversation_busy';
}

// Wie `CallUnavailable`, dazu `not_sealed`: Die Antwort mit dem neuen Angebot bestand ihre Pruefung nicht (oder die
// Frist war um); das neue Angebot ist nicht festgeschrieben. Bei `quote_order` sind die aelteren Angebote des Gespraechs
// trotzdem ungueltig (`saveQuote`).
export interface QuoteCallUnavailable {
  readonly unavailable: CallUnavailable['unavailable'] | 'not_sealed';
}

// Warum `create_order` keine Antwort mit Ergebnis hat, wie beim Angebot. Ausser `conversation_busy` uebergibt die KI;
// dabei ist keine Bestellung angelegt. Eine Ablehnung des Kerns ist ein Ergebnis (`order_rejected`), kein Fall hier.
export type OrderCallUnavailable = QuoteCallUnavailable;

// Der Rueckruf-Zettel des Anrufs steht, neu oder von einem frueheren Aufruf. `dropped_count` wie im Kern.
export interface CallbackTicketOpened {
  readonly outcome: 'ticket_opened';
  readonly has_callback_number: boolean;
  // `false`: Der Anruf hatte schon einen Zettel, der blieb, wie er war, ausser er bekam die fehlende Rufnummer.
  readonly created: boolean;
  readonly number_added: boolean;
  // Ein Mensch hat den Zettel dieses Anrufs schon erledigt.
  readonly resolved: boolean;
  readonly dropped_count: number;
}

// Ein beendeter Anruf ist hier kein Hindernis: Der Zettel entsteht auch, wenn der Anrufer schon aufgelegt hat.
export interface TicketCallUnavailable {
  readonly unavailable: Exclude<CallUnavailable['unavailable'], 'call_ended'>;
}

type SavedQuoteOk = Extract<SavedOrderQuoteCheck, { readonly outcome: 'ok' }>;
type ComboHint = Extract<SavedOrderQuoteCheck, { readonly outcome: 'combo_hint' }>;

// Laeuft in der Transaktion, die ein Angebot ablegt, nachdem es gerechnet und gespeichert ist und bevor sie es
// festschreibt: Der Handler baut daraus seine Antwort und prueft sie. `false` heisst, das neue Angebot wird
// zurueckgerollt (bei `saveQuote` nur sein Savepoint); ein Angebot, das die KI nie vorlesen kann, bleibt so nicht bis
// zum Gespraechsende liegen. Das Ungueltigmachen der aelteren Angebote davor wird trotzdem festgeschrieben, denn die
// Bestellung hat sich geaendert, ob ein neues Angebot entsteht oder nicht. Ebenso ein Kombi-Hinweis: Kann die KI ihn nicht
// sagen, ist er nicht gemerkt. `draft`: der abgelegte Entwurf, aus dem die Zusammenfassung Name, Adresse, Rufnummer
// und Notiz nennt.
export type QuoteSeal = (saved: SavedQuoteOk | ComboHint, draft: SavedQuoteDraft) => boolean;

// Was `create_order` festschreiben will: eine neue Bestellung (mit dem Ergebnis `ordered`) oder nach einer
// Preisaenderung ein neues Angebot (`total_changed`, dazu das abgelegte Angebot und sein Entwurf fuer Name und Adresse
// der Zusammenfassung).
export type OrderSealing =
  | { readonly check: Extract<CreateOrderCheck, { readonly outcome: 'ordered' }> }
  | {
      readonly check: Extract<CreateOrderCheck, { readonly outcome: 'total_changed' }>;
      readonly saved: SavedQuoteOk;
      readonly draft: SavedQuoteDraft;
    };

// Wie `QuoteSeal` fuer das, was `create_order` schreibt.
export type OrderSeal = (sealing: OrderSealing) => boolean;

// Die Rechnung nimmt an, was das Ablegen eben ablehnte, etwa weil sich die Pflege dazwischen geaendert hat. Eine eigene
// Klasse, damit der Meldeweg diesen Fall von anderen Fehlern unterscheidet.
export class QuoteRejectionMismatchError extends Error {
  override readonly name = 'QuoteRejectionMismatchError';
}

// Die Pruef-Funktionen des Kerns, gebunden an ein Restaurant: Jeder Aufruf laeuft in einer eigenen Transaktion mit
// dessen Tenant-Kontext. Der Handler kennt nur diese Form; Tests ersetzen sie, ohne Datenbank. Was festschreibt, ruft
// vor dem Festschreiben das Siegel in seiner Transaktion; ein Testdoppel ruft es ebenso.
export interface OrderCheckPort {
  readonly checkMenuItem: (
    args: CheckMenuItemArgs,
    ctx: OrderCheckContext,
  ) => Promise<MenuItemCheck>;
  // `postalCodeConfirmed`: Der Gast wurde schon gefragt, ob seine Postleitzahl zur Strasse passt; jetzt gilt sein Wort.
  readonly checkDeliveryAddress: (
    args: ValidateAddressArgs,
    options: { readonly postalCodeConfirmed: boolean },
  ) => Promise<AddressCheck>;
  readonly checkOpeningState: (ctx: OrderCheckContext) => Promise<OpeningCheck>;
  readonly findKnownCustomer: (ctx: OrderCheckContext) => Promise<KnownCustomerCheck>;
  // Ob das Restaurant fuer diese Bestellart einen Namen erwartet (`expectsContactName` des Kerns mit seiner Einstellung).
  readonly expectsContactName: (orderType: OrderType) => Promise<boolean>;
  // Ob die uebermittelte Nummer die des Restaurants selbst ist, etwa ueber eine Rufumleitung. Sie gehoert keinem Gast und
  // zaehlt fuer ein Angebot als „keine Nummer".
  readonly isRestaurantPhone: (phone: string) => Promise<boolean>;
  // Legt ein Angebot unter dem Gespraech des Anrufs ab und macht in derselben Transaktion die aelteren ungueltig, auch
  // wenn das Siegel ablehnt oder wirft. Name und Adresse kommen aus den Argumenten, die Rufnummer aus `ctx`; nur wenn dort
  // keine steht, zaehlt die aus den Argumenten. Mit `use_remembered_address` schlaegt der Port die
  // Adresse zur Rufnummer aus `ctx` nach. `confirmedZoneId`: die Zone, die eine Adresspruefung in diesem Gespraech zur
  // selben Strasse bestaetigt hat; sie gilt fuer eine genannte Adresse, solange deren Ortsteil ihr nicht widerspricht
  // (`withConfirmedPlace`).
  readonly saveQuote: (
    args: QuoteOrderArgs,
    ctx: CheckCallContext,
    seal: QuoteSeal,
    confirmedZoneId: string | undefined,
  ) => Promise<SavedOrderQuoteCheck | QuoteCallUnavailable>;
  // Macht die Angebote des Gespraechs ungueltig, ohne ein neues abzulegen. `undefined`: erledigt.
  readonly supersedeQuotes: (ctx: CheckCallContext) => Promise<CallUnavailable | undefined>;
  // Legt nach dem Ja aus dem Angebot die Bestellung an (ADR 0070 Punkt 3) und haelt sie am Anruf fest. `consent`: die
  // Antwort auf „Adresse merken?“, nur wenn sie zaehlt; `undefined` heisst nicht gefragt.
  readonly createOrder: (
    quoteId: string,
    ctx: CheckCallContext,
    seal: OrderSeal,
    consent: RememberCustomerConsent | undefined,
  ) => Promise<CreateOrderCheck | OrderCallUnavailable>;
  // Legt den Rueckruf-Zettel des Anrufs an (ADR 0074), hoechstens einen. Die genannte Rufnummer gilt nur, wenn keine
  // uebermittelt ist oder sich diese nicht zurueckrufen laesst.
  readonly openCallbackTicket: (
    request: EscalationRequest,
    ctx: CheckCallContext,
  ) => Promise<CallbackTicketOpened | TicketCallUnavailable>;
}

export interface TenantCheckPortOptions {
  // Der Anbieter des Anrufs; heute gibt es nur Retell.
  readonly provider?: VoiceProviderName;
  // Nur beim Anlegen (`createOrder`): bekommt die Testmarke des Restaurants (`tenants.is_test`), sobald die Transaktion
  // des Anlegens sie gelesen hat, gleich nach dem Setzen ihrer Sperrfrist und vor dem Sperren der Zeile des Anrufs. Die
  // Route verkuerzt damit die Frist nur fuer Test-Restaurants. Scheitert das Lesen, wird nichts gemeldet und die
  // Transaktion scheitert mit ihm.
  readonly onTestMark?: (isTest: boolean) => void;
  // Was von der Frist des Aufrufs uebrig ist, in Millisekunden, gezaehlt ab Eingang der Anfrage: So lange darf das
  // Festschreiben von Bestellung und Rueckruf-Zettel warten. Ohne Angabe zaehlt die Frist der Funktion ab
  // Aufruf des Ports.
  readonly remainingMs?: () => number;
}

// Wie lange das Ablegen auf eine Sperre wartet, je Wartestelle: Anlegen der Zeile des Anrufs (wartet auch, wenn es sie
// schon gibt und jemand sie gerade aendert), Sperren dieser Zeile (`for update`), Gespraech, Tagesabschluss, das
// Ungueltigmachen in `order_quotes` (dort ggf. hinter dem Aufraeum-Takt), Lesen des Lebenszeichens in `devices` (nur
// hinter einer Sperre der ganzen Tabelle, etwa durch eine Migration) und der Verweis des Angebots auf `tenants`
// (hinter einer Aenderung von Zeiten oder Stammdaten). Nennt der Gast eine Wunschzeit, liest der Server dazu
// Oeffnungszeiten und Schliesstage, ebenfalls nur hinter einer Sperre der ganzen Tabelle. Bis zu fuenf belegte Stellen
// bleiben unter der harten Frist des Funktionsaufrufs (2 s), damit die Uebergabe den Anrufer noch erreicht; danach
// uebergibt die Route bei Fristablauf.
// Der Rueckruf-Zettel wartet an Anlegen und Sperren der Zeile des Anrufs, Gespraech, Rufnummern-Regel in `tenants` und
// am Zettel selbst oder am Verweis auf seine Bestellung; zuletzt kommt sein Festschreiben (`allowCommitWait`).
const QUOTE_LOCK_TIMEOUT_MS = 350;

// Wie lange das Anlegen auf eine Sperre wartet, je Wartestelle: Lesen der Testmarke in `tenants` (nur hinter einer Sperre
// der ganzen Tabelle, etwa durch eine Migration), Anlegen und Sperren der Zeile des Anrufs, Lesen des Lebenszeichens in
// `devices` (ebenso nur hinter einer Sperre der ganzen Tabelle), Gespraech, Tagesabschluss,
// Zaehler der Bestellnummern (Anlegen und Hochzaehlen), Verweis der Bestellung auf `tenants` (hinter einer Aenderung von
// Zeiten oder Stammdaten), Rufnummern-Regel in `tenants` (hinter dem Setzen der Ortsvorwahl) und Rueckruf-Zettel; bei
// einer Lieferung dazu der Verweis auf ihre Zone und der Kundeneintrag (hinter einer Loeschung derselben Nummer). Nach
// einer Preisaenderung statt der Stellen ab dem Zaehler das Ungueltigmachen der Angebote und der Verweis des neuen. Zuletzt
// kommt das Festschreiben (`allowCommitWait`).
//
// Bis zu neun belegte Stellen, das Festschreiben eingeschlossen, bleiben unter der Frist von `create_order` (6 s). Sind
// noch mehr belegt oder laeuft eine Stelle ab, antwortet die Route 503, Retell wiederholt, und die Wiederholung findet die
// Bestellung oder legt sie an. Eine neue Stelle gehoert in diese Liste.
const ORDER_LOCK_TIMEOUT_MS = 650;

async function limitLockWait(tx: Tx, timeoutMs: number): Promise<void> {
  await tx.execute(sql`select set_config('lock_timeout', ${`${timeoutMs}ms`}, true)`);
}

// Das Festschreiben ist die letzte Wartestelle. Es bekommt, was von der Frist des Aufrufs uebrig ist, mindestens die Frist
// je Stelle. Gilt fuer jeden Telefon-Befehl, dessen Ergebnis das Tablet zeigt. Zuletzt aufrufen, nach der letzten anderen
// Sperre.
async function allowCommitWait(tx: Tx, remainingMs: number, lockTimeoutMs: number): Promise<void> {
  await limitLockWait(tx, commitWaitMs(remainingMs, lockTimeoutMs));
}

const FOREIGN: CallUnavailable = { unavailable: 'foreign_call' };
const ENDED: CallUnavailable = { unavailable: 'call_ended' };
const BUSY: CallUnavailable = { unavailable: 'conversation_busy' };

// Die eigene, nicht beendete Zeile des Anrufs, gesperrt; fehlt sie, wird sie angelegt. Eine fremde Anruf-ID legt nichts
// an. So steht fest, wem der Anruf gehoert, bevor irgendeine Antwort hinausgeht.
async function usableCall(
  tx: Tx,
  provider: VoiceProviderName,
  callId: string,
  lockTimeoutMs: number,
): Promise<LockedCall | CallUnavailable> {
  await limitLockWait(tx, lockTimeoutMs);
  const call = await lockOrCreateOwnCall(tx, provider, callId);
  if (call === undefined) return FOREIGN;
  if (call.ended) return ENDED;
  return call;
}

// Ein Fehler, der nur einen Savepoint zurueckgerollt hat: Die Transaktion darum herum wird trotzdem festgeschrieben, und
// erst danach geht der Fehler weiter. Er verlaesst diese Datei nie als `AfterCommit`.
class AfterCommit {
  readonly error: unknown;
  constructor(error: unknown) {
    this.error = error;
  }
}

// Eine Transaktion unter dem Gespraech des Anrufs; laeuft eine Sperrfrist ab oder loest PostgreSQL eine Verklemmung
// auf, ist es belegt. Beides rollt die Transaktion ganz zurueck. Gibt die Arbeit `AfterCommit` zurueck, wird
// festgeschrieben und dann dessen Fehler geworfen, als waere er in der Transaktion aufgetreten: Ein Sperrkonflikt darin
// ist ebenso belegt.
async function withUsableCall<T>(
  tenantId: string,
  provider: VoiceProviderName,
  callId: string,
  work: (tx: Tx, call: LockedCall) => Promise<T | AfterCommit>,
  lockTimeoutMs: number = QUOTE_LOCK_TIMEOUT_MS,
): Promise<T | CallUnavailable> {
  try {
    const result = await withTenant(
      tenantId,
      async (tx): Promise<T | AfterCommit | CallUnavailable> => {
        const call = await usableCall(tx, provider, callId, lockTimeoutMs);
        if ('unavailable' in call) return call;
        return work(tx, call);
      },
    );
    if (result instanceof AfterCommit) throw result.error;
    return result;
  } catch (error: unknown) {
    if (isLockConflict(error)) return BUSY;
    throw error;
  }
}

// Rollt die Transaktion zurueck, wenn ein Siegel (`QuoteSeal`, `OrderSeal`) ablehnt. Ein Wurf, weil nur er die
// Transaktion (oder den Savepoint) von innen beendet; er verlaesst diese Datei nie, `sealed` und `saveQuote` machen
// daraus `not_sealed`.
class NotSealed extends Error {
  override readonly name = 'NotSealed';
}

const NOT_SEALED: QuoteCallUnavailable = { unavailable: 'not_sealed' };

async function sealed<T>(work: () => Promise<T>): Promise<T | QuoteCallUnavailable> {
  try {
    return await work();
  } catch (error: unknown) {
    if (error instanceof NotSealed) return NOT_SEALED;
    throw error;
  }
}

// `tenantId` kommt aus der Zuordnung des Anrufs zum Restaurant auf dem Server, nie aus den Argumenten der KI. Eine
// eigene Transaktion je Aufruf, weil die Rechnung ihre Transaktion auf „nur lesen" stellt.
export function tenantCheckPort(
  tenantId: string,
  options: TenantCheckPortOptions = {},
): OrderCheckPort {
  const provider = options.provider ?? 'retell';
  return {
    checkMenuItem: (args, ctx) => withTenant(tenantId, (tx) => checkMenuItem(tx, args, ctx)),
    checkDeliveryAddress: (args, options) =>
      withTenant(tenantId, (tx) => checkDeliveryAddress(tx, args, options)),
    checkOpeningState: (ctx) => withTenant(tenantId, (tx) => checkOpeningState(tx, ctx)),
    findKnownCustomer: (ctx) => withTenant(tenantId, (tx) => findKnownCustomer(tx, ctx)),
    isRestaurantPhone: (phone) => withTenant(tenantId, (tx) => isRestaurantPhone(tx, phone)),
    expectsContactName: (orderType) =>
      withTenant(tenantId, (tx) => tenantExpectsContactName(tx, orderType)),
    saveQuote: (args, ctx, seal, confirmedZoneId) =>
      saveQuote(tenantId, provider, args, ctx, seal, confirmedZoneId),
    createOrder: (quoteId, ctx, seal, consent) =>
      createOrderOfCall(
        tenantId,
        provider,
        quoteId,
        ctx,
        seal,
        consent,
        options.onTestMark,
        options.remainingMs ?? countdownFrom(VOICE_CREATE_ORDER_DEADLINE_MS),
      ),
    openCallbackTicket: (request, ctx) =>
      openTicketOfCall(
        tenantId,
        provider,
        request,
        ctx,
        options.remainingMs ?? countdownFrom(VOICE_FUNCTION_DEADLINE_MS),
      ),
    supersedeQuotes: (ctx) =>
      withUsableCall(tenantId, provider, ctx.callId, async (tx, call) => {
        await supersedeQuotesOfCall(tx, call, ctx.now);
        return undefined;
      }),
  };
}

async function supersedeQuotesOfCall(tx: Tx, call: LockedCall, now: Date): Promise<void> {
  const result = await supersedeConversationQuotes(
    tx,
    { conversation_ref: call.id },
    { now: () => now },
  );
  if (!result.ok) throw new Error('supersedeQuotes: Kennung des Anrufs unlesbar');
}

// Sperr-Reihenfolge: die Zeile des Anrufs, dann das Gespraech (im Kern), dann der Tagesabschluss. Das Gespraech ist die
// `id` der Zeile in `voice_calls`, nie die Anruf-ID von Retell und nie ein Argument der KI. Obergrenze, abgeschlossener
// Tag, grosse Bestellung und zu fruehe Wunschzeit haben eine eigene Antwort; jede andere Ablehnung der Rechnung
// beantwortet danach die Pruefung des Kerns so fein wie `checkOrderQuote`, in einer eigenen Transaktion.
//
// Die Bestellung hat sich geaendert, ob ein neues Angebot entsteht oder nicht: Zuerst werden die aelteren Angebote des
// Gespraechs ungueltig, dann entsteht das neue in einem Savepoint. Lehnt das Siegel ab oder wirft es (oder etwas
// danach), rollt nur der Savepoint zurueck; das Ungueltigmachen wird in derselben Transaktion festgeschrieben. So gibt
// es keine Luecke, in der `create_order` ein altes Angebot noch anlegt, und kein zweiter Schritt macht ein gleichzeitig
// abgelegtes neues mit ungueltig. Ein Wurf geht nach dem Festschreiben weiter an den Aufrufer.
//
// Ohne erreichbares Annahme-Tablet entsteht kein Angebot (ADR 0013), ebenso wenig mit einer Wunschzeit, die fehlt oder
// nicht geht. Beides liest nur und kommt nach dem Ungueltigmachen: Auch dann gilt nicht mehr, was der Gast gerade
// geaendert hat.
async function saveQuote(
  tenantId: string,
  provider: VoiceProviderName,
  args: QuoteOrderArgs,
  ctx: CheckCallContext,
  seal: QuoteSeal,
  confirmedZoneId: string | undefined,
): Promise<SavedOrderQuoteCheck | QuoteCallUnavailable> {
  type Saved =
    | { readonly quote: ConversationQuote; readonly addressed: Addressed }
    | typeof ADDRESS_MISSING
    | typeof INTAKE_UNREACHABLE
    | Exclude<RequestedTimeAnswer, { readonly outcome: 'ok' }>
    | QuoteCallUnavailable;
  const result = await withUsableCall<Saved>(tenantId, provider, ctx.callId, async (tx, call) => {
    await supersedeQuotesOfCall(tx, call, ctx.now);
    if (!(await isIntakeDeviceReachable(tx, ctx.now))) return INTAKE_UNREACHABLE;
    try {
      return await tx.transaction(async (sp) => {
        const addressed = await addressedOf(sp, args, ctx, confirmedZoneId);
        if (addressed === undefined) return ADDRESS_MISSING;
        const requested = await requestedTimeOf(sp, args, ctx);
        if (requested !== undefined && requested.outcome !== 'ok') return requested;
        const draft = draftOf(addressed, ctx.callerPhone, requested?.requested_time);
        const saved = await saveConversationQuote(
          sp,
          {
            conversation_ref: call.id,
            actor: 'voice',
            draft,
            wished_offer_ids: (args.combos ?? []).map((combo) => combo.offer_id),
            ...(args.combo_answer === undefined ? {} : { combo_answer: args.combo_answer }),
          },
          { now: () => ctx.now, newId: randomUUID },
        );
        const sealing = sealingOf(saved);
        if (sealing !== undefined && !seal(sealing, draft)) throw new NotSealed();
        return { quote: saved, addressed };
      });
    } catch (error: unknown) {
      if (error instanceof NotSealed) return NOT_SEALED;
      return new AfterCommit(error);
    }
  });
  if ('unavailable' in result || 'outcome' in result) return result;
  const { quote, addressed } = result;
  if (quote.kind === 'combo_hint') return hintCheckOf(quote);
  if (quote.kind === 'combo_refused') return comboRefusalOf(quote);
  const { result: saved, draft: resolved } = quote;
  if (saved.ok) return savedCheckOf(saved);
  switch (saved.error) {
    case 'quote_limit_reached':
    case 'day_closed':
    case 'large_order':
      return { outcome: saved.error, next_step: 'hand_to_human' };
    case 'requested_time_too_soon':
      return { outcome: 'time_too_soon', next_step: 'ask_time' };
  }
  // Mit den Positionen, Kombis und der Wunschzeit, die abgelehnt wurden: Ohne sie kann dieselbe Bestellung angenommen
  // sein.
  const fine = await withTenant(tenantId, (tx) =>
    checkOrderQuote(tx, { ...addressed.args, items: resolved.items }, ctx, resolved),
  );
  // Die Ortsteile zur Auswahl nennten die Postleitzahl der gemerkten Adresse, die der Anrufer nicht gesagt hat. Und passt
  // ihr Ortsteil zu keiner Zone mehr, genuegt die Frage nach der Adresse; dafuer braucht es keinen Menschen.
  if (addressed.remembered && REMEMBERED_OUTDATED.has(fine.outcome)) return ADDRESS_MISSING;
  if (fine.outcome !== 'ok') return fine;
  // Kein Satz trifft das; die KI uebergibt. Seit der Handler den Namen mit der Regel des Entwurfs prueft, fuehrt hierher
  // nur noch eine Aenderung der Pflege zwischen beiden Transaktionen; der Wurf bleibt als Absicherung.
  throw new QuoteRejectionMismatchError('saveQuote: Ablehnung ohne Gegenstueck in der Rechnung');
}

// Seit zwei Minuten meldet sich kein Annahme-Tablet: Die Bestellung saehe niemand.
const INTAKE_UNREACHABLE = { outcome: 'intake_unreachable', next_step: 'hand_to_human' } as const;

const REMEMBERED_OUTDATED: ReadonlySet<string> = new Set(['ambiguous', 'zone_unavailable']);

// Was der Handler vor dem Festschreiben prueft: ein neues Angebot oder ein Kombi-Hinweis.
function sealingOf(saved: ConversationQuote): SavedQuoteOk | ComboHint | undefined {
  switch (saved.kind) {
    case 'combo_hint':
      return hintCheckOf(saved);
    case 'quote':
      return saved.result.ok ? savedCheckOf(saved.result) : undefined;
    case 'combo_refused':
      return undefined;
  }
}

function hintCheckOf({
  hint,
}: Extract<ConversationQuote, { readonly kind: 'combo_hint' }>): ComboHint {
  return { outcome: 'combo_hint', next_step: 'offer_combo', ...hint };
}

function comboRefusalOf(
  refused: Extract<ConversationQuote, { readonly kind: 'combo_refused' }>,
): SavedOrderQuoteCheck {
  switch (refused.error) {
    case 'unavailable':
      return {
        outcome: 'combo_unavailable',
        next_step: 'offer_alternative',
        combo_index: refused.combo_index,
      };
    case 'incomplete':
      return { outcome: 'combo_incomplete', next_step: 'ask_choice' };
    case 'over_limit':
      return { outcome: 'rejected', next_step: 'hand_to_human', error: 'combo_over_limit' };
  }
}

const ADDRESS_MISSING = { outcome: 'address_missing', next_step: 'ask_postal_code' } as const;

// Die Argumente mit der Adresse, an die geliefert wird; `remembered`: Der Server hat sie zur Nummer des Anrufers
// nachgeschlagen (`use_remembered_address`), der Anrufer hat sie nicht genannt. `undefined`: Es gibt keine gemerkte.
// Eine genannte Adresse traegt den bestaetigten Ort, nicht die Abschrift der KI: So rechnen, ablegen und bestellen alle
// mit demselben.
interface Addressed {
  readonly args: QuoteOrderArgs;
  readonly remembered: boolean;
}

async function addressedOf(
  tx: Tx,
  args: QuoteOrderArgs,
  ctx: CheckCallContext,
  confirmedZoneId: string | undefined,
): Promise<Addressed | undefined> {
  if (args.order_type !== 'delivery') return { args, remembered: false };
  if (args.delivery_address !== undefined) {
    if (confirmedZoneId === undefined) return { args, remembered: false };
    const place = await withConfirmedPlace(tx, args.delivery_address, confirmedZoneId);
    return { args: { ...args, delivery_address: place }, remembered: false };
  }
  const address = await rememberedAddressOf(tx, ctx);
  if (address === undefined) return undefined;
  return { args: { ...args, delivery_address: address }, remembered: true };
}

type RequestedTimeAnswer =
  RequestedTimeCheck | Extract<OpeningCheck, { readonly outcome: 'closed' }>;

// Die Wunschzeit des Gastes; `undefined`: keine genannt. Ob die KI Vorbestellungen annimmt, waehrend geschlossen ist, ist
// offen (Q15, Q83). Bis dahin gilt fuer sie dasselbe wie fuer eine Bestellung „sofort“: nur, solange geoeffnet ist.
async function requestedTimeOf(
  tx: Tx,
  args: QuoteOrderArgs,
  ctx: CheckCallContext,
): Promise<RequestedTimeAnswer | undefined> {
  const said = { day: args.requested_day, time: args.requested_time };
  const requested = await checkRequestedTime(tx, said, ctx);
  if (requested === undefined) return undefined;
  const opening = await checkOpeningState(tx, ctx);
  return opening.outcome === 'closed' ? opening : requested;
}

// Der Entwurf des Angebots: Positionen, Name, Notiz und Adresse aus den Argumenten, Rufnummer und Wunschzeit vom Server;
// nur ohne uebermittelte Nummer zaehlt die genannte. Eine genannte Adresse ohne Strasse oder Hausnummer kommt hier
// nicht an; der Handler fragt vorher nach. Gewuenschte Kombis stehen nicht darin, der Kern ordnet sie zu.
function draftOf(
  { args, remembered }: Addressed,
  callerPhone: string | null,
  requestedTime: RequestedTime | undefined,
): ConversationDraft {
  const phone = callerPhone ?? args.contact_phone;
  const contact = {
    ...(args.contact_name === undefined ? {} : { contact_name: args.contact_name }),
    ...(phone === undefined ? {} : { contact_phone: phone }),
    ...(args.note === undefined ? {} : { note: args.note }),
    ...(requestedTime === undefined ? {} : { requested_time: requestedTime }),
  };
  if (args.order_type !== 'delivery') {
    return { order_type: args.order_type, items: args.items, ...contact };
  }
  if (args.delivery_address === undefined) {
    throw new Error('saveQuote: Lieferung ohne Adresse');
  }
  return {
    order_type: 'delivery',
    items: args.items,
    ...contact,
    delivery_address: args.delivery_address,
    ...(remembered ? { delivery_address_remembered: true } : {}),
  };
}

function savedCheckOf(result: Extract<SaveOrderQuoteResult, { readonly ok: true }>): SavedQuoteOk {
  const totals = {
    outcome: 'ok',
    next_step: 'proceed',
    quote_id: result.quote_id,
    lines: result.lines,
    ...(result.combos === undefined ? {} : { combos: result.combos }),
    subtotal_cents: result.subtotal_cents,
    total_cents: result.total_cents,
    promised_minutes: result.promised_minutes,
  } as const;
  return result.order_type === 'delivery'
    ? { ...totals, order_type: 'delivery', delivery_fee_cents: result.delivery_fee_cents }
    : { ...totals, order_type: result.order_type, delivery_fee_cents: null };
}

const ALREADY_ORDERED: CreateOrderCheck = {
  outcome: 'already_ordered',
  next_step: 'hand_to_human',
};
const QUOTE_UNKNOWN: CreateOrderCheck = { outcome: 'quote_unknown', next_step: 'hand_to_human' };

// `create_order` (ADR 0070 Punkt 3). Sperr-Reihenfolge: die Zeile des Anrufs, dann das Gespraech und der Tagesabschluss
// (beide in `createOrderFromQuote`). Unter der Sperre der Anruf-Zeile gilt: Eine Wiederholung mit der Nummer, aus der
// dieser Anruf seine Bestellung angelegt hat, liefert dieselbe Antwort, auch nach dem Gespraechsende und auch, wenn sich
// der Preis seither geaendert hat. Sonst legt ein beendeter Anruf nichts mehr an, ein Anruf mit Bestellung keine zweite
// (`already_ordered`), und die Bestellung eines anderen Anrufs zu dieser Nummer bleibt unbekannt. Die neue Bestellung
// steht in derselben Transaktion am Anruf (`order_id`, `outcome = 'ordered'`) und an seinem Rueckruf-Zettel, falls es
// einen gibt. Hat sich der Preis geaendert, legt der
// Port aus demselben Entwurf sofort ein neues Angebot ab; eine Bestellung entsteht dann nicht.
//
// Ohne erreichbares Annahme-Tablet entsteht nichts Neues (ADR 0013). Gefragt wird erst nach der Wiederholung: Was schon
// angelegt ist, bleibt bestellt, auch wenn das Tablet seither schweigt. Das Angebot gilt weiter.
async function createOrderOfCall(
  tenantId: string,
  provider: VoiceProviderName,
  quoteId: string,
  ctx: CheckCallContext,
  seal: OrderSeal,
  consent: RememberCustomerConsent | undefined,
  onTestMark: ((isTest: boolean) => void) | undefined,
  remainingMs: () => number,
): Promise<CreateOrderCheck | OrderCallUnavailable> {
  const deps = { now: () => ctx.now, newId: randomUUID };
  return sealed(() =>
    withUsableCallOrRepeat(tenantId, provider, ctx.callId, onTestMark, async (tx, call) => {
      const existing = await orderForQuote(tx, quoteId);
      if (existing !== undefined && existing.order_id === call.order_id) {
        return orderedCheckOf(tx, existing.order_id);
      }
      if (call.ended) return ENDED;
      if (call.order_id !== null) return ALREADY_ORDERED;
      // Die Bestellung eines anderen Anrufs zu dieser Nummer: fuer diesen Anruf ein unbekanntes Angebot.
      if (existing !== undefined) return QUOTE_UNKNOWN;
      if (!(await isIntakeDeviceReachable(tx, ctx.now))) return INTAKE_UNREACHABLE;
      const created = await createOrderFromQuote(
        tx,
        {
          quote_id: quoteId,
          conversation_ref: call.id,
          actor: 'voice',
          channel: 'voice',
          ...(consent === undefined ? {} : { remember_customer: consent }),
          // Eine Anrufernummer laesst sich faelschen: Ein „ja“ am Telefon ersetzt nie eine schon gemerkte Adresse.
          keep_known_address: true,
        },
        deps,
      );
      if (created.ok) {
        await linkCallOrder(tx, call, created.order_id);
        await attachOrderToCallbackTicket(tx, {
          conversation_ref: call.id,
          order_id: created.order_id,
        });
        const ordered = await orderedCheckOf(tx, created.order_id);
        await allowCommitWait(tx, remainingMs(), ORDER_LOCK_TIMEOUT_MS);
        if (!seal({ check: ordered })) throw new NotSealed();
        return ordered;
      }
      switch (created.error) {
        case 'quote_unknown':
        case 'quote_superseded':
        case 'quote_expired':
        case 'day_closed':
        case 'large_order':
          return { outcome: created.error, next_step: 'hand_to_human' };
        case 'total_changed':
          return requote(tx, call, quoteId, deps, seal);
        default:
          return rejectedOf(created.error);
      }
    }),
  );
}

// `escalate_to_human` (ADR 0074). Sperr-Reihenfolge wie beim Ablegen: die Zeile des Anrufs, dann das Gespraech (im Kern),
// dann der Zettel. Auch fuer einen beendeten Anruf: Der Anrufer hat womoeglich aufgelegt, waehrend die KI uebergab, und
// wartet auf den Rueckruf. Die Bestellung nennt der Anruf, nie die KI. Zettel und `outcome = 'escalated'` entstehen
// gemeinsam. Laeuft eine Sperrfrist ab, ist das Gespraech belegt, und nichts ist angelegt.
async function openTicketOfCall(
  tenantId: string,
  provider: VoiceProviderName,
  request: EscalationRequest,
  ctx: CheckCallContext,
  remainingMs: () => number,
): Promise<CallbackTicketOpened | TicketCallUnavailable> {
  try {
    return await withTenant(
      tenantId,
      async (tx): Promise<CallbackTicketOpened | TicketCallUnavailable> => {
        await limitLockWait(tx, QUOTE_LOCK_TIMEOUT_MS);
        const call = await lockOrCreateOwnCall(tx, provider, ctx.callId);
        if (call === undefined) return { unavailable: 'foreign_call' };
        const opened = await openCallbackTicket(
          tx,
          {
            conversation_ref: call.id,
            reason: request.reason,
            // Die uebermittelte Nummer geht vor; ob sie sich zurueckrufen laesst, prueft der Kern.
            ...(ctx.callerPhone === null ? {} : { callback_phone: ctx.callerPhone }),
            ...(request.callback_phone === undefined
              ? {}
              : { callback_phone_fallback: request.callback_phone }),
            ...(request.draft === undefined ? {} : { draft: request.draft }),
            ...(call.order_id === null ? {} : { order_id: call.order_id }),
            ...(request.incomplete === undefined ? {} : { incomplete: request.incomplete }),
          },
          { now: () => ctx.now, newId: randomUUID },
        );
        if (!opened.ok) throw new Error('openCallbackTicket: gepruefte Eingabe abgelehnt');
        await markCallEscalated(tx, call);
        await allowCommitWait(tx, remainingMs(), QUOTE_LOCK_TIMEOUT_MS);
        return {
          outcome: 'ticket_opened',
          has_callback_number: opened.has_callback_number,
          created: opened.created,
          number_added: opened.number_added,
          resolved: opened.resolved,
          dropped_count: opened.dropped_count,
        };
      },
    );
  } catch (error: unknown) {
    if (isLockConflict(error)) return { unavailable: 'conversation_busy' };
    throw error;
  }
}

// Eine erwartbare Ablehnung des Kerns (etwa ein Artikel, der seit dem Vorlesen nicht mehr verfuegbar ist): ein Ergebnis
// mit dem Code des Kerns, keine Bestellung.
function rejectedOf(reason: OrderRejectionReason): CreateOrderCheck {
  return { outcome: 'order_rejected', next_step: 'hand_to_human', reason };
}

// Wie `withUsableCall` mit der Sperrfrist des Anlegens, aber ein beendeter Anruf geht an die Arbeit weiter: Nach dem
// Gespraechsende gibt es noch die Wiederholung. Die Testmarke des Restaurants liest der Kern (`tenantIsTest`) erst nach
// dem Setzen der Sperrfrist, als eigene Anweisung: So gilt die Frist auch fuer ein Warten auf `tenants`. Die Marke geht
// an `onTestMark`, bevor die Zeile des Anrufs gesperrt wird.
async function withUsableCallOrRepeat<T>(
  tenantId: string,
  provider: VoiceProviderName,
  callId: string,
  onTestMark: ((isTest: boolean) => void) | undefined,
  work: (tx: Tx, call: LockedCall) => Promise<T>,
): Promise<T | CallUnavailable> {
  try {
    return await withTenant(tenantId, async (tx): Promise<T | CallUnavailable> => {
      await limitLockWait(tx, ORDER_LOCK_TIMEOUT_MS);
      onTestMark?.(await tenantIsTest(tx));
      const call = await lockOrCreateOwnCall(tx, provider, callId);
      if (call === undefined) return FOREIGN;
      return work(tx, call);
    });
  } catch (error: unknown) {
    if (isLockConflict(error)) return BUSY;
    throw error;
  }
}

// Der Preis hat sich seit dem Vorlesen geaendert (ADR 0070 Punkt 3): aus dem Entwurf des alten Angebots ein neues ablegen,
// das die KI vorliest und neu bestaetigen laesst. Das Ablegen macht das alte ungueltig. `orderForQuote` hat unter der
// Sperre der Anruf-Zeile schon gezeigt, dass zur alten Nummer keine Bestellung besteht.
async function requote(
  tx: Tx,
  call: LockedCall,
  quoteId: string,
  deps: { readonly now: () => Date; readonly newId: () => string },
  seal: OrderSeal,
): Promise<CreateOrderCheck> {
  const draft = await readQuoteDraft(tx, { quote_id: quoteId, conversation_ref: call.id });
  if (draft === undefined) throw new Error('requote: Angebot ohne Entwurf');
  const saved = await saveOrderQuote(
    tx,
    { conversation_ref: call.id, actor: 'voice', draft },
    deps,
  );
  if (!saved.ok) {
    if (saved.error === 'day_closed' || saved.error === 'large_order') {
      return { outcome: saved.error, next_step: 'hand_to_human' };
    }
    return rejectedOf(saved.error);
  }
  const check = {
    outcome: 'total_changed',
    next_step: 'requote',
    quote_id: saved.quote_id,
    total_cents: saved.total_cents,
  } as const;
  if (!seal({ check, saved: savedCheckOf(saved), draft })) throw new NotSealed();
  return check;
}

// Das Ergebnis einer angelegten Bestellung: Bestellart und vorgelesene Zeit bzw. Wunschzeit, nie Nummer oder Kennung.
// Gelesen aus der Bestellung selbst, damit eine Wiederholung nach dem Gespraechsende (die Angebote sind dann verworfen)
// dasselbe sagt; nur diese Felder, ohne Name, Adresse oder Positionen.
async function orderedCheckOf(
  tx: Tx,
  orderId: string,
): Promise<Extract<CreateOrderCheck, { readonly outcome: 'ordered' }>> {
  const terms = await readQuotedTerms(tx, orderId);
  if (terms === undefined) throw new Error('create_order: angelegte Bestellung nicht lesbar');
  return { outcome: 'ordered', next_step: 'proceed', ...terms };
}
