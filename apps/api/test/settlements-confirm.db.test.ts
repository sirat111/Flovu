import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildSettlement } from './helpers/state-fixture.js';

// `POST /settlements/:id/confirm` → confirmSettlement. settlement_id im PFAD;
// `confirmed_by`, `role`, `actor` aus der SITZUNG; Body `{ discrepancy_reason? }` strict. Pflichttests:
// (1) Q40 → 400, (2) Zwei-Tenant → 404, (3) Rollen-Gate: `annahme` → 403, `owner` erlaubt.
//
// WICHTIG: confirmSettlement prueft `role !== 'owner'` → forbidden VOR dem DB-Zugriff. Der Zwei-Tenant-
// Test braucht deshalb eine OWNER-Sitzung A (sonst 403 statt 404) und eine echte Abschluss-Ressource von B.

// Route stillgelegt nach ADR 0033 (2026-10-18, AP-040): fluvo kassiert im Piloten nicht. Der Kern-Befehl
// confirmSettlement bleibt durch packages/core/test/confirm-settlement.db.test.ts gedeckt. Reaktivierung =
// Route in apps/api/src/app.ts wieder registrieren und das `.skip` hier entfernen.
describe.skip('POST /settlements/:id/confirm — confirmSettlement behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('Q40: a body carrying role/actor/confirmed_by is rejected with 400 (strict)', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/settlements/${randomUUID()}/confirm`,
        headers: { cookie: owner.cookie },
        payload: { role: 'owner', actor: owner.actor, confirmed_by: owner.userId },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: owner session A confirming B's settlement returns 404", async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const workerB = await seedSignedInSession(migrator, { role: 'annahme' });
    const settlementA = await buildSettlement(
      migrator,
      ownerA.tenantId,
      ownerA.userId,
      ownerA.actor,
    );
    const settlementB = await buildSettlement(
      migrator,
      workerB.tenantId,
      workerB.userId,
      workerB.actor,
    );
    const app = buildApp();
    try {
      // Positivkontrolle: A bestaetigt den EIGENEN Abschluss.
      const own = await app.inject({
        method: 'POST',
        url: `/api/settlements/${settlementA.settlementId}/confirm`,
        headers: { cookie: ownerA.cookie },
        payload: {},
      });
      expect(own.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/api/settlements/${settlementB.settlementId}/confirm`,
        headers: { cookie: ownerA.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('role gate: confirming is 403 for annahme, allowed for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const settlement = await buildSettlement(
      migrator,
      annahme.tenantId,
      annahme.userId,
      annahme.actor,
    );
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: `/api/settlements/${settlement.settlementId}/confirm`,
        headers: { cookie: annahme.cookie },
        payload: {},
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: `/api/settlements/${settlement.settlementId}/confirm`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
