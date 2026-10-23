import { sql, type Tx } from '@fluvo/db';
import {
  actorKindOf,
  ActorSchema,
  ChannelSchema,
  OrderHistoryEntrySchema,
  OrderHistoryEventTypeSchema,
  type OrderHistoryEntry,
  type OrderHistoryEventType,
} from '@fluvo/schemas';
import { issuesOf, toIso, UUID_PATTERN, type Numeric, type RowIssue } from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';

// Leseweg des Verlaufs einer Bestellung (Seite „Heute", Detailblatt). `order_events` wird nur gelesen
// (Regel 7). Der Akteur erscheint nur als Art; seine ID verlaesst den Kern nie (Beschaeftigtendaten,
// Q10). Aus dem Payload werden nur Grund-Code, Fassungsnummer und Kanal gelesen — nie Betraege, nie
// Freitext, nie der Payload selbst. Andere Ereignisarten als die der Positivliste fallen schon in der
// Abfrage heraus.

// Ein ausgelassener Eintrag, personenfrei: Folgenummer, Ereignisart und die Ursache als Feldpfad und
// Zod-Code — nie ein Wert.
export interface SkippedHistoryEntry {
  readonly seq: number;
  readonly type: OrderHistoryEventType;
  readonly issues: readonly RowIssue[];
}

// Ein Eintrag, der bleibt, aber ein Feld verloren hat (ein Kanal ausserhalb der bekannten Werte).
export interface DegradedHistoryEntry {
  readonly seq: number;
  readonly type: OrderHistoryEventType;
  readonly field: 'channel';
}

export type OrderHistoryResult =
  | {
      readonly ok: true;
      readonly history: readonly OrderHistoryEntry[];
      // Eintraege, die die Verlaufsform verletzen: sie fehlen in `history`, damit ein kaputter Eintrag
      // nicht den ganzen Verlauf kippt, und werden dem Aufrufer zum Protokollieren gemeldet.
      readonly skipped: readonly SkippedHistoryEntry[];
      readonly degraded: readonly DegradedHistoryEntry[];
    }
  | { readonly ok: false; readonly reason: 'not_found' };

type EventRow = {
  seq: Numeric;
  type: string;
  actor: string;
  occurred_at: Date | string;
  reason_code: string | null;
  to_revision: string | null;
  channel: string | null;
};

const DIGITS = /^[0-9]+$/;

function isEndWithReason(type: OrderHistoryEventType): boolean {
  return type === 'order.cancelled' || type === 'order.ended_unpaid';
}

// Baut den Eintrag aus den Rohwerten; geprueft wird er danach als Ganzes gegen das Verlaufs-Schema. Ein
// Akteur ausserhalb von `ActorSchema` ergibt keine Art, und der Eintrag scheitert an der Pruefung,
// statt eine Art zu raten.
function toCandidate(row: EventRow, type: OrderHistoryEventType): Record<string, unknown> {
  const actor = ActorSchema.safeParse(row.actor);
  const entry: Record<string, unknown> = {
    type,
    occurred_at: toIso(row.occurred_at),
    actor_kind: actor.success ? actorKindOf(actor.data) : undefined,
    reason_code: isEndWithReason(type) ? row.reason_code : null,
  };
  if (type === 'order.amended' && row.to_revision !== null && DIGITS.test(row.to_revision)) {
    entry['revision'] = Number(row.to_revision);
  }
  if (type === 'order.created' && ChannelSchema.safeParse(row.channel).success) {
    entry['channel'] = row.channel;
  }
  return entry;
}

export async function readOrderHistory(tx: Tx, orderId: string): Promise<OrderHistoryResult> {
  // Ungueltige, unbekannte und fremde IDs geben dasselbe `not_found` (kein Orakel; RLS macht fremd ==
  // unbekannt). Die Existenz entscheidet `orders`, damit eine Bestellung ohne Ereignisse einen leeren
  // Verlauf hat statt `not_found`.
  if (!UUID_PATTERN.test(orderId)) return { ok: false, reason: 'not_found' };
  const head = await tx.execute<{ id: string }>(
    sql`select o.id from orders o where o.id = ${orderId} and o.tenant_id = ${TENANT}`,
  );
  if (head.rows[0] === undefined) return { ok: false, reason: 'not_found' };

  const res = await tx.execute<EventRow>(sql`
    select e.seq, e.type, e.actor, e.occurred_at,
           e.payload ->> 'reason_code' as reason_code,
           e.payload ->> 'to_revision' as to_revision,
           e.payload ->> 'channel' as channel
      from order_events e
     where e.order_id = ${orderId}
       and e.tenant_id = ${TENANT}
       and e.type in ${[...OrderHistoryEventTypeSchema.options]}
     order by e.seq
  `);

  const history: OrderHistoryEntry[] = [];
  const skipped: SkippedHistoryEntry[] = [];
  const degraded: DegradedHistoryEntry[] = [];
  for (const row of res.rows) {
    // Die Abfrage filtert schon auf die Positivliste; eine andere Art hier waere ein Programmfehler.
    const type = OrderHistoryEventTypeSchema.safeParse(row.type);
    if (!type.success) throw new Error('readOrderHistory: Ereignisart ausserhalb der Positivliste');
    const seq = Number(row.seq);
    const entry = OrderHistoryEntrySchema.safeParse(toCandidate(row, type.data));
    if (!entry.success) {
      skipped.push({ seq, type: type.data, issues: issuesOf(entry.error) });
      continue;
    }
    history.push(entry.data);
    // Ein vorhandener, aber unbekannter Kanal fehlt im Eintrag; das wird gemeldet, nicht verschwiegen.
    if (type.data === 'order.created' && row.channel !== null && !('channel' in entry.data)) {
      degraded.push({ seq, type: type.data, field: 'channel' });
    }
  }
  return { ok: true, history, skipped, degraded };
}
