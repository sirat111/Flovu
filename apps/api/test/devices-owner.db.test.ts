import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMigrator, closeQuietly, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// `POST /devices` nur hinter der owner-SITZUNG (ADR 0026 Teilentscheidung 6, loest ADR 0025 P9 ab;
// der geschlossene Schluessel-Weg ist in devices-bootstrap.db.test.ts geprueft):
//  - owner-Sitzung → 201 `{ device_id, token }` (Tenant aus der Sitzung; Body `{ kind, label? }` strict,
//    OHNE `tenant_id`).
//  - Betreiber-Schluessel ALLEIN (ohne Sitzung) → 401: der Schluessel oeffnet `/devices` nicht mehr.
//  - ohne Sitzung (und ohne Schluessel) → 401.
//  - `annahme`-Sitzung → 403 (nur `owner` verwaltet Geraete).
//  - Q40: ein Fremdfeld (z. B. `tenant_id`) → 400 (strict).

const OPERATOR_KEY = 'operator-key-erfunden-ap027-b5-mindestens-32-zeichen';

describe('POST /devices — owner session only', () => {
  let migrator: DbClient;
  let savedOperatorKey: string | undefined;

  beforeAll(async () => {
    savedOperatorKey = process.env.FLUVO_OPERATOR_KEY;
    process.env.FLUVO_OPERATOR_KEY = OPERATOR_KEY;
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    if (savedOperatorKey === undefined) delete process.env.FLUVO_OPERATOR_KEY;
    else process.env.FLUVO_OPERATOR_KEY = savedOperatorKey;
    await closeQuietly(migrator);
  });

  it('registers a device with an owner session: 201 with device_id and a one-time token', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { cookie: owner.cookie },
        payload: {
          idempotency_key: randomUUID(),
          kind: 'annahme_tablet',
          label: 'Tresen-Tablet (erfunden)',
        },
      });
      expect(res.statusCode).toBe(201);
      const json = res.json() as { device_id: string; token: string };
      expect(typeof json.device_id).toBe('string');
      expect(typeof json.token).toBe('string');
      expect(json.token.length).toBeGreaterThan(20);
    } finally {
      await app.close();
    }
  });

  it('rejects the operator key alone (no session) as 401 — the key no longer opens /devices', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: {
          idempotency_key: randomUUID(),
          kind: 'annahme_tablet',
          label: 'Tresen-Tablet (erfunden)',
        },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rejects a request without any session as 401', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        payload: { idempotency_key: randomUUID(), kind: 'annahme_tablet' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('role gate: registering a device is 403 for annahme, allowed (201) for owner', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme' });
    const owner = await seedSignedInSession(migrator, { role: 'owner', tenant: annahme.tenant });
    const app = buildApp();
    try {
      const asAnnahme = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { cookie: annahme.cookie },
        payload: { idempotency_key: randomUUID(), kind: 'annahme_tablet' },
      });
      expect(asAnnahme.statusCode).toBe(403);

      const asOwner = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { cookie: owner.cookie },
        payload: { idempotency_key: randomUUID(), kind: 'annahme_tablet' },
      });
      expect(asOwner.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('Q40: a body carrying tenant_id is rejected with 400 (strict) — tenant comes from the session', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner' });
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { cookie: owner.cookie },
        payload: {
          idempotency_key: randomUUID(),
          kind: 'annahme_tablet',
          tenant_id: owner.tenantId,
        },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
