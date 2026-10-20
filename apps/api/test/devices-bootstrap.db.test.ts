import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// `POST /devices` mit dem Betreiber-Schluessel (ADR 0026 Teilentscheidung 6, loest ADR 0025 Punkt 9
// ab): Der Schluessel (`FLUVO_OPERATOR_KEY`) oeffnet `POST /devices` NICHT; Geraete entstehen nur ueber
// die owner-Sitzung (`devices-owner.db.test.ts`) oder das Einloesen einer Einladung. Der Schluessel
// sichert allein die ERSTE Einladung (`POST /invitations`, `invitations-create.db.test.ts`).
//
// Diese Datei prueft deshalb, dass der Schluessel-Weg auf `/devices` GESCHLOSSEN ist: ob ohne
// Schluessel, mit korrektem Schluessel oder mit Fremdfeld im Body — jede Spielart ist ein generisches
// 401, ohne Hinweis und VOR jeder Body-Pruefung. Die Antwort traegt nie den Schluessel. Die reine
// Schluessel-Matrix (fehlt/leer/zu kurz/falsch/richtig/mehrfach) prueft der Unit-Test
// `operator-key.test.ts`. Die positive Aussage (201, Token nur als Hash) und Q40 (Fremdfeld → 400)
// prueft `devices-owner.db.test.ts` hinter der owner-Sitzung, dazu der Kern-Test
// `register-device.db.test.ts`.

const OPERATOR_KEY = 'operator-key-erfunden-ap026-xyz-mindestens-32-zeichen';

describe('POST /devices — operator key does not open the route', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;

  // Env wird gesichert und im afterAll zurückgesetzt, damit kein Wert prozessweit liegen bleibt.
  let savedOperatorKey: string | undefined;

  beforeAll(async () => {
    savedOperatorKey = process.env.FLUVO_OPERATOR_KEY;
    process.env.FLUVO_OPERATOR_KEY = OPERATOR_KEY;
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Bootstrap (erfunden)' });
  });

  afterAll(async () => {
    if (savedOperatorKey === undefined) delete process.env.FLUVO_OPERATOR_KEY;
    else process.env.FLUVO_OPERATOR_KEY = savedOperatorKey;
    await closeQuietly(migrator);
  });

  function body(): Record<string, unknown> {
    return { tenant_id: tenant.id, kind: 'annahme_tablet', label: 'Tresen-Tablet (erfunden)' };
  }

  it('rejects a request without the operator key as 401 without a hint', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/api/devices', payload: body() });
      expect(res.statusCode).toBe(401);
      // Keine Existenz-/Konfig-Auskunft im Body (personenfrei, kein Schluessel-Hinweis).
      expect(res.body).not.toContain(OPERATOR_KEY);
    } finally {
      await app.close();
    }
  });

  // ADR 0026 Teilentscheidung 6: der korrekte Betreiber-Schluessel ALLEIN oeffnet `/devices` nicht —
  // generisches 401 wie bei jedem Aufruf ohne owner-Sitzung, ohne Hinweis auf Schluessel oder Konfig.
  it('rejects the CORRECT operator key alone as 401 — the key does not register devices', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: body(),
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain(OPERATOR_KEY);
      expect(res.body).not.toContain('device_id');
    } finally {
      await app.close();
    }
  });

  // Ohne Sitzung antwortet die Route 401 VOR der Body-Pruefung — wer nicht darf, erfaehrt nichts ueber
  // die Body-Form. Q40 (Fremdfeld → 400) prueft `devices-owner.db.test.ts` hinter der owner-Sitzung.
  it('rejects a body with an unknown field as 401 (no session → no body validation)', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { ...body(), role: 'owner' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
