import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  freshToken,
  runAsTenant,
  seedDevice,
  sha256Hex,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// Schutz der Inhaber-Verwaltung (ADR 0025, ADR 0026):
//  - `POST /users` und `POST /devices` verlangen einen Idempotenz-Schluessel. Gleicher Schluessel, gleicher Inhalt:
//    dieselbe Person; beim Geraet kein zweites Geraet und nie ein zweites Mal der Code (`code_already_issued`).
//    Anderer Inhalt unter demselben Schluessel: 409 `idempotency_key_reused`.
//  - `POST /devices/:id/revoke` auf das Geraet der eigenen Sitzung: 409 `own_device`, nichts gesperrt.
//  - Die Wege laufen hinter der Drossel der Inhaber-Pflege, je Geraet und Tenant.
// Erfundene Testdaten.

describe('staff admin guards', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function count(tenantId: string, table: 'users' | 'devices'): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from ${table}`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('POST /users without an idempotency key is 400 and creates nothing', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/users',
        headers: { cookie: owner.cookie },
        payload: { displayName: 'Neue Person (erfunden)' },
      });
      expect(res.statusCode).toBe(400);
      expect(await count(owner.tenantId, 'users')).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('POST /users twice with the same key and name answers the same person', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    const payload = { displayName: 'Neue Person (erfunden)', idempotency_key: randomUUID() };
    try {
      const send = () =>
        app.inject({
          method: 'POST',
          url: '/api/users',
          headers: { cookie: owner.cookie },
          payload,
        });
      const first = await send();
      const again = await send();
      expect(first.statusCode).toBe(201);
      expect(again.statusCode).toBe(201);
      expect(again.json()).toEqual(first.json());
      expect(await count(owner.tenantId, 'users')).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('POST /users with the same key and another name is 409 idempotency_key_reused', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    const key = randomUUID();
    try {
      const send = (displayName: string) =>
        app.inject({
          method: 'POST',
          url: '/api/users',
          headers: { cookie: owner.cookie },
          payload: { displayName, idempotency_key: key },
        });
      expect((await send('Erste Person (erfunden)')).statusCode).toBe(201);
      const other = await send('Zweite Person (erfunden)');
      expect(other.statusCode).toBe(409);
      expect(other.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect(await count(owner.tenantId, 'users')).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('POST /devices without an idempotency key is 400 and registers nothing', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { cookie: owner.cookie },
        payload: { kind: 'annahme_tablet' },
      });
      expect(res.statusCode).toBe(400);
      expect(await count(owner.tenantId, 'devices')).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('POST /devices again with the same key registers nothing new and never repeats the code', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    const payload = {
      kind: 'annahme_tablet',
      label: 'Tablet Tresen (erfunden)',
      idempotency_key: randomUUID(),
    };
    try {
      const send = () =>
        app.inject({
          method: 'POST',
          url: '/api/devices',
          headers: { cookie: owner.cookie },
          payload,
        });
      const first = await send();
      expect(first.statusCode).toBe(201);
      const token = (first.json() as { token: string }).token;
      const again = await send();
      expect(again.statusCode).toBe(409);
      expect(again.json()).toEqual({ ok: false, error: 'code_already_issued' });
      expect(again.body).not.toContain(token);
      expect(await count(owner.tenantId, 'devices')).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('POST /devices with the same key and another kind is 409 idempotency_key_reused', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    const key = randomUUID();
    try {
      const send = (kind: string) =>
        app.inject({
          method: 'POST',
          url: '/api/devices',
          headers: { cookie: owner.cookie },
          payload: { kind, idempotency_key: key },
        });
      expect((await send('annahme_tablet')).statusCode).toBe(201);
      const other = await send('owner_phone');
      expect(other.statusCode).toBe(409);
      expect(other.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
      expect(await count(owner.tenantId, 'devices')).toBe(2);
    } finally {
      await app.close();
    }
  });

  it('refuses to revoke the device of the own session (409 own_device); another device works', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const other = await seedDevice(migrator, owner.tenantId, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    const app = buildApp();
    try {
      const own = await app.inject({
        method: 'POST',
        url: `/api/devices/${owner.deviceId}/revoke`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(own.statusCode).toBe(409);
      expect(own.json()).toEqual({ ok: false, error: 'own_device' });

      // Die Sitzung lebt noch: ein anderes Geraet laesst sich sperren.
      const res = await app.inject({
        method: 'POST',
        url: `/api/devices/${other}/revoke`,
        headers: { cookie: owner.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('brakes a device that keeps calling, with Retry-After, without touching another tenant', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    const braked = buildApp({
      ownerMenuThrottle: {
        limit: 2,
        tenantLimit: 100,
        windowMs: 60_000,
        maxKeys: 100,
        globalLimit: 100,
      },
    });
    try {
      const send = (cookie: string) =>
        braked.inject({ method: 'GET', url: '/api/users', headers: { cookie } });
      expect((await send(ownerA.cookie)).statusCode).toBe(200);
      expect((await send(ownerA.cookie)).statusCode).toBe(200);
      const limited = await send(ownerA.cookie);
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBeDefined();
      expect((await send(ownerB.cookie)).statusCode).toBe(200);
    } finally {
      await braked.close();
    }
  });
});
