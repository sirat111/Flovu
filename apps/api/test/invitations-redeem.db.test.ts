import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { connectOrFail, newMigratorClient } from '../../../packages/db/test/helpers/db-clients.js';
import { seedTenant, type SeededTenant } from '../../../packages/db/test/helpers/seed.js';
import {
  freshToken,
  seedInvitation,
  seedUser,
  sha256Hex,
} from '../../../packages/db/test/helpers/seed-auth.js';

// AP-027, Plan B4 · `POST /invitations/redeem` → redeemInvitation. OEFFENTLICH (kein `requireSession`,
// kein Cookie): der Token steht im BODY, nicht in der URL (ADR 0026 Teilentscheidung 4/7). Body
// `{ token, pin, device_label? }` strict → 200 `{ device_id, user_id, device_token }`. KEINE Sitzung,
// KEIN Cookie wird gesetzt — der Inhaber meldet sich danach EINMAL regulaer per Person + Code an
// (`POST /auth/login`, AP-026).
//
// GENERISCHE ABLEHNUNG, EIN STATUS: unbekannt / bereits verbraucht / abgelaufen sind nach aussen EIN
// Fall (keine Existenz-Auskunft, keine Enumeration — ADR 0026 Teilentscheidung 7). Gewaehlter Status:
// 409. BEGRUENDUNG: Der Kern liefert `{ ok:false, reason:'invitation_invalid' }` (redeem-invitation.ts);
// `invitation_invalid` ist in `http-result.ts` KEIN 401-Code (dort nur invalid_credentials/
// device_unknown/session_unknown) und faellt deshalb in den Default-Zweig → 409 mit dem typisierten
// Ergebnis (nur der Code, keine IDs). Die Tests pruefen daher 409 + GLEICHHEIT der drei Ablehnungs-
// Antworten statt eines festen Feldnamens, und dass Token/PIN nie in Antwort/Fehler stehen.
//
// ROT AUS DEM RICHTIGEN GRUND: `/invitations/redeem` ist in Phase 2 NICHT registriert → 404. Zusaetzlich
// ist `redeemInvitation` ein Stub und die Tabelle `invitations` fehlt (Migration 0009 erst Phase 3) —
// dann scheitert bereits `seedInvitation` mit 42P01 (Tabelle fehlt), ebenfalls der richtige Grund.

const FIXED_NOW = new Date('2026-10-13T10:00:00.000Z');
const WEEK_MS = 7 * 24 * 3600 * 1000;
const FUTURE = new Date(FIXED_NOW.getTime() + WEEK_MS);
const PAST = new Date(FIXED_NOW.getTime() - 1000);
const PIN = '4242';

let randomCounter = 1;
function fixedDeps(): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number): Buffer => {
      const buf = Buffer.alloc(size, 0x5b);
      if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
      randomCounter += 1;
      return buf;
    },
  };
}

interface Setup {
  readonly tenant: SeededTenant;
  readonly userId: string;
  readonly token: string;
}

describe('POST /invitations/redeem — public, token in the body, no session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  // Eine offene owner_setup-Einladung fuer einen aktiven Inhaber ohne PIN.
  async function setup(expiresAt: Date = FUTURE): Promise<Setup> {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      email: 'inhaber@example.invalid',
    });
    const token = freshToken();
    await seedInvitation(migrator, tenant.id, {
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(token),
      expiresAt,
    });
    return { tenant, userId, token };
  }

  it('redeems a valid invitation: 200 with device_id, user_id, device_token and NO session cookie', async () => {
    const s = await setup();
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: s.token, pin: PIN, device_label: 'Inhaber-Handy (erfunden)' },
      });
      expect(res.statusCode).toBe(200);
      const json = res.json() as { device_id: string; user_id: string; device_token: string };
      expect(json.user_id).toBe(s.userId);
      expect(typeof json.device_id).toBe('string');
      expect(typeof json.device_token).toBe('string');
      // Einlösen meldet NICHT an: kein Sitzungs-Cookie.
      const setCookie = res.headers['set-cookie'];
      const cookieStr = Array.isArray(setCookie) ? setCookie.join('\n') : (setCookie ?? '');
      expect(cookieStr).not.toContain('fluvo_session=');
      // Weder der Einladungs-Token noch der PIN tauchen in der Antwort auf.
      expect(res.body).not.toContain(s.token);
      expect(res.body).not.toContain(PIN);
    } finally {
      await app.close();
    }
  });

  it('Q40: a body with an unknown field is rejected with 400 (strict)', async () => {
    const s = await setup();
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: s.token, pin: PIN, tenant_id: s.tenant.id },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  // ADR 0025 Punkt 3 (Review-Runde 2): beim SETZEN muss der Code 4–6 Ziffern haben — zu kurz oder nicht
  // numerisch → 400, nichts verbraucht. (Beim Anmelden gilt die Regel bewusst NICHT — kein Oracle.)
  it('PIN rule when setting: "12" and "abcd" are 400 and the invitation stays redeemable', async () => {
    const s = await setup();
    const app = buildApp({ deps: fixedDeps() });
    try {
      for (const badPin of ['12', 'abcd']) {
        const res = await app.inject({
          method: 'POST',
          url: '/invitations/redeem',
          payload: { token: s.token, pin: badPin },
        });
        expect(res.statusCode).toBe(400);
        expect(res.body).not.toContain(badPin);
        expect(res.body).not.toContain(s.token);
      }
      const good = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: s.token, pin: PIN },
      });
      expect(good.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('is a one-time link: unknown, used and expired tokens are rejected with the SAME generic 409', async () => {
    const valid = await setup();
    const expired = await setup(PAST);
    const app = buildApp({ deps: fixedDeps() });
    try {
      // Erst einlösen (Einmal-Link): danach ist der Token verbraucht.
      const first = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: valid.token, pin: PIN },
      });
      expect(first.statusCode).toBe(200);

      // Zweites Einlösen desselben Tokens → generisch abgelehnt.
      const used = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: valid.token, pin: PIN },
      });
      // Unbekannter Token → generisch abgelehnt.
      const unknown = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: freshToken(), pin: PIN },
      });
      // Abgelaufene Einladung (injizierte Uhr) → generisch abgelehnt.
      const expiredRes = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: expired.token, pin: PIN },
      });

      expect(used.statusCode).toBe(409);
      expect(unknown.statusCode).toBe(409);
      expect(expiredRes.statusCode).toBe(409);
      // Alle drei Antworten sind ununterscheidbar (keine Existenz-Auskunft, keine Enumeration).
      expect(used.body).toBe(unknown.body);
      expect(used.body).toBe(expiredRes.body);
      expect(used.body).toContain('invitation_invalid');
      // Weder der verbrauchte Token noch der PIN stehen in der Ablehnung.
      expect(used.body).not.toContain(valid.token);
      expect(used.body).not.toContain(PIN);
    } finally {
      await app.close();
    }
  });

  it('end-to-end over the routes: after redeem, /auth/login with the device_token and the code returns 200', async () => {
    const s = await setup();
    const app = buildApp({ deps: fixedDeps() });
    try {
      const redeemed = await app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token: s.token, pin: PIN },
      });
      expect(redeemed.statusCode).toBe(200);
      const json = redeemed.json() as { user_id: string; device_token: string };

      const login = await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: json.device_token, user_id: json.user_id, pin: PIN },
      });
      expect(login.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
