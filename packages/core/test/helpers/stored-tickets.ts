import { openCallbackTicket } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { runAsTenant, type DbClient } from '@fluvo/db/testing';
import type { OpenCallbackTicketInput, OpenCallbackTicketResult } from '@fluvo/schemas';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './clock.js';

// Gemeinsame Bausteine der Tests fuer den Rueckruf-Zettel (ADR 0074): anlegen unter `withTenant`, lesen als Laufzeitrolle.

export type OpenedTicket = Extract<OpenCallbackTicketResult, { ok: true }>;

export async function openTicket(
  tenantId: string,
  input: OpenCallbackTicketInput,
  now: Date = TUESDAY_NOON_BERLIN,
): Promise<OpenedTicket> {
  const result = await withTenant(tenantId, (tx) => openCallbackTicket(tx, input, fixedDeps(now)));
  if (!result.ok) throw new Error(`openCallbackTicket lehnte ab: ${result.error}`);
  return result;
}

export type StoredTicket = {
  readonly id: string;
  readonly conversation_ref: string;
  readonly reason: string;
  readonly callback_phone: string | null;
  readonly callback_phone_key: string | null;
  readonly draft: unknown;
  readonly incomplete: boolean;
  readonly order_id: string | null;
  readonly created_at: Date;
  readonly resolved_at: Date | null;
};

export async function storedTickets(
  reader: DbClient,
  tenantId: string,
): Promise<readonly StoredTicket[]> {
  return runAsTenant(reader, tenantId, async () => {
    const res = await reader.query<StoredTicket>(
      `select id, conversation_ref, reason, callback_phone, callback_phone_key, draft, incomplete, order_id,
              created_at, resolved_at
         from callback_tickets order by created_at, id`,
    );
    return res.rows;
  });
}

export async function storedTicket(
  reader: DbClient,
  tenantId: string,
  ticketId: string,
): Promise<StoredTicket | undefined> {
  return (await storedTickets(reader, tenantId)).find((ticket) => ticket.id === ticketId);
}
