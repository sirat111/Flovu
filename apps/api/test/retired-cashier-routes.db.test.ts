import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildOpenShift, buildReceivedOrder, buildSettlement } from './helpers/state-fixture.js';

// Nach ADR 0033 (2026-10-18, AP-040) kassiert fluvo im Piloten nicht: die vier Kassier-/Schicht-/
// Mitarbeiter-Abschluss-Routen werden stillgelegt (Registrierung entfernt), die Kern-Befehle und Tabellen
// bleiben. Dieser Test belegt das Stilllegen ueber HTTP.
//
// Warum ECHTE Ressourcen und kein zufaelliger Pfad-Parameter: der eigene not_found-Pfad der Handler sendet
// ebenfalls 404 mit Body `{error:'not_found'}` (apps/api/src/http-result.ts). Mit einer fehlenden Ressource
// saehe eine REGISTRIERTE Route also genauso aus wie eine stillgelegte — das Stilllegen waere nicht belegt.
// Darum erzeugt jeder Fall eine ECHTE Ressource und gueltige Body-/Rollenlage, sodass eine noch
// registrierte Route mit 200/201 antworten wuerde (so war der Test vor der Stilllegung rot). Erst nach dem
// Entfernen der Registrierung liefert der Fastify-notFoundHandler (apps/api/src/app.ts) 404 `{error:'not_found'}`.
//
// Erfundene, erkennbar unechte Testdaten; Uhr wie in den bestehenden Routen-Tests (Sitzung mit echter Uhr).

describe('stillgelegte Kassier-/Schicht-/Abschluss-Routen liefern 404 not_found (ADR 0033, AP-040)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('POST /orders/:id/collect is retired -> 404 not_found', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftId = await buildOpenShift(session.tenantId, session.userId, session.actor);
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/collect`,
        headers: { cookie: session.cookie },
        payload: { shift_id: shiftId, cash_cents: 500, voucher_cents: 0 },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });

  it('POST /shifts is retired -> 404 not_found', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/shifts',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });

  it('POST /shifts/:id/settle is retired -> 404 not_found', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const shiftId = await buildOpenShift(session.tenantId, session.userId, session.actor);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/shifts/${shiftId}/settle`,
        headers: { cookie: session.cookie },
        payload: { reported_cash_cents: 0 },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });

  it('POST /settlements/:id/confirm is retired -> 404 not_found', async () => {
    // Inhaber-Sitzung + echter Abschluss, damit die Route heute nicht am Rollen-Gate (403) oder
    // am fehlenden Abschluss (404) haengt, sondern mit 200 antwortet.
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const settlement = await buildSettlement(migrator, owner.tenantId, owner.userId, owner.actor);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/settlements/${settlement.settlementId}/confirm`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });
});
