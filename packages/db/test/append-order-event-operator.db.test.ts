import { randomUUID } from 'node:crypto';
import { appendOrderEvent, withTenant } from '@fluvo/db';
import { OrderEventTypeSchema, OwnerLogEventTypeSchema } from '@fluvo/schemas';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Der Betreiber handelt nie am Protokoll des Inhabers vorbei (ADR 0075 Punkt 4, Nachtrag 2026-12-25): Eine
// Ereignisart, die der Inhaber dort nicht sieht, lässt sich mit dem Akteur `operator:<uuid>` nicht schreiben.

const OPERATOR = `operator:${randomUUID()}`;
const HIDDEN = OrderEventTypeSchema.options.filter(
  (type) => !OwnerLogEventTypeSchema.safeParse(type).success,
);

describe('appendOrderEvent with the operator as actor', () => {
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

  async function typesBy(actor: string): Promise<readonly string[]> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ type: string }>(
        `select type from order_events where tenant_id = $1 and actor = $2`,
        [tenant.id, actor],
      );
      return res.rows.map((row) => row.type);
    });
  }

  it.each(HIDDEN)(
    'rejects %s, which the owner log does not show, and writes no row',
    async (type) => {
      await expect(
        withTenant(tenant.id, (tx) => appendOrderEvent(tx, { type, actor: OPERATOR })),
      ).rejects.toThrow('Inhaber-Protokoll');
      expect(await typesBy(OPERATOR)).not.toContain(type);
    },
  );

  it('writes a kind the owner log shows', async () => {
    const result = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'operator.entered', actor: OPERATOR }),
    );
    expect(result.status).toBe('recorded');
    expect(await typesBy(OPERATOR)).toEqual(['operator.entered']);
  });

  it('lets a person write the same kinds as before', async () => {
    const person = `user:${randomUUID()}`;
    const result = await withTenant(tenant.id, (tx) =>
      appendOrderEvent(tx, { type: 'staff.signed_in', actor: person }),
    );
    expect(result.status).toBe('recorded');
  });
});
