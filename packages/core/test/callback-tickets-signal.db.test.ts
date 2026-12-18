import { randomUUID } from 'node:crypto';
import {
  attachOrderToCallbackTicket,
  eraseCustomerData,
  replayErasures,
  resolveCallbackTicket,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  recordTenantSignals,
  type DbClient,
  type SignalRecorder,
} from '@fluvo/db/testing';
import type { EraseCustomerDataInput } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  createDelivery,
  ERASURE_OWNER,
  ERASURE_STAFF,
  erasureDeps,
  type ErasureShop,
  seedErasureShop,
} from './helpers/erasure-shop.js';
import { openTicket } from './helpers/stored-tickets.js';

// Jede Aenderung an einem Rueckruf-Zettel meldet dem Restaurant „es hat sich etwas geaendert“ (ADR 0076 Punkt 3); wer
// nichts aendert, meldet nichts. Gezaehlt an der echten lauschenden Verbindung, mit einem zweiten Restaurant daneben.
// Erfundene Daten.

const PHONE = '+49 30 23125 786';
const HOUR_MS = 60 * 60 * 1000;

describe('callback tickets and the live signal', () => {
  let migrator: DbClient;
  let shop: ErasureShop;
  let recorder: SignalRecorder;
  let conversation: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(async () => {
    shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettel Signal (erfunden)');
    const other = await seedErasureShop(migrator, 'Test-Grill Zettel Signal (erfunden)');
    conversation = randomUUID();
    recorder = await recordTenantSignals([shop.tenantId, other.tenantId]);
    return () => recorder.stop();
  });

  const open = (phone?: string) =>
    openTicket(shop.tenantId, {
      conversation_ref: conversation,
      reason: 'other',
      ...(phone === undefined ? {} : { callback_phone: phone }),
    });

  const resolve = (ticketId: string) =>
    withTenant(shop.tenantId, (tx) =>
      resolveCallbackTicket(tx, { ticket_id: ticketId, actor: ERASURE_STAFF }, erasureDeps),
    );

  const attach = (orderId: string) =>
    withTenant(shop.tenantId, (tx) =>
      attachOrderToCallbackTicket(tx, { conversation_ref: conversation, order_id: orderId }),
    );

  const erase = (input: EraseCustomerDataInput) =>
    withTenant(shop.tenantId, (tx) => eraseCustomerData(tx, input, erasureDeps));

  it('opening signals; repeating signals only when the missing number is added', async () => {
    expect(await open()).toMatchObject({ created: true });
    expect(await recorder.counts()).toEqual([1, 0]);
    expect(await open()).toMatchObject({ created: false, number_added: false });
    expect(await recorder.counts()).toEqual([1, 0]);
    expect(await open(PHONE)).toMatchObject({ created: false, number_added: true });
    expect(await recorder.counts()).toEqual([2, 0]);
    expect(await open(PHONE)).toMatchObject({ created: false, number_added: false });
    expect(await recorder.counts()).toEqual([2, 0]);
  });

  it('resolving signals once; a second time and an unknown ticket signal nothing', async () => {
    const { ticket_id } = await open();
    expect(await resolve(ticket_id)).toEqual({ ok: true, changed: true });
    expect(await recorder.counts()).toEqual([2, 0]);
    expect(await resolve(ticket_id)).toEqual({ ok: true, changed: false });
    expect(await resolve(randomUUID())).toEqual({ ok: false, error: 'not_found' });
    expect(await recorder.counts()).toEqual([2, 0]);
  });

  it('attaching the order signals once', async () => {
    const orderId = await createDelivery(shop, { phone: '+49 30 23125 787' });
    await open();
    const [before = 0] = await recorder.counts();
    expect(await attach(orderId)).toBe(true);
    expect(await recorder.counts()).toEqual([before + 1, 0]);
    expect(await attach(orderId)).toBe(false);
    expect(await recorder.counts()).toEqual([before + 1, 0]);
  });

  it('erasing a ticket signals, by number, by age and when replayed; finding none does not', async () => {
    const byPhone = { scope: 'all_by_phone', phone: PHONE, actor: ERASURE_OWNER } as const;
    await open(PHONE);
    expect(await erase(byPhone)).toMatchObject({ ok: true, callback_tickets: 1 });
    expect(await recorder.counts()).toEqual([2, 0]);
    expect(await erase(byPhone)).toEqual({ ok: false, error: 'not_found' });
    expect(await recorder.counts()).toEqual([2, 0]);

    const later = new Date(TUESDAY_NOON_BERLIN.getTime() + HOUR_MS);
    const { ticket_id: expired } = await open();
    const byAge = {
      scope: 'expired_ticket',
      ticket_id: expired,
      resolved_before: later,
      opened_before: later,
      actor: 'system',
    } as const;
    expect(await erase(byAge)).toMatchObject({ ok: true, callback_tickets: 1 });
    expect(await recorder.counts()).toEqual([4, 0]);

    const { ticket_id: replayed } = await open();
    const replay = () =>
      withTenant(shop.tenantId, (tx) =>
        replayErasures(
          tx,
          {
            targets: [{ target_kind: 'callback_ticket', target_id: replayed }],
            actor: 'system',
          },
          erasureDeps,
        ),
      );
    expect(await replay()).toMatchObject({ ok: true, callback_tickets: 1 });
    expect(await recorder.counts()).toEqual([6, 0]);
    expect(await replay()).toMatchObject({ ok: true });
    expect(await recorder.counts()).toEqual([6, 0]);
  });
});
