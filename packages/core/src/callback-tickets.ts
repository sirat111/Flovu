import { isDeepStrictEqual } from 'node:util';
import { notifyTenantChanged, sql, type Tx } from '@fluvo/db';
import {
  AttachOrderToCallbackTicketInputSchema,
  CallbackDraftSchema,
  OpenCallbackTicketInputSchema,
  ResolveCallbackTicketInputSchema,
  SavedQuoteDraftSchema,
  dialablePhoneKeyOf,
  type AttachOrderToCallbackTicketInput,
  type CallbackDraft,
  type CallbackDraftItem,
  type OpenCallbackTicketInput,
  type OpenCallbackTicketResult,
  type OrderingMenuItem,
  type ResolveCallbackTicketInput,
  type ResolveCallbackTicketResult,
  type SavedQuoteDraft,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { readOrderingMenu } from './ordering-menu.js';
import { readTenantPhoneKeys, rememberableKey } from './phone-key-rule.js';
import { lockConversation } from './saved-quotes.js';
import { rowCountOf, TENANT } from './sql-helpers.js';

// Rueckruf-Zettel (ADR 0074): Ein Gespraech kommt nicht weiter, ein Mensch soll zurueckrufen. Der Zettel ist keine
// Bestellung: Er schreibt weder Bestellung noch Ereignis und laeuft an keiner Zustandsmaschine vorbei. Je Gespraech gibt
// es hoechstens einen; eine Wiederholung liefert denselben und traegt hoechstens einmal die fehlende Rueckrufnummer nach,
// solange er offen ist. Er traegt Rufnummer, Name und Adresse
// (Klasse a): Keine Fehlermeldung hier nennt sie, und der Loeschweg nimmt ihn mit (`erase-customer-data.ts`).
//
// Sperr-Reihenfolge: das Gespraech (dieselbe Sperre wie Angebot und Anlegen), dann der Zettel. Anlegen und Anhaengen der
// Bestellung ordnen sich so seriell mit Ablegen, Anlegen und Verwerfen der Angebote. Dazwischen liest das Anlegen die
// Rufnummern-Regel des Restaurants mit Lesesperre und wartet so auf ein laufendes `setTenantAreaCode`.
//
// Ohne Ereignis erfuehre die Live-Meldung nichts: Jede Aenderung an einem Zettel sendet deshalb selbst das Signal (ADR 0076).

type TicketRow = { readonly id: string; readonly has_phone: boolean; readonly resolved: boolean };
type QuoteRow = { readonly draft: unknown; readonly valid: boolean };

interface TicketDraft {
  readonly draft: CallbackDraft | undefined;
  readonly droppedCount: number;
}

const DRAFT_FIELDS = ['order_type', 'items', 'contact_name', 'delivery_address'] as const;
const NO_DRAFT: TicketDraft = { draft: undefined, droppedCount: 0 };

async function ticketOfConversation(
  tx: Tx,
  conversationRef: string,
): Promise<TicketRow | undefined> {
  const res = await tx.execute<TicketRow>(sql`
    select id, callback_phone is not null as has_phone, resolved_at is not null as resolved
      from callback_tickets
     where tenant_id = ${TENANT} and conversation_ref = ${conversationRef}
  `);
  return res.rows[0];
}

// Das juengste Angebot des Gespraechs und ob es noch gilt: nicht ungueltig gemacht und nicht abgelaufen.
async function youngestQuoteOf(
  tx: Tx,
  conversationRef: string,
  now: Date,
): Promise<{ readonly ticketDraft: TicketDraft; readonly valid: boolean } | undefined> {
  const res = await tx.execute<QuoteRow>(sql`
    select draft, superseded_at is null and expires_at > ${now} as valid from order_quotes
     where tenant_id = ${TENANT} and conversation_ref = ${conversationRef}
     order by created_at desc, superseded_at desc nulls first, id
     limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  const draft = SavedQuoteDraftSchema.safeParse(row.draft);
  // Ein unlesbares Angebot kostet nur den Entwurf, nie den Zettel.
  if (!draft.success) return { ticketDraft: { draft: undefined, droppedCount: 1 }, valid: false };
  return { ticketDraft: ticketDraftOf(draft.data), valid: row.valid };
}

// Nur Positionen als Kennungen, Name und Adresse. Jede Notiz bleibt weg: Sie kann Gesundheitsangaben tragen. Die
// Rufnummer steht am Zettel selbst. Eine gewaehlte Kombi kennt der Zettel nicht; sie zaehlt als nicht uebernommen.
function ticketDraftOf(quote: SavedQuoteDraft): TicketDraft {
  return {
    draft: CallbackDraftSchema.parse({
      order_type: quote.order_type,
      items: quote.items.map(({ note: _note, ...item }) => item),
      ...(quote.contact_name === undefined ? {} : { contact_name: quote.contact_name }),
      ...(quote.order_type === 'delivery' ? { delivery_address: quote.delivery_address } : {}),
      ...(quote.order_type === 'delivery' && quote.delivery_address_remembered === true
        ? { delivery_address_remembered: true }
        : {}),
    }),
    droppedCount: quote.combos?.length ?? 0,
  };
}

// Der Entwurf des Kanals ist Benutzereingabe: Eine Kennung, die die Karte nicht kennt, faellt weg und wird gezaehlt. Ein
// Gericht, das gerade „aus“ ist, bleibt, der Mensch klaert es am Telefon.
async function knownDraftOf(tx: Tx, draft: CallbackDraft): Promise<TicketDraft> {
  const { items = [], ...rest } = draft;
  let droppedCount = 0;
  const known: CallbackDraftItem[] = [];
  if (items.length > 0) {
    const menu = await readOrderingMenu(tx);
    const byId = new Map(menu.categories.flatMap((c) => c.items.map((item) => [item.id, item])));
    for (const item of items) {
      const checked = knownItemOf(byId.get(item.item_id.toLowerCase()), item);
      droppedCount += checked.dropped;
      if (checked.item !== undefined) known.push(checked.item);
    }
  }
  const kept: CallbackDraft = { ...rest, ...(known.length > 0 ? { items: known } : {}) };
  return { draft: isEmptyDraft(kept) ? undefined : kept, droppedCount };
}

function knownItemOf(
  dish: OrderingMenuItem | undefined,
  item: CallbackDraftItem,
): { readonly item: CallbackDraftItem | undefined; readonly dropped: number } {
  const variantId = item.variant_id.toLowerCase();
  if (dish === undefined || !dish.variants.some((variant) => variant.id === variantId)) {
    return { item: undefined, dropped: 1 };
  }
  const options = dish.options.filter((o) => o.surcharges.some((s) => s.variant_id === variantId));
  const choices = dish.choice_groups.flatMap((group) => group.choices);
  const { option_ids, choice_ids, removed_ingredient_ids, ...base } = item;
  const optionIds = keptOf(option_ids, options);
  const choiceIds = keptOf(choice_ids, choices);
  const ingredientIds = keptOf(removed_ingredient_ids, dish.ingredients);
  return {
    item: {
      ...base,
      ...(optionIds.kept.length > 0 ? { option_ids: optionIds.kept } : {}),
      ...(choiceIds.kept.length > 0 ? { choice_ids: choiceIds.kept } : {}),
      ...(ingredientIds.kept.length > 0 ? { removed_ingredient_ids: ingredientIds.kept } : {}),
    },
    dropped: optionIds.dropped + choiceIds.dropped + ingredientIds.dropped,
  };
}

function keptOf(
  ids: readonly string[] | undefined,
  offered: readonly { readonly id: string }[],
): { readonly kept: readonly string[]; readonly dropped: number } {
  if (ids === undefined) return { kept: [], dropped: 0 };
  const kept = ids.filter((id) => offered.some((entry) => entry.id === id.toLowerCase()));
  return { kept, dropped: ids.length - kept.length };
}

function isEmptyDraft(draft: CallbackDraft): boolean {
  return (
    draft.order_type === undefined &&
    (draft.items ?? []).length === 0 &&
    draft.contact_name === undefined &&
    Object.keys(draft.delivery_address ?? {}).length === 0
  );
}

// Was der Mensch beim Rueckruf sehen soll, in dieser Reihenfolge: das gueltige Angebot (gerechnet und vorgelesen), der
// Entwurf des Kanals (neuer als ein ungueltig gemachtes Angebot). Was der Kanal nicht nennt, bleibt aus dem juengsten
// Angebot: Ein blosser Name verdraengt nicht, was schon aufgenommen war.
async function draftFor(
  tx: Tx,
  conversationRef: string,
  fromChannel: CallbackDraft | undefined,
  now: Date,
): Promise<TicketDraft> {
  const quote = await youngestQuoteOf(tx, conversationRef, now);
  const given = withoutEcho(fromChannel, quote?.ticketDraft.draft);
  if (quote?.valid === true) return validQuoteDraft(quote.ticketDraft, given);
  const known =
    given === undefined || isEmptyDraft(given) ? NO_DRAFT : await knownDraftOf(tx, given);
  if (quote === undefined) return known;
  return mergedDraft(quote.ticketDraft, known);
}

// Von einer nachgeschlagenen Adresse kennt der Kanal nur die Strasse. Nennt er genau diese, wiederholt er sie nur; sie
// verdraengt die ganze Adresse nicht.
function withoutEcho(
  given: CallbackDraft | undefined,
  quoted: CallbackDraft | undefined,
): CallbackDraft | undefined {
  if (given?.delivery_address === undefined || quoted?.delivery_address_remembered !== true) {
    return given;
  }
  const { delivery_address: named, ...rest } = given;
  const { street, ...more } = named;
  const isEcho =
    Object.keys(more).length === 0 &&
    street?.toLowerCase() === quoted.delivery_address?.street?.toLowerCase();
  return isEcho ? rest : given;
}

// Das gueltige Angebot gilt, wie es vorgelesen wurde; nur der Name kommt hinzu, wenn es keinen traegt. Nennt der Kanal
// etwas anderes als das Angebot, zaehlt das als Luecke: Der Mensch fragt nach, statt dem Angebot blind zu folgen.
function validQuoteDraft(quote: TicketDraft, channel: CallbackDraft | undefined): TicketDraft {
  if (quote.draft === undefined || channel === undefined) return quote;
  const draft: CallbackDraft = { contact_name: channel.contact_name, ...quote.draft };
  const differing = DRAFT_FIELDS.filter(
    (field) => channel[field] !== undefined && !isDeepStrictEqual(channel[field], draft[field]),
  );
  return {
    draft: CallbackDraftSchema.parse(draft),
    droppedCount: quote.droppedCount + differing.length,
  };
}

// Je Feld geht der Kanal vor. Die Adresse gilt als Ganzes, denn Teile zweier Adressen ergaeben eine dritte; nennt der
// Kanal weniger davon als das Angebot, zaehlt das als Luecke. Zu einer Abholung gehoert keine Adresse aus dem Angebot.
function mergedDraft(quote: TicketDraft, channel: TicketDraft): TicketDraft {
  const {
    delivery_address: quoted,
    delivery_address_remembered: lookedUp,
    ...rest
  } = {
    ...quote.draft,
  };
  const named = channel.draft?.delivery_address;
  const merged: CallbackDraft = { ...rest, ...channel.draft };
  const address = named ?? (merged.order_type === 'delivery' ? quoted : undefined);
  const draft: CallbackDraft = {
    ...merged,
    ...(address === undefined ? {} : { delivery_address: address }),
    ...(address !== undefined && named === undefined && lookedUp === true
      ? { delivery_address_remembered: true }
      : {}),
  };
  // Die Abholung stammt noch aus dem Angebot, die Adresse ist neuer: Welche Bestellart gilt, klaert der Mensch.
  if (
    named !== undefined &&
    channel.draft?.order_type === undefined &&
    draft.order_type === 'pickup'
  )
    delete draft.order_type;
  const lostAddress =
    named !== undefined && Object.keys(quoted ?? {}).some((key) => !Object.hasOwn(named, key));
  const quotedDropped = channel.draft?.items === undefined ? quote.droppedCount : 0;
  return {
    draft: isEmptyDraft(draft) ? undefined : draft,
    droppedCount: channel.droppedCount + quotedDropped + (lostAddress ? 1 : 0),
  };
}

interface CallbackNumber {
  readonly phone: string;
  readonly key: string;
}

// Die erste Nummer, die ein Mensch waehlen kann und die nicht dem Restaurant selbst gehoert. Nur sie steht am Zettel:
// Ohne Suchschluessel faende der Loeschweg sie nie wieder, und zurueckrufen liesse sie sich auch nicht.
async function callbackNumberOf(
  tx: Tx,
  candidates: readonly string[],
): Promise<CallbackNumber | undefined> {
  if (candidates.length === 0) return undefined;
  const keys = await readTenantPhoneKeys(tx, { lock: true });
  for (const phone of candidates) {
    const key = rememberableKey(dialablePhoneKeyOf(phone, keys.rule), keys);
    if (key !== null) return { phone, key };
  }
  return undefined;
}

// Der Anrufer nennt seine Nummer erst nach dem ersten Aufruf (ADR 0074 B6). Die Bedingung steht in der Anweisung, nicht
// nur davor: Ein Mensch kann den Zettel gerade erledigen, dann bleibt er, wie er ist.
async function addMissingNumber(
  tx: Tx,
  ticketId: string,
  candidates: readonly string[],
): Promise<boolean> {
  const number = await callbackNumberOf(tx, candidates);
  if (number === undefined) return false;
  const res = await tx.execute(sql`
    update callback_tickets set callback_phone = ${number.phone}, callback_phone_key = ${number.key}
     where tenant_id = ${TENANT} and id = ${ticketId} and callback_phone is null and resolved_at is null
  `);
  return rowCountOf(res) === 1;
}

export async function openCallbackTicket(
  tx: Tx,
  input: OpenCallbackTicketInput,
  deps: Clock & IdSource,
): Promise<OpenCallbackTicketResult> {
  const parsed = OpenCallbackTicketInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  await lockConversation(tx, data.conversation_ref);

  const existing = await ticketOfConversation(tx, data.conversation_ref);
  const candidates = [data.callback_phone, data.callback_phone_fallback].filter(
    (phone) => phone !== undefined,
  );
  if (existing !== undefined) {
    const added = !existing.has_phone && (await addMissingNumber(tx, existing.id, candidates));
    if (added) await notifyTenantChanged(tx);
    return {
      ok: true,
      ticket_id: existing.id,
      created: false,
      has_callback_number: existing.has_phone || added,
      number_added: added,
      resolved: existing.resolved,
      dropped_count: 0,
    };
  }

  const now = deps.now();
  const number = await callbackNumberOf(tx, candidates);
  const ticketDraft =
    data.order_id === undefined
      ? await draftFor(tx, data.conversation_ref, data.draft, now)
      : NO_DRAFT;
  const { draft } = ticketDraft;
  const droppedPhone = candidates.length > 0 && number === undefined ? 1 : 0;
  const droppedCount = ticketDraft.droppedCount + droppedPhone;
  const incomplete = data.incomplete === true || droppedCount > 0;
  const id = deps.newId();
  await tx.execute(sql`
    insert into callback_tickets
      (tenant_id, id, conversation_ref, reason, callback_phone, callback_phone_key, draft, incomplete, order_id,
       created_at)
    values
      (${TENANT}, ${id}, ${data.conversation_ref}, ${data.reason}, ${number?.phone ?? null},
       ${number?.key ?? null},
       ${draft === undefined ? null : JSON.stringify(draft)}::jsonb, ${incomplete}, ${data.order_id ?? null},
       ${now})
  `);
  await notifyTenantChanged(tx);
  return {
    ok: true,
    ticket_id: id,
    created: true,
    has_callback_number: number !== undefined,
    number_added: false,
    resolved: false,
    dropped_count: droppedCount,
  };
}

// In der Transaktion, die die Bestellung anlegt: Sie kommt auf den offenen Zettel des Gespraechs, und sein Entwurf geht,
// denn die Kundendaten stehen jetzt an der Bestellung. `false`: kein offener Zettel ohne Bestellung.
export async function attachOrderToCallbackTicket(
  tx: Tx,
  input: AttachOrderToCallbackTicketInput,
): Promise<boolean> {
  // Beide Kennungen stammen vom Server; eine unlesbare ist ein Programmierfehler, kein erwartbarer Fall.
  const data = AttachOrderToCallbackTicketInputSchema.parse(input);
  await lockConversation(tx, data.conversation_ref);
  const res = await tx.execute(sql`
    update callback_tickets set order_id = ${data.order_id}, draft = null
     where tenant_id = ${TENANT} and conversation_ref = ${data.conversation_ref}
       and order_id is null and resolved_at is null
  `);
  if (rowCountOf(res) !== 1) return false;
  await notifyTenantChanged(tx);
  return true;
}

// Nur ein Mensch erledigt einen Zettel, einmal; der erste Zeitpunkt bleibt. Springt die Uhr zurueck, gilt die Anlage.
export async function resolveCallbackTicket(
  tx: Tx,
  input: ResolveCallbackTicketInput,
  deps: Clock,
): Promise<ResolveCallbackTicketResult> {
  const parsed = ResolveCallbackTicketInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const id = parsed.data.ticket_id;
  const res = await tx.execute(sql`
    update callback_tickets set resolved_at = greatest(${deps.now()}::timestamptz, created_at)
     where tenant_id = ${TENANT} and id = ${id} and resolved_at is null
  `);
  if (rowCountOf(res) === 1) {
    await notifyTenantChanged(tx);
    return { ok: true, changed: true };
  }
  const known = await tx.execute(sql`
    select 1 from callback_tickets where tenant_id = ${TENANT} and id = ${id}
  `);
  return known.rows.length > 0 ? { ok: true, changed: false } : { ok: false, error: 'not_found' };
}
