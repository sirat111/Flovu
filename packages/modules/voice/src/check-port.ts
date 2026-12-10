import {
  checkDeliveryAddress,
  checkMenuItem,
  checkOpeningState,
  checkOrderQuote,
  findKnownCustomer,
  saveOrderQuote,
  supersedeConversationQuotes,
  tenantExpectsContactName,
  type OrderCheckContext,
} from '@fluvo/core';
import { isLockTimeout, sql, withTenant, type Tx } from '@fluvo/db';
import type {
  AddressCheck,
  CheckMenuItemArgs,
  KnownCustomerCheck,
  MenuItemCheck,
  OpeningCheck,
  OrderType,
  QuoteOrderArgs,
  SavedOrderQuoteCheck,
  SavedQuoteDraft,
  SaveOrderQuoteResult,
  ValidateAddressArgs,
  VoiceProviderName,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { lockOrCreateOwnCall, type LockedCall } from './call-log.js';

// Was der Server zum Anruf weiss, nie aus den Argumenten: Uhr und uebermittelte Rufnummer (`null`, wenn keine kam) wie
// fuer den Kern, dazu die Anruf-ID des Anbieters, ueber die der Server das Gespraech findet und die die Meldung nennt.
export type CheckCallContext = OrderCheckContext & { readonly callId: string };

// Das Gespraech eines Anrufs laesst sich gerade nicht nutzen: Der Anruf ist beendet, die Anruf-ID gehoert einem anderen
// Restaurant, oder ein anderer Aufruf haelt das Gespraech laenger als die Sperrfrist. Die KI uebergibt dann an einen
// Menschen; abgelegt oder ungueltig gemacht ist nichts.
export interface QuoteCallUnavailable {
  readonly unavailable: 'call_ended' | 'foreign_call' | 'conversation_busy';
}

// Die Rechnung nimmt an, was das Ablegen eben ablehnte, etwa weil sich die Pflege dazwischen geaendert hat. Eine eigene
// Klasse, damit der Meldeweg diesen Fall von anderen Fehlern unterscheidet.
export class QuoteRejectionMismatchError extends Error {
  override readonly name = 'QuoteRejectionMismatchError';
}

// Die Pruef-Funktionen des Kerns, gebunden an ein Restaurant: Jeder Aufruf laeuft in einer eigenen Transaktion mit
// dessen Tenant-Kontext. Der Handler kennt nur diese Form; Tests ersetzen sie, ohne Datenbank.
export interface OrderCheckPort {
  readonly checkMenuItem: (
    args: CheckMenuItemArgs,
    ctx: OrderCheckContext,
  ) => Promise<MenuItemCheck>;
  readonly checkDeliveryAddress: (args: ValidateAddressArgs) => Promise<AddressCheck>;
  readonly checkOpeningState: (ctx: OrderCheckContext) => Promise<OpeningCheck>;
  readonly findKnownCustomer: (ctx: OrderCheckContext) => Promise<KnownCustomerCheck>;
  // Ob das Restaurant fuer diese Bestellart einen Namen erwartet (`expectsContactName` des Kerns mit seiner Einstellung).
  readonly expectsContactName: (orderType: OrderType) => Promise<boolean>;
  // Legt ein Angebot unter dem Gespraech des Anrufs ab. Name und Adresse kommen aus den Argumenten, die Rufnummer nur
  // aus `ctx`.
  readonly saveQuote: (
    args: QuoteOrderArgs,
    ctx: CheckCallContext,
  ) => Promise<SavedOrderQuoteCheck | QuoteCallUnavailable>;
  // Macht die Angebote des Gespraechs ungueltig, ohne ein neues abzulegen. `undefined`: erledigt.
  readonly supersedeQuotes: (ctx: CheckCallContext) => Promise<QuoteCallUnavailable | undefined>;
}

export interface TenantCheckPortOptions {
  // Der Anbieter des Anrufs; heute gibt es nur Retell.
  readonly provider?: VoiceProviderName;
}

// Wie lange das Ablegen auf eine Sperre wartet, je Wartestelle. Eine Transaktion wartet hoechstens an fuenf Stellen:
// Anlegen der Zeile des Anrufs (ein gleichzeitiges Anlegen derselben Anruf-ID), Sperren dieser Zeile (`for update`),
// Gespraech, Tagesabschluss und das Ungueltigmachen in `order_quotes` (dort ggf. hinter dem Aufraeum-Takt). Fuenfmal
// die Frist bleibt unter der harten Frist des Funktionsaufrufs (2 s), damit die Uebergabe den Anrufer noch erreicht.
const QUOTE_LOCK_TIMEOUT = '350ms';

async function limitLockWait(tx: Tx): Promise<void> {
  await tx.execute(sql`select set_config('lock_timeout', ${QUOTE_LOCK_TIMEOUT}, true)`);
}

const FOREIGN: QuoteCallUnavailable = { unavailable: 'foreign_call' };
const ENDED: QuoteCallUnavailable = { unavailable: 'call_ended' };
const BUSY: QuoteCallUnavailable = { unavailable: 'conversation_busy' };

// Die eigene, nicht beendete Zeile des Anrufs, gesperrt; fehlt sie, wird sie angelegt. Eine fremde Anruf-ID legt nichts
// an. So steht fest, wem der Anruf gehoert, bevor irgendeine Antwort hinausgeht.
async function usableCall(
  tx: Tx,
  provider: VoiceProviderName,
  callId: string,
): Promise<LockedCall | QuoteCallUnavailable> {
  await limitLockWait(tx);
  const call = await lockOrCreateOwnCall(tx, provider, callId);
  if (call === undefined) return FOREIGN;
  if (call.ended) return ENDED;
  return call;
}

// Eine Transaktion unter dem Gespraech des Anrufs; laeuft eine Sperrfrist ab, ist es belegt.
async function withUsableCall<T>(
  tenantId: string,
  provider: VoiceProviderName,
  callId: string,
  work: (tx: Tx, call: LockedCall) => Promise<T>,
): Promise<T | QuoteCallUnavailable> {
  try {
    return await withTenant(tenantId, async (tx): Promise<T | QuoteCallUnavailable> => {
      const call = await usableCall(tx, provider, callId);
      if ('unavailable' in call) return call;
      return work(tx, call);
    });
  } catch (error: unknown) {
    if (isLockTimeout(error)) return BUSY;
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
    checkDeliveryAddress: (args) => withTenant(tenantId, (tx) => checkDeliveryAddress(tx, args)),
    checkOpeningState: (ctx) => withTenant(tenantId, (tx) => checkOpeningState(tx, ctx)),
    findKnownCustomer: (ctx) => withTenant(tenantId, (tx) => findKnownCustomer(tx, ctx)),
    expectsContactName: (orderType) =>
      withTenant(tenantId, (tx) => tenantExpectsContactName(tx, orderType)),
    saveQuote: (args, ctx) => saveQuote(tenantId, provider, args, ctx),
    supersedeQuotes: (ctx) =>
      withUsableCall(tenantId, provider, ctx.callId, async (tx, call) => {
        const result = await supersedeConversationQuotes(
          tx,
          { conversation_ref: call.id },
          { now: () => ctx.now },
        );
        if (!result.ok) throw new Error('supersedeQuotes: Kennung des Anrufs unlesbar');
        return undefined;
      }),
  };
}

// Sperr-Reihenfolge: die Zeile des Anrufs, dann das Gespraech (im Kern), dann der Tagesabschluss. Das Gespraech ist die
// `id` der Zeile in `voice_calls`, nie die Anruf-ID von Retell und nie ein Argument der KI. Obergrenze und
// abgeschlossener Tag haben eine eigene Antwort; jede andere Ablehnung der Rechnung beantwortet danach die Pruefung des
// Kerns so fein wie `checkOrderQuote`, in einer eigenen Transaktion.
async function saveQuote(
  tenantId: string,
  provider: VoiceProviderName,
  args: QuoteOrderArgs,
  ctx: CheckCallContext,
): Promise<SavedOrderQuoteCheck | QuoteCallUnavailable> {
  const draft = draftOf(args, ctx.callerPhone);
  const result = await withUsableCall(tenantId, provider, ctx.callId, (tx, call) =>
    saveOrderQuote(
      tx,
      { conversation_ref: call.id, actor: 'voice', draft },
      { now: () => ctx.now, newId: randomUUID },
    ),
  );
  if ('unavailable' in result) return result;
  if (result.ok) return savedCheckOf(result);
  if (result.error === 'quote_limit_reached' || result.error === 'day_closed') {
    return { outcome: result.error, next_step: 'hand_to_human' };
  }
  const fine = await withTenant(tenantId, (tx) => checkOrderQuote(tx, args, ctx));
  if (fine.outcome !== 'ok') return fine;
  // Kein Satz trifft das; die KI uebergibt. Seit der Handler den Namen mit der Regel des Entwurfs prueft, fuehrt hierher
  // nur noch eine Aenderung der Pflege zwischen beiden Transaktionen; der Wurf bleibt als Absicherung.
  throw new QuoteRejectionMismatchError('saveQuote: Ablehnung ohne Gegenstueck in der Rechnung');
}

// Der Entwurf des Angebots: Positionen, Name und Adresse aus den Argumenten, die Rufnummer nur vom Server. Eine
// Lieferung ohne Strasse oder Hausnummer kommt hier nicht an; der Handler fragt vorher nach.
function draftOf(args: QuoteOrderArgs, callerPhone: string | null): SavedQuoteDraft {
  const contact = {
    ...(args.contact_name === undefined ? {} : { contact_name: args.contact_name }),
    ...(callerPhone === null ? {} : { contact_phone: callerPhone }),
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
  };
}

function savedCheckOf(
  result: Extract<SaveOrderQuoteResult, { readonly ok: true }>,
): SavedOrderQuoteCheck {
  const totals = {
    outcome: 'ok',
    next_step: 'proceed',
    quote_id: result.quote_id,
    lines: result.lines,
    subtotal_cents: result.subtotal_cents,
    total_cents: result.total_cents,
    promised_minutes: result.promised_minutes,
  } as const;
  return result.order_type === 'delivery'
    ? { ...totals, order_type: 'delivery', delivery_fee_cents: result.delivery_fee_cents }
    : { ...totals, order_type: result.order_type, delivery_fee_cents: null };
}
