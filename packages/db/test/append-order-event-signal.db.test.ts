import { randomUUID } from 'node:crypto';
import { appendOrderEvent, withTenant } from '@fluvo/db';
import type { OrderEventInput } from '@fluvo/schemas';
import type { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';
import { recordTenantSignals, type SignalRecorder } from './helpers/tenant-signals.js';

// Jedes neue Ereignis an einer Bestellung meldet dem Restaurant „es hat sich etwas geaendert“ (ADR 0076 Punkt 3); eine
// Wiederholung und ein Ereignis ohne Bestellung melden nichts. Gezaehlt an der echten lauschenden Verbindung.

describe('appendOrderEvent and the live signal', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let recorder: SignalRecorder;
  let orderId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(async () => {
    tenant = await seedTenant(migrator);
    other = await seedTenant(migrator);
    orderId = randomUUID();
    await seedOrder(migrator, tenant.id, orderId);
    recorder = await recordTenantSignals([tenant.id, other.id]);
    return () => recorder.stop();
  });

  const append = (extra: Partial<OrderEventInput> = {}) =>
    withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'order.created', actor: 'system', order_id: orderId, ...extra }),
    );

  it('a new event on an order signals its tenant once and nobody else', async () => {
    expect(await append()).toMatchObject({ status: 'recorded' });
    expect(await recorder.counts()).toEqual([1, 0]);
  });

  it('a repeated key and a key taken by another event signal nothing', async () => {
    const key = { idempotency_key: `signal-${randomUUID()}` };
    await append(key);
    expect(await recorder.counts()).toEqual([1, 0]);
    expect(await append(key)).toMatchObject({ status: 'already_recorded' });
    expect(await append({ ...key, type: 'order.cancelled' })).toEqual({
      status: 'idempotency_key_reused',
    });
    expect(await recorder.counts()).toEqual([1, 0]);
  });

  it('an event without an order signals nothing', async () => {
    const result = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
    );
    expect(result).toMatchObject({ status: 'recorded' });
    expect(await recorder.counts()).toEqual([0, 0]);
  });

  it('several events of one transaction are one signal, a rollback is none', async () => {
    await withTenant(tenant.id, async (tx) => {
      const input = { type: 'order.created', actor: 'system', order_id: orderId } as const;
      await appendOrderEvent(tx, input);
      await appendOrderEvent(tx, input);
    });
    expect(await recorder.counts()).toEqual([1, 0]);

    await expect(
      withTenant(tenant.id, async (tx) => {
        await appendOrderEvent(tx, { type: 'order.created', actor: 'system', order_id: orderId });
        throw new Error('zurueck');
      }),
    ).rejects.toThrow('zurueck');
    expect(await recorder.counts()).toEqual([1, 0]);
  });
});
