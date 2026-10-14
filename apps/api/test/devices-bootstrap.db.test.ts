import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectOrFail, newMigratorClient } from '../../../packages/db/test/helpers/db-clients.js';
import { seedTenant, type SeededTenant } from '../../../packages/db/test/helpers/seed.js';

// AP-026, Plan B4 · `POST /devices` (urspruenglich Betreiber-Bootstrap, ADR 0025 Punkt 9) — seit AP-027
// B5 (ADR 0026 Teilentscheidung 6) UMFORMULIERT, nicht geloescht: Der Betreiber-Schluessel
// (`FLUVO_OPERATOR_KEY`) oeffnet `POST /devices` NICHT mehr; Geraete entstehen nur noch ueber die
// owner-Sitzung (`devices-owner.db.test.ts`) oder das Einloesen einer Einladung. Der Schluessel sichert
// allein noch die ERSTE Einladung (`POST /invitations`, `invitations-create.db.test.ts`).
//
// Diese Datei prueft deshalb, dass der Schluessel-Weg auf `/devices` GESCHLOSSEN ist: ohne Sitzung ist
// jede Spielart (kein Schluessel, falscher, korrekter, zu kurzer, unkonfigurierter Schluessel; auch mit
// Fremdfeld im Body) ein generisches 401 — ohne Hinweis und VOR jeder Body-Pruefung. Die Antwort
// traegt nie den Schluessel.
//
// Umformuliert mit B5 (Anforderung geaendert, ADR 0026 Teilentscheidung 6; Testregel: ein roter Test
// wird nur mit Begruendung angepasst):
//   • ehemals „registers a device with the correct key: 201 …" → jetzt „correct key alone → 401".
//     Die positive Aussage (201, Token nur als Hash) lebt weiter in `devices-owner.db.test.ts` und im
//     Kern-Test `register-device.db.test.ts`.
//   • ehemals „rejects a body with an unknown field as 400 (strict)" → jetzt 401: ohne Sitzung gibt es
//     keine Auskunft ueber die Body-Form. Die Q40-Aussage (Fremdfeld → 400) lebt weiter in
//     `devices-owner.db.test.ts` (owner-Sitzung + `tenant_id` im Body).
//   • Die reinen 401-Faelle bleiben inhaltlich gleich — ihre Praemisse ist jetzt „ohne owner-Sitzung".

// Mindestens 32 Zeichen (Review AP-026 R1, C4: Mindest-Entropie des Betreiber-Schluessels, Provisorium
// ADR 0025 P9) — der bisherige Wert hatte 31 Zeichen und wuerde seit C4 fail-closed abgelehnt.
const OPERATOR_KEY = 'operator-key-erfunden-ap026-xyz-mindestens-32-zeichen';
const SHORT_KEY = 'zu-kurz-erfunden-ap026';

describe('POST /devices — operator key no longer opens the route (B5)', () => {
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

  // Umformuliert mit AP-027 B5 (vorher: „correct key → 201, Token nur als Hash"). Anforderung geaendert
  // (ADR 0026 Teilentscheidung 6): der korrekte Betreiber-Schluessel ALLEIN oeffnet `/devices` nicht mehr —
  // generisches 401 wie bei jedem Aufruf ohne owner-Sitzung, ohne Hinweis auf Schluessel oder Konfig.
  it('rejects the CORRECT operator key alone as 401 — the key no longer registers devices (B5)', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/devices',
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

  // Umformuliert mit AP-027 B5 (vorher: „unknown field → 400 (strict)" auf dem Schluessel-Pfad). Ohne
  // Sitzung antwortet die Route 401 VOR der Body-Pruefung — wer nicht darf, erfaehrt nichts ueber die
  // Body-Form. Q40 (Fremdfeld → 400) wird hinter der owner-Sitzung in `devices-owner.db.test.ts` geprueft.
  it('rejects a body with an unknown field as 401 (no session → no body validation)', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { ...body(), role: 'owner' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
