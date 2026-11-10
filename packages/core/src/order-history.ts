import { sql, type Tx } from '@fluvo/db';
import {
  actorKindOf,
  ActorSchema,
  ChannelSchema,
  fieldIssuesOf,
  isOwnerLogStep,
  ManualTotalClearedSchema,
  ManualTotalSchema,
  OrderHistoryEntrySchema,
  OrderHistoryEventTypeSchema,
  RemovalSnapshotSchema,
  StoredIdSchema,
  type FieldIssue,
  type OrderHistoryEntry,
  type OrderHistoryEventType,
  type OwnerOrderHistoryEntry,
} from '@fluvo/schemas';
import { toIso, type Numeric } from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';
import { LOGGED_ORDER_EVENTS, namedActorOf, USER_ID_OF_ACTOR } from './staff-names.js';

// Leseweg des Verlaufs einer Bestellung (Seite „Heute", Detailblatt; Lese-Ansicht des Inhabers). `order_events` wird
// nur gelesen (Regel 7). Der Akteur erscheint fuer die Annahme nur als Art; seine ID verlaesst den Kern nie
// (Beschaeftigtendaten, Q10). Fuer den Inhaber kommen die Rolle und bei Protokoll-Ereignissen der Name dazu. Aus dem
// Payload werden nur Grund-Code, Fassungsnummer, Kanal und die Merkmale zum Gesamtpreis von Hand gelesen — nie
// Betraege, nie Freitext, nie der Payload selbst. Andere Ereignisarten als die der Positivliste fallen schon in der
// Abfrage heraus. Die Namen weggelassener Zutaten stehen nicht im Ereignis: Sie kommen aus der eingefrorenen
// Fassung des Schritts, ohne den Ausgleich (ADR 0049).

// Ein ausgelassener Eintrag, personenfrei: Folgenummer, Ereignisart und die Ursache als Feldpfad und
// Zod-Code — nie ein Wert.
export interface SkippedHistoryEntry {
  readonly seq: number;
  readonly type: OrderHistoryEventType;
  readonly issues: readonly FieldIssue[];
}

// Ein Eintrag, der bleibt, aber ein Feld verloren hat: ein Kanal ausserhalb der bekannten Werte (das
// Feld fehlt dann), ein ungueltiges Merkmal zum Gesamtpreis von Hand (es gilt dann als `false`) oder eine
// nicht lesbare eingefrorene Weglassung (das Feld fehlt dann).
export type DegradedHistoryField =
  'channel' | 'manual_total' | 'manual_total_cleared' | 'removed_ingredients';
