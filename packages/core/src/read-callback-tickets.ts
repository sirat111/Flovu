import { sql, type Tx } from '@fluvo/db';
import {
  CallbackDraftSchema,
  CallbackReasonSchema,
  type CallbackTicketList,
  type CallbackTicketView,
} from '@fluvo/schemas';
import { toIso } from './order-list-rows.js';
import { CALLBACK_TICKET_DAYS_AFTER_RESOLVED } from './retention-trigger.js';
import { TENANT } from './sql-helpers.js';

// Leseweg der Rueckruf-Zettel (ADR 0074): was Annahme und Inhaber fuer den Rueckruf brauchen. Ein offener Zettel steht
// hier, bis er erledigt oder geloescht ist, nie stillschweigend weniger: Was der Deckel abschneidet, wird gezaehlt. Der
// Deckel behaelt die neuesten: Liegengebliebene duerfen einen frischen Rueckruf nicht verdraengen.

export interface CallbackTicketLimits {
  readonly open: number;
  readonly resolved: number;
}

const DEFAULT_LIMITS: CallbackTicketLimits = { open: 200, resolved: 20 };
const DAY_MS = 24 * 60 * 60 * 1000;

type Row = {
  readonly id: string;
  readonly created_at: Date | string;
  readonly resolved_at: Date | string | null;
  readonly reason: string;
  readonly callback_phone: string | null;
  readonly incomplete: boolean;
  readonly draft: unknown;
  readonly order_id: string | null;
  readonly order_number: string | null;
};

const COLUMNS = sql`t.id, t.created_at, t.resolved_at, t.reason, t.callback_phone, t.incomplete, t.draft, t.order_id,
       o.order_number`;
const TICKETS = sql`callback_tickets t left join orders o on o.tenant_id = t.tenant_id and o.id = t.order_id`;

// Ein unlesbarer Entwurf kostet nur sich selbst: Der Zettel mit Grund und Nummer bleibt sichtbar, als unvollstaendig.
function viewOf(row: Row): CallbackTicketView {
  const draft = CallbackDraftSchema.nullable().safeParse(row.draft);
  return {
    ticket_id: row.id,
    created_at: toIso(row.created_at),
    resolved_at: row.resolved_at === null ? null : toIso(row.resolved_at),
    reason: CallbackReasonSchema.parse(row.reason),
    callback_phone: row.callback_phone,
    incomplete: row.incomplete || !draft.success,
    order:
      row.order_id === null || row.order_number === null
        ? null
        : { order_id: row.order_id, order_number: row.order_number },
    draft: draft.success ? draft.data : null,
  };
}

export async function readCallbackTickets(
  tx: Tx,
  now: Date,
  limits: CallbackTicketLimits = DEFAULT_LIMITS,
): Promise<CallbackTicketList> {
  const open = await tx.execute<Row & { readonly total: string | number }>(sql`
    select ${COLUMNS}, count(*) over () as total
      from ${TICKETS}
     where t.tenant_id = ${TENANT} and t.resolved_at is null
     order by t.created_at desc, t.id desc
     limit ${limits.open}
  `);
  const since = new Date(now.getTime() - CALLBACK_TICKET_DAYS_AFTER_RESOLVED * DAY_MS);
  const resolved = await tx.execute<Row>(sql`
    select ${COLUMNS}
      from ${TICKETS}
     where t.tenant_id = ${TENANT} and t.resolved_at >= ${since}
     order by t.resolved_at desc, t.id
     limit ${limits.resolved}
  `);
  // Zwei Anweisungen: Dazwischen kann jemand einen Zettel erledigen. Er steht dann einmal da, bis zur naechsten Abfrage
  // als offen.
  const openIds = new Set(open.rows.map((row) => row.id));
  return {
    open: open.rows.map(viewOf).reverse(),
    open_more: Number(open.rows[0]?.total ?? 0) - open.rows.length,
    resolved: resolved.rows.filter((row) => !openIds.has(row.id)).map(viewOf),
    checked_at: now.toISOString(),
  };
}
