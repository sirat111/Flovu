// Kurzes Sperr-Limit NUR fuer diesen Test, BEVOR das erste withTenant den (lazy) Pool erzeugt — so
// bekommt die Laufzeit-Verbindung ein lock_timeout von 400 ms statt des Standards (5 s).
process.env['FLUVO_LOCK_TIMEOUT_MS'] = '400';

import { withTenant } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Zeitlimits auf der Laufzeit-Verbindung (AP-018, Phase 4 Runde 3): `fluvo_app` wartet nicht endlos
// auf eine Zeilensperre. Haelt eine Transaktion die Artikelzeile (FOR UPDATE), bekommt eine zweite
// nach dem `lock_timeout` einen Fehler (SQLSTATE 55P03) — nicht verschluckt, sondern laut. Der pg-
// Fehler steckt bei drizzle in `cause`.

const PG_LOCK_NOT_AVAILABLE = '55P03';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';

function codeOf(error: unknown): string | undefined {
  const e = error as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}

describe('runtime connection has a lock_timeout (fluvo_app does not hang on a row lock)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let itemId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId);
    await seedVariant(migrator, tenant.id, itemId);
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('a command waiting on a locked row fails with 55P03 instead of hanging', async () => {
    // Zweite Verbindung haelt die Artikelzeile gesperrt (Transaktion offen, kein commit).
    const holder = await connectOrFail(newMigratorClient());
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenant.id]);
      await holder.query(`select 1 from menu_items where id = $1 for update`, [itemId]);

      // Der Kern-Befehl (fluvo_app) will dieselbe Zeile sperren → wartet 400 ms → 55P03.
      let code: string | undefined;
      try {
        await withTenant(tenant.id, (tx) =>
          tx.execute(sql`select 1 from menu_items where id = ${itemId} for update`),
        );
      } catch (error) {
        code = codeOf(error);
      }
      expect(code).toBe(PG_LOCK_NOT_AVAILABLE);
    } finally {
      await holder.query('rollback').catch(() => {});
      await holder.end().catch(() => {});
    }
  });
});