export interface DegradedHistoryEntry {
  readonly seq: number;
  readonly type: OrderHistoryEventType;
  readonly field: DegradedHistoryField;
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

// Derselbe Verlauf fuer die Lese-Ansicht des Inhabers: je Schritt dazu die Rolle der handelnden Person, ihr Name nur
// bei Storno, Aenderung, Ende ohne Uebergabe und Anlage mit Gesamtpreis von Hand, live aus `users` (ADR 0052). Nur
// fuer den Inhaber; das Gate macht die Route.
export type OrderHistoryWithActorsResult =
  | {
      readonly ok: true;
      readonly history: readonly OwnerOrderHistoryEntry[];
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
  // Nur die Payload-Felder zum Gesamtpreis von Hand, als JSON-Objekt (ein fehlendes Feld fehlt auch
  // hier, ein JSON-`null` bleibt `null`); `null`, wenn keines vorkommt. Geprueft ueber die
  // Ereignis-Schemas; nur das Merkmal verlaesst den Kern, nie ein Betrag.
  manual_fields: unknown;
  // Eine Payload, die kein JSON-Objekt ist, traegt keine Felder: der Eintrag bekommt kein Merkmal und
  // scheitert wie bei fehlenden Pflichtfeldern an der Pruefung (ausgelassen und gemeldet).
  payload_is_object: boolean;
  // Nur mit Personen gelesen (Lese-Ansicht des Inhabers), sonst nicht in der Abfrage.
  user_name?: string | null;
  user_role?: string | null;
};

const DIGITS = /^[0-9]+$/;

type Flag = { readonly value: boolean; readonly valid: boolean };

// Merkmale zum Gesamtpreis von Hand (ADR 0048), gelesen ueber die Ereignis-Schemas. Aeltere Ereignisse
// ohne das Feld gelten als `false`. Ein ungueltiger Wert ergibt `false` und wird gemeldet, statt den
// Eintrag zu verlieren oder ein Merkmal zu raten.
function manualTotalOf(row: EventRow): Flag {
  const parsed = ManualTotalSchema.safeParse(row.manual_fields ?? {});
  return parsed.success
    ? { value: parsed.data.manual_total, valid: true }
    : { value: false, valid: false };
}

function manualTotalClearedOf(row: EventRow): Flag {
  const parsed = ManualTotalClearedSchema.safeParse(row.manual_fields ?? {});
  return parsed.success
    ? { value: parsed.data.manual_total_cleared, valid: true }
    : { value: false, valid: false };
}

type RemovalRow = { revision: Numeric; removals_snapshot: unknown };

// Je Fassung die Namen des Weggelassenen, in der Reihenfolge der Positionen und je Name einmal.
type RevisionRemovals = { readonly names: readonly string[]; readonly valid: boolean };

function removalsByRevision(rows: readonly RemovalRow[]): ReadonlyMap<number, RevisionRemovals> {
  const byRevision = new Map<number, RevisionRemovals>();
  for (const row of rows) {
    const revision = Number(row.revision);
    const seen = byRevision.get(revision) ?? { names: [], valid: true };
    const parsed = RemovalSnapshotSchema.array().safeParse(row.removals_snapshot);
    byRevision.set(
      revision,
      parsed.success
        ? {
            names: [...new Set([...seen.names, ...parsed.data.map((removal) => removal.name)])],
            valid: seen.valid,
          }
        : { names: seen.names, valid: false },
    );
  }
  return byRevision;
}

// Die Fassung, die ein Schritt angelegt hat. Andere Arten aendern keine Position.
function revisionOfEntry(row: EventRow, type: OrderHistoryEventType): number | null {
  if (type === 'order.created') return 1;
  if (type === 'order.amended' && row.to_revision !== null && DIGITS.test(row.to_revision)) {
    return Number(row.to_revision);
  }
  return null;
}

function isEndWithReason(type: OrderHistoryEventType): boolean {
  return type === 'order.cancelled' || type === 'order.ended_unpaid';
}

// Baut den Eintrag aus den Rohwerten; geprueft wird er danach als Ganzes gegen das Verlaufs-Schema. Ein
// Akteur ausserhalb von `ActorSchema` ergibt keine Art, und der Eintrag scheitert an der Pruefung,
// statt eine Art zu raten.
function toCandidate(
  row: EventRow,
  type: OrderHistoryEventType,
  removals: RevisionRemovals | undefined,
): Record<string, unknown> {
  const actor = ActorSchema.safeParse(row.actor);
  const entry: Record<string, unknown> = {
    type,
    occurred_at: toIso(row.occurred_at),
    actor_kind: actor.success ? actorKindOf(actor.data) : undefined,
    reason_code: isEndWithReason(type) ? row.reason_code : null,
  };
  if (type === 'order.amended') {
    if (row.to_revision !== null && DIGITS.test(row.to_revision)) {
      entry['revision'] = Number(row.to_revision);
    }
    if (row.payload_is_object) entry['manual_total_cleared'] = manualTotalClearedOf(row).value;
  }
  if (type === 'order.created') {
    if (ChannelSchema.safeParse(row.channel).success) entry['channel'] = row.channel;
    if (row.payload_is_object) entry['manual_total'] = manualTotalOf(row).value;
  }
  if (removals !== undefined && removals.valid && removals.names.length > 0) {
    entry['removed_ingredients'] = removals.names;
  }
  return entry;
}

export async function readOrderHistory(tx: Tx, orderId: string): Promise<OrderHistoryResult> {
  const result = await readSteps(tx, orderId, false);
  if (!result.ok) return result;
  return {
    ok: true,
    history: result.steps.map((step) => step.entry),
    skipped: result.skipped,
    degraded: result.degraded,
  };
}

export async function readOrderHistoryWithActors(
  tx: Tx,
  orderId: string,
): Promise<OrderHistoryWithActorsResult> {
  const result = await readSteps(tx, orderId, true);
  if (!result.ok) return result;
  return {
    ok: true,
    // Die Art des Akteurs ist mit dem Eintrag schon geprueft; ohne lesbaren Akteur gaebe es den Eintrag nicht.
    history: result.steps.map(({ entry, actor }) => ({
      step: entry,
      actor: actor ?? { kind: entry.actor_kind, name: null, role: null },
    })),
    skipped: result.skipped,
    degraded: result.degraded,
  };
}

interface Step {
  readonly entry: OrderHistoryEntry;
  readonly actor: OwnerOrderHistoryEntry['actor'] | undefined;
}

type StepsResult =
  | {
      readonly ok: true;
      readonly steps: readonly Step[];
      readonly skipped: readonly SkippedHistoryEntry[];
      readonly degraded: readonly DegradedHistoryEntry[];
    }
  | { readonly ok: false; readonly reason: 'not_found' };

// Ein Leseweg fuer beide: `withActors` liest zusaetzlich die Rolle der handelnden Person und ihren Namen, den aber nur
// bei den Schritten, die auch im Protokoll stehen (ADR 0052, Nachtrag 2026-11-10); ohne ihn kommt `users` gar nicht
// in die Abfrage.
async function readSteps(tx: Tx, orderId: string, withActors: boolean): Promise<StepsResult> {
  // Ungueltige, unbekannte und fremde IDs geben dasselbe `not_found` (kein Orakel; RLS macht fremd ==
  // unbekannt). Die Existenz entscheidet `orders`, damit eine Bestellung ohne Ereignisse einen leeren
  // Verlauf hat statt `not_found`.
  // Eine fehlerhafte ID erreicht die Abfrage nie: Postgres liest den Parameter als uuid und braeche
  // sonst Abfrage und Transaktion mit einem Fehler ab.
  if (!StoredIdSchema.safeParse(orderId).success) return { ok: false, reason: 'not_found' };
  const head = await tx.execute<{ id: string }>(
    sql`select o.id from orders o where o.id = ${orderId} and o.tenant_id = ${TENANT}`,
  );
  if (head.rows[0] === undefined) return { ok: false, reason: 'not_found' };

  const res = await tx.execute<EventRow>(sql`
    select e.seq, e.type, e.actor, e.occurred_at,
           e.payload ->> 'reason_code' as reason_code,
           e.payload ->> 'to_revision' as to_revision,
           e.payload ->> 'channel' as channel,
           jsonb_typeof(e.payload) = 'object' as payload_is_object,
           case when jsonb_typeof(e.payload) = 'object' then
             (select jsonb_object_agg(f.key, f.value)
                from jsonb_each(e.payload) f
               where f.key in ('manual_total', 'computed_total_cents', 'manual_total_cleared'))
           end as manual_fields
           ${
             withActors
               ? sql`, case when ${LOGGED_ORDER_EVENTS} then u.display_name end as user_name,
                    u.role as user_role`
               : sql``
           }
      from order_events e
      ${
        withActors
          ? sql`left join users u
                  on u.tenant_id = ${TENANT}
                 and u.id = ${USER_ID_OF_ACTOR}`
          : sql``
      }
     where e.order_id = ${orderId}
       and e.tenant_id = ${TENANT}
       and e.type in ${[...OrderHistoryEventTypeSchema.options]}
     order by e.seq
  `);

  // Nur Fassungen mit Weglassungen; ohne sie kostet der Verlauf keine weitere Zeile.
  const removalRows = await tx.execute<RemovalRow>(sql`
    select i.revision, i.removals_snapshot
      from order_items i
     where i.order_id = ${orderId}
       and i.tenant_id = ${TENANT}
       and i.removals_snapshot <> '[]'::jsonb
     order by i.revision, i.position_no
  `);
  const removals = removalsByRevision(removalRows.rows);

  const steps: Step[] = [];
  const skipped: SkippedHistoryEntry[] = [];
  const degraded: DegradedHistoryEntry[] = [];
  for (const row of res.rows) {
    // Die Abfrage filtert schon auf die Positivliste; eine andere Art hier waere ein Programmfehler.
    const type = OrderHistoryEventTypeSchema.safeParse(row.type);
    if (!type.success) throw new Error('readOrderHistory: Ereignisart ausserhalb der Positivliste');
    const seq = Number(row.seq);
    const revision = revisionOfEntry(row, type.data);
    const removed = revision === null ? undefined : removals.get(revision);
    const entry = OrderHistoryEntrySchema.safeParse(toCandidate(row, type.data, removed));
    if (!entry.success) {
      skipped.push({ seq, type: type.data, issues: fieldIssuesOf(entry.error) });
      continue;
    }
    // Den Namen gibt es nur, wenn der gepruefte Schritt selbst ein Protokoll-Ereignis ist: Die Abfrage sieht nur die
    // Payload, ein unlesbares Merkmal zum Gesamtpreis von Hand macht den Schritt aber zu einer gewoehnlichen Anlage.
    steps.push({
      entry: entry.data,
      actor: withActors
        ? namedActorOf(
            row.actor,
            isOwnerLogStep(entry.data) ? (row.user_name ?? null) : null,
            row.user_role ?? null,
          )
        : undefined,
    });
    // Ein vorhandener, aber unbekannter Kanal fehlt im Eintrag; das wird gemeldet, nicht verschwiegen.
    if (type.data === 'order.created' && row.channel !== null && !('channel' in entry.data)) {
      degraded.push({ seq, type: type.data, field: 'channel' });
    }
    // Ein ungueltiges Merkmal zum Gesamtpreis von Hand gilt als `false`; auch das wird gemeldet.
    if (type.data === 'order.created' && !manualTotalOf(row).valid) {
      degraded.push({ seq, type: type.data, field: 'manual_total' });
    }
    if (type.data === 'order.amended' && !manualTotalClearedOf(row).valid) {
      degraded.push({ seq, type: type.data, field: 'manual_total_cleared' });
    }
    if (removed !== undefined && !removed.valid) {
      degraded.push({ seq, type: type.data, field: 'removed_ingredients' });
    }
  }
  return { ok: true, steps, skipped, degraded };
}
