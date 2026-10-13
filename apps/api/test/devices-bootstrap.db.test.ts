import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedTenant, type SeededTenant } from '../../../packages/db/test/helpers/seed.js';
import { sha256Hex } from '../../../packages/db/test/helpers/seed-auth.js';

// AP-026, Plan B4 · `POST /devices` (Betreiber-Bootstrap, ADR 0025 Punkt 9). Der Betreiber-Schluessel
// kommt NUR aus der Umgebungsvariable `FLUVO_OPERATOR_KEY` und wird zeitkonstant verglichen; ohne/falsch
// → 401 OHNE Hinweis; richtig → 201 mit `{ device_id, token }`, der Klartext-Token NUR einmal. Body
// `{ tenant_id, kind, label? }` strict. Der Token wird nur als SHA-256-Hash gespeichert, nie geloggt.
//
// ROT AUS DEM RICHTIGEN GRUND: Die Route `/devices` ist in Phase 2 noch nicht registriert → 404 statt des
// erwarteten Codes; `registerDevice` ist ein Stub und die `devices`-Tabelle fehlt (Migration erst Phase 3).

// Mindestens 32 Zeichen (Review AP-026 R1, C4: Mindest-Entropie des Betreiber-Schluessels, Provisorium
// ADR 0025 P9) — der bisherige Wert hatte 31 Zeichen und wuerde seit C4 fail-closed abgelehnt.
const OPERATOR_KEY = 'operator-key-erfunden-ap026-xyz-mindestens-32-zeichen';
const SHORT_KEY = 'zu-kurz-erfunden-ap026';

describe('POST /devices — operator bootstrap', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;

  // Env wird gesichert und im afterAll zurückgesetzt, damit kein Wert prozessweit liegen bleibt
  // (Review AP-026 R2, silent-failure-hunter K1).
  let savedOperatorKey: string | undefined;

  beforeAll(async () => {
    savedOperatorKey = process.env.FLUVO_OPERATOR_KEY;
    process.env.FLUVO_OPERATOR_KEY = OPERATOR_KEY;
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator, { name: 'Pizzeria Bootstrap (erfunden)' });
  });

  afterAll(async () => {
    if (savedOperatorKey === undefined) delete process.env.FLUVO_OPERATOR_KEY;
    else process.env.FLUVO_OPERATOR_KEY = savedOperatorKey;
    if (migrator) await migrator.end().catch(() => {});
  });

  function body(): Record<string, unknown> {
    return { tenant_id: tenant.id, kind: 'annahme_tablet', label: 'Tresen-Tablet (erfunden)' };
  }

  it('rejects a request without the operator key as 401 without a hint', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/devices', payload: body() });
      expect(res.statusCode).toBe(401);
      // Keine Existenz-/Konfig-Auskunft im Body (personenfrei, kein Schluessel-Hinweis).
      expect(res.body).not.toContain(OPERATOR_KEY);
    } finally {
      await app.close();
    }
  });

  it('rejects a wrong operator key as 401', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': 'falsch' },
        payload: body(),
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  // Review AP-026 R1 (T3): fail-closed — ohne gesetzte Variable ist der Pfad geschlossen; ein zu kurzer
  // Schluessel (< 32 Zeichen) gilt auch dann als „kein Schluessel", wenn der Header ihn exakt trifft.
  it('rejects every request as 401 when FLUVO_OPERATOR_KEY is unset', async () => {
    const saved = process.env.FLUVO_OPERATOR_KEY;
    delete process.env.FLUVO_OPERATOR_KEY;
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: body(),
      });
      expect(res.statusCode).toBe(401);
    } finally {
      process.env.FLUVO_OPERATOR_KEY = saved;
      await app.close();
    }
  });

  it('rejects a matching but too short operator key (< 32 chars) as 401', async () => {
    const saved = process.env.FLUVO_OPERATOR_KEY;
    process.env.FLUVO_OPERATOR_KEY = SHORT_KEY;
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': SHORT_KEY },
        payload: body(),
      });
      expect(res.statusCode).toBe(401);
    } finally {
      process.env.FLUVO_OPERATOR_KEY = saved;
      await app.close();
    }
  });

  it('registers a device with the correct key: 201 with device_id and a one-time token stored only as hash', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: body(),
      });
      expect(res.statusCode).toBe(201);
      const json = res.json() as { device_id: string; token: string };
      expect(typeof json.device_id).toBe('string');
      expect(typeof json.token).toBe('string');
      expect(json.token.length).toBeGreaterThan(20);

      // Der Klartext-Token ist NUR als SHA-256-Hash abgelegt — nie im Klartext in der Zeile.
      const row = await runAsTenant(migrator, tenant.id, async () => {
        const r = await migrator.query<{ token_hash: string }>(
          `select token_hash from devices where id = $1`,
          [json.device_id],
        );
        return r.rows[0];
      });
      expect(row).toBeDefined();
      expect(row?.token_hash).toBe(sha256Hex(json.token));
      expect(row?.token_hash).not.toBe(json.token);
    } finally {
      await app.close();
    }
  });

  it('rejects a body with an unknown field as 400 (strict)', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { ...body(), role: 'owner' },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});
