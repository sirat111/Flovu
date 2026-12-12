import {
  CallbackDraftAddressSchema,
  CallbackDraftItemSchema,
  CallbackPhoneSchema,
  CallbackReasonSchema,
  ContactNameSchema,
  dialablePhoneKeyOf,
  MAX_ORDER_POSITIONS,
  OrderTypeSchema,
  type CallbackDraft,
  type OpenCallbackTicketInput,
} from '@fluvo/schemas';
import { ownField } from './own-field.js';

// Was die KI mit `escalate_to_human` schickt (ADR 0074). Anders als bei jeder anderen Funktion kostet ein Fehler darin
// nie den Aufruf: Der Anrufer wartet schon auf einen Menschen, und ein Zettel mit Luecken ist besser als keiner. Jedes
// Feld wird einzeln gegen sein Schema geprueft; was nicht passt, faellt weg, und `incomplete` sagt es, auch am Zettel. Kein Wert geht
// in eine Meldung.

// Grund, genannte Rufnummer und Entwurf; Gespraech und Bestellung kennt nur der Server.
export type EscalationRequest = Pick<
  OpenCallbackTicketInput,
  'reason' | 'callback_phone' | 'draft' | 'incomplete'
>;

// `null`, leer oder nur Leerraum ist keine Angabe, wie bei den anderen Funktionen.
function isUnspoken(value: unknown): boolean {
  return (
    value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  );
}

function isRecord(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const NAME_EDGE = /[\s.]/u;

// Ein Punkt oder Leerraum am Rand ist Satzzeichen, kein Teil des Namens. Zeichen fuer Zeichen von beiden Seiten: Ein
// Ausdruck fuer den ganzen Rand braucht bei einem langen Lauf im Inneren quadratisch lange und haelt den Server an.
function trimmedName(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  let start = 0;
  let end = value.length;
  while (start < end && NAME_EDGE.test(value.charAt(start))) start += 1;
  while (end > start && NAME_EDGE.test(value.charAt(end - 1))) end -= 1;
  return value.slice(start, end);
}

// Nur, was ein Schema hier koennen muss; das Modul haengt nicht selbst an Zod.
interface Readable<T> {
  readonly safeParse: (
    value: unknown,
  ) => { readonly success: true; readonly data: T } | { readonly success: false };
}

class Reader {
  incomplete = false;

  // Ein Feld gegen sein Schema. Nicht genannt ist keine Luecke, unlesbar schon.
  field<T>(schema: Readable<T>, value: unknown): T | undefined {
    if (isUnspoken(value)) return undefined;
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    this.incomplete = true;
    return undefined;
  }

  // Nur die bekannten eigenen Felder; ein weiteres Feld mit Inhalt (etwa eine Notiz) faellt weg.
  known(value: object, keys: readonly string[]): Record<string, unknown> {
    const entries: [string, unknown][] = [];
    for (const [key, entry] of Object.entries(value)) {
      if (isUnspoken(entry)) continue;
      if (keys.includes(key)) entries.push([key, entry]);
      else this.incomplete = true;
    }
    return Object.fromEntries(entries);
  }

  record(value: unknown): object | undefined {
    if (isUnspoken(value)) return undefined;
    if (isRecord(value)) return value;
    this.incomplete = true;
    return undefined;
  }
}

const ITEM_KEYS = Object.keys(CallbackDraftItemSchema.shape);
const ADDRESS = CallbackDraftAddressSchema.shape;
const ADDRESS_KEYS = Object.keys(ADDRESS);

function itemsOf(reader: Reader, value: unknown): NonNullable<CallbackDraft['items']> {
  if (isUnspoken(value)) return [];
  if (!Array.isArray(value)) {
    reader.incomplete = true;
    return [];
  }
  if (value.length > MAX_ORDER_POSITIONS) reader.incomplete = true;
  return value.slice(0, MAX_ORDER_POSITIONS).flatMap((entry: unknown) => {
    const record = reader.record(entry);
    if (record === undefined) return [];
    const item = reader.field(CallbackDraftItemSchema, reader.known(record, ITEM_KEYS));
    return item === undefined ? [] : [item];
  });
}

function addressOf(reader: Reader, value: unknown): CallbackDraft['delivery_address'] {
  const record = reader.record(value);
  if (record === undefined) return undefined;
  const known = reader.known(record, ADDRESS_KEYS);
  // Jedes Feld einzeln: Eine unlesbare Strasse nimmt die Postleitzahl nicht mit.
  const address = Object.fromEntries(
    Object.entries(ADDRESS).flatMap(([key, schema]) => {
      const read = reader.field(schema, ownField(known, key));
      return read === undefined ? [] : [[key, read]];
    }),
  );
  return Object.keys(address).length === 0 ? undefined : CallbackDraftAddressSchema.parse(address);
}

const DRAFT_KEYS = ['order_type', 'items', 'contact_name', 'delivery_address'] as const;

function draftOf(reader: Reader, value: unknown): CallbackDraft | undefined {
  const record = reader.record(value);
  if (record === undefined) return undefined;
  const known = reader.known(record, DRAFT_KEYS);
  const orderType = reader.field(OrderTypeSchema, known['order_type']);
  const items = itemsOf(reader, known['items']);
  const name = reader.field(ContactNameSchema, trimmedName(known['contact_name']));
  const address = addressOf(reader, known['delivery_address']);
  const draft: CallbackDraft = {
    ...(orderType === undefined ? {} : { order_type: orderType }),
    ...(items.length === 0 ? {} : { items }),
    ...(name === undefined ? {} : { contact_name: name }),
    ...(address === undefined ? {} : { delivery_address: address }),
  };
  return Object.keys(draft).length === 0 ? undefined : draft;
}

// Eine Nummer, die niemand waehlen kann, oder eine mit Freitext ist keine.
function phoneOf(reader: Reader, value: unknown): string | undefined {
  const phone = reader.field(CallbackPhoneSchema, value);
  if (phone === undefined || dialablePhoneKeyOf(phone) !== null) return phone;
  reader.incomplete = true;
  return undefined;
}

// `quote_id` darf mitkommen und zaehlt nicht: Das Angebot findet der Server ueber das Gespraech.
const ARGUMENT_KEYS = ['reason', 'callback_phone', 'draft', 'quote_id'] as const;

export function readEscalation(raw: unknown): EscalationRequest {
  const reader = new Reader();
  const args = reader.known(isRecord(raw) ? raw : {}, ARGUMENT_KEYS);
  const reason = reader.field(CallbackReasonSchema, ownField(args, 'reason'));
  // Ohne lesbaren Grund steht `other` am Zettel, und die Meldung sagt, dass er fehlt.
  if (reason === undefined) reader.incomplete = true;
  const phone = phoneOf(reader, ownField(args, 'callback_phone'));
  const draft = draftOf(reader, ownField(args, 'draft'));
  return {
    reason: reason ?? 'other',
    ...(phone === undefined ? {} : { callback_phone: phone }),
    ...(draft === undefined ? {} : { draft }),
    ...(reader.incomplete ? { incomplete: true } : {}),
  };
}
