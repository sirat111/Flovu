import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { buildReceivedOrder, buildTerminalOrder } from './helpers/state-fixture.js';

// `POST /orders/:id/cancel` → cancelOrder. order_id im PFAD; Body
// `{ reason, note?, idempotency_key? }` strict. Pflichttests: (1) Q40 → 400, (2) Zwei-Tenant → 404,
// (3) Rollen-Gate: Storno aus einem Endzustand als `annahme` → 403 (`forbidden`), als `owner` erlaubt.
// Dazu FA-19-T2: das Storno-Ereignis traegt den Sitzungs-Akteur.

async function latestEventActor(
  migrator: DbClient,
  tenantId: string,
  orderId: string,
): Promise<string | undefined> {
  return runAsTenant(migrator, tenantId, async () => {
    const r = await migrator.query<{ actor: string }>(
      `select actor from order_events where order_id = $1 order by seq desc limit 1`,
      [orderId],
    );
    return r.rows[0]?.actor;
  });
}

describe('POST /orders/:id/cancel — cancelOrder behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('Q40: a body carrying role/actor is rejected with 400 (strict)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/cancel`,
        headers: { cookie: session.cookie },
        payload: { reason: 'kunde_abgesagt', role: 'owner', actor: `user:${randomUUID()}` },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: session A cancelling B's order returns 404", async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderA = await buildReceivedOrder(migrator, sessionA.tenantId);
    const orderB = await buildReceivedOrder(migrator, sessionB.tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle: A kann die EIGENE Bestellung stornieren.
      const own = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderA}/cancel`,
        headers: { cookie: sessionA.cookie },
        payload: { reason: 'kunde_abgesagt' },
      });
      expect(own.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderB}/cancel`,
        headers: { cookie: sessionA.cookie },
        payload: { reason: 'kunde_abgesagt' },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('role gate: cancelling from a terminal state is 403 for annahme, allowed for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const orderId = await buildTerminalOrder(migrator, annahme.tenantId);
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/cancel`,
        headers: { cookie: annahme.cookie },
        payload: { reason: 'reklamation' },
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/cancel`,
        headers: { cookie: owner.cookie },
        payload: { reason: 'reklamation' },
      });
      expect(asOwner.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('FA-19-T2: the cancel event carries the session actor', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/cancel`,
        headers: { cookie: session.cookie },
        payload: { reason: 'kunde_abgesagt' },
      });
      expect(res.statusCode).toBe(200);
      expect(await latestEventActor(migrator, session.tenantId, orderId)).toBe(session.actor);
    } finally {
      await app.close();
    }
  });

  it('a key already used for a note answers 409 idempotency_key_reused and cancels nothing', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const key = `cancel-route-reused-${randomUUID()}`;
    const app = buildApp();
    try {
      const noted = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/note`,
        headers: { cookie: session.cookie },
        payload: { idempotency_key: key, note: 'Schluessel vergeben (erfunden)' },
      });
      expect(noted.statusCode).toBe(200);
      const before = await eventCount(migrator, session.tenantId, orderId);

      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/cancel`,
        headers: { cookie: session.cookie },
        payload: { reason: 'kunde_abgesagt', idempotency_key: key },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect(await eventCount(migrator, session.tenantId, orderId)).toBe(before);
    } finally {
      await app.close();
    }
  });

  // Ein Nullbyte kann die Datenbank nicht speichern; es muss am Eingang scheitern, nicht als 500.
  it('a null byte in the note answers 400 and cancels nothing', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const orderId = await buildReceivedOrder(migrator, session.tenantId);
    const app = buildApp();
    try {
      const before = await eventCount(migrator, session.tenantId, orderId);
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/cancel`,
        headers: { cookie: session.cookie },
        payload: { reason: 'sonstiges', note: 'Kunde\u0000weg' },
      });
      expect(res.statusCode).toBe(400);
      expect(await eventCount(migrator, session.tenantId, orderId)).toBe(before);
    } finally {
      await app.close();
    }
  });

  // Anders als Quittieren, Notiz und Aendern prueft hier erst der Kern die Pfad-ID: ungueltig ist 400.
  it('a malformed id in the path answers 400 invalid_input', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/not-a-uuid/cancel',
        headers: { cookie: session.cookie },
        payload: { reason: 'kunde_abgesagt' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid_input' });
    } finally {
      await app.close();
    }
  });
});

async function eventCount(migrator: DbClient, tenantId: string, orderId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const r = await migrator.query<{ n: number }>(
      `select count(*)::int as n from order_events where order_id = $1`,
      [orderId],
    );
    return r.rows[0]?.n ?? 0;
  });
}
