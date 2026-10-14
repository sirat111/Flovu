import { randomUUID } from 'node:crypto';
import { type OrderEventInput } from '@fluvo/schemas';
import { appendOrderEvent, withTenant } from '@fluvo/db';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Eine Definition, volle Validierung: die GESAMTE Eingabe von
// appendOrderEvent wird an der Grenze mit dem Zod-Schema OrderEventInputSchema (.strict) geprüft —
// leerer idempotency_key, unbekanntes Feld, ungültige order_id werden abgelehnt, BEVOR etwas
// geschrieben wird (typisierter Fehler / Ablehnung, keine Zeile im Log).

describe('appendOrderEvent input validation', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function countEvents(): Promise<number> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from order_events where tenant_id = $1`,
        [tenant.id],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('rejects an empty idempotency_key and writes no row', async () => {
    const before = await countEvents();
    await expect(
      withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: randomUUID(),
          idempotency_key: '',
        }),
      ),
    ).rejects.toThrow();
    expect(await countEvents()).toBe(before);
  });

  it('rejects an unknown field (.strict) and writes no row', async () => {
    const before = await countEvents();
    // Bewusst ein unbekanntes Feld anhängen, um die .strict-Prüfung zur Laufzeit zu treffen; TS
    // würde das Feld sonst verbieten (deshalb der begründete Cast über unknown).
    const badInput = {
      type: 'order.created',
      actor: 'system',
      order_id: randomUUID(),
      bogus: 'nope',
    } as unknown as OrderEventInput;
    await expect(withTenant(tenant.id, (tx) => appendOrderEvent(tx, badInput))).rejects.toThrow();
    expect(await countEvents()).toBe(before);
  });

  it('rejects an invalid order_id and writes no row', async () => {
    const before = await countEvents();
    await expect(
      withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: 'not-a-uuid',
        }),
      ),
    ).rejects.toThrow();
    expect(await countEvents()).toBe(before);
  });
});
