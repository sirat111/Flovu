import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import type { MailProvider } from '@fluvo/schemas';
import { seedTenant, type SeededTenant } from '../../../packages/db/test/helpers/seed.js';
import { seedUser } from '../../../packages/db/test/helpers/seed-auth.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// AP-027, Plan B4 · `POST /invitations` → createInvitation. GENAU EIN Weg (ADR 0026 Teilentscheidung
// 2/5/6 und Nachtrag N1): der Betreiber-Schluessel im Header `X-Operator-Key` (>= 32 Zeichen, zeitkonstant
// — Muster devices-bootstrap.db.test.ts). `tenant_id` im Body ist PFLICHT (es gibt noch keine Sitzung).
// Body `{ tenant_id, purpose, user_id?, display_name?, email? }` strict. Erfolg → 201
// `{ invitation_id, user_id, token, delivery }` — der Klartext-Token NUR hier. Ohne gueltigen Schluessel →
// 401, AUCH mit gueltiger owner-Sitzung.
//
// UMFORMULIERT nach Review-Runde 2 (ADR 0026 N1 / security-reviewer R2: owner-Zweig entfernt). Vorher
// hatte die Route einen zweiten Weg ueber die owner-Sitzung (Cookie). Unter N1 (genau ein Inhaber je
// Restaurant) haette er nur noch den Inhaber-SELBSTreset bewirkt — und der ist laut N1 ausschliesslich dem
// Betreiber vorbehalten (`owner_reset`): eine gekaperte Inhaber-Sitzung haette sich sonst per Einladung
// einen neuen Code und ein neues Geraet geben koennen (dauerhafte Uebernahme). Deshalb jetzt:
//  - owner-Sitzung ohne Schluessel → 401 (vorher 201); `annahme`-Sitzung → 401 (vorher 403: es gibt kein
//    Rollen-Gate mehr, weil die Sitzung gar nicht gelesen wird);
//  - leerer Header `X-Operator-Key: ""` → 401 (vorher: „gilt als nicht gesendet → Sitzungsweg", SFH-K6);
//  - der Akteur im Ereignis `invitation.created` ist IMMER `system` (vorher: Akteur der Sitzung);
//  - der Zwei-Tenant-Test laeuft ueber den Betreiber-Pfad (tenant_id B, user_id aus A → 404);
//  - behalten: „Header gesendet (falsch) → kein Rueckfall auf eine gueltige Sitzung".
//
// Die Pflichttests (Q40, Zwei-Tenant mit Positivkontrolle) plus: der Token taucht nur bei 201 auf.
//
// Ergaenzt im Review AP-027:
//  - Sirat 2026-10-13 „genau ein Inhaber je Restaurant": zweite `owner_setup`-Einladung ohne `user_id` →
//    409 `owner_exists`; `owner_setup`/`owner_reset` mit `user_id` nur fuer den aktiven Inhaber (sonst 404);
//    unbekannte `tenant_id` → 404.
//  - SFH-S1: Versand vom 201 entkoppelt — Antwort traegt `delivery: 'manual' | 'sent' | 'failed'`.
//  - security-reviewer R2: ein HAENGENDER Adapter laeuft in eine Frist (`mailTimeoutMs`) → `failed`.
//  - Security S3/S4: Haertung des Schluessels gespiegelt (falsch, zu kurz, unkonfiguriert, mehrfach →
//    401; Header gesendet → kein Rueckfall auf eine gueltige Sitzung).
//
// ROT AUS DEM RICHTIGEN GRUND: `/invitations` ist in Phase 2 NICHT registriert (nur Kommentar-
// Einhaengepunkt in app.ts) → 404 statt des erwarteten Codes. Zusaetzlich sind `createInvitation` ein
// Stub und die Tabelle `invitations` fehlt (Migration 0009 erst Phase 3).

// Erfundener Betreiber-Schluessel, >= 32 Zeichen (fail-closed-Mindestlaenge, Review AP-026 R1 C4).
const OPERATOR_KEY = 'operator-key-erfunden-ap027-xyz-mindestens-32-zeichen';

// Feste Uhr; die owner-Sitzung wird mit derselben `now` geseedet, damit sie unter der injizierten Uhr
// gueltig ist (24-h-Deckel). `randomBytes` je Aufruf verschieden (eindeutige Token).
const FIXED_NOW = new Date('2026-10-13T10:00:00.000Z');
let randomCounter = 1;
function fixedDeps(): ApiDeps {
  return {
    now: () => FIXED_NOW,
    newId: () => randomUUID(),
    randomBytes: (size: number): Buffer => {
      const buf = Buffer.alloc(size, 0x7a);
      if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
      randomCounter += 1;
      return buf;
    },
  };
}

describe('POST /invitations — operator key only', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let savedOperatorKey: string | undefined;

  beforeAll(async () => {
    savedOperatorKey = process.env.FLUVO_OPERATOR_KEY;
    process.env.FLUVO_OPERATOR_KEY = OPERATOR_KEY;
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (savedOperatorKey === undefined) delete process.env.FLUVO_OPERATOR_KEY;
    else process.env.FLUVO_OPERATOR_KEY = savedOperatorKey;
    if (migrator) await migrator.end().catch(() => {});
  });

  // --- Betreiber-Schluessel ----------------------------------------------------------------------------

  it('Q40: a body with an unknown field is rejected with 400 (strict)', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: {
          tenant_id: tenant.id,
          purpose: 'owner_setup',
          display_name: 'Inhaber (erfunden)',
          email: 'inhaber@example.invalid',
          // Fremdfeld: der Audit-Akteur wird serverseitig gesetzt, nie aus dem Body uebernommen.
          created_by: 'operator',
        },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('a body without tenant_id is 400: there is no session to take the tenant from', async () => {
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('with the operator key and a tenant_id: 201 with invitation_id, user_id and a one-time token', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: {
          tenant_id: tenant.id,
          purpose: 'owner_setup',
          display_name: 'Inhaber (erfunden)',
          email: 'inhaber@example.invalid',
        },
      });
      expect(res.statusCode).toBe(201);
      const json = res.json() as {
        invitation_id: string;
        user_id: string;
        token: string;
        delivery: string;
      };
      expect(typeof json.invitation_id).toBe('string');
      expect(typeof json.user_id).toBe('string');
      expect(typeof json.token).toBe('string');
      expect(json.token.length).toBeGreaterThan(20);
      // Pilot: Null-Adapter → der Betreiber gibt den Link selbst weiter.
      expect(json.delivery).toBe('manual');
    } finally {
      await app.close();
    }
  });

  it('owner_reset for the active owner via the operator key: 201 (the only way to reset the owner code)', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const ownerId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenant.id, purpose: 'owner_reset', user_id: ownerId },
      });
      expect(res.statusCode).toBe(201);
      expect((res.json() as { user_id: string }).user_id).toBe(ownerId);
    } finally {
      await app.close();
    }
  });

  // --- Sirat 2026-10-13: genau ein Inhaber je Restaurant ----------------------------------------------

  it('a second owner_setup without user_id for the same tenant is 409 owner_exists (no second owner)', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const app = buildApp({ deps: fixedDeps() });
    try {
      const first = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: {
          tenant_id: tenant.id,
          purpose: 'owner_setup',
          display_name: 'Inhaber (erfunden)',
        },
      });
      expect(first.statusCode).toBe(201);

      const second = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: {
          tenant_id: tenant.id,
          purpose: 'owner_setup',
          display_name: 'Zweiter (erfunden)',
        },
      });
      expect(second.statusCode).toBe(409);
      expect(second.body).toContain('owner_exists');
      expect(second.body).not.toContain('token');

      const owners = await runAsTenant(migrator, tenant.id, async () => {
        const r = await migrator.query<{ n: string }>(
          `select count(*)::text as n from users where role = 'owner' and active`,
        );
        return Number(r.rows[0]?.n ?? '0');
      });
      expect(owners).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('operator path: user_id of an annahme person (not the owner) is 404', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const staffId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenant.id, purpose: 'owner_reset', user_id: staffId },
      });
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain(staffId);
    } finally {
      await app.close();
    }
  });

  it('operator path: an unknown tenant_id is a clean 404, not a 500', async () => {
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: randomUUID(), purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  // Zwei-Tenant ueber den Betreiber-Pfad (Review TIG-S1, hier an der Route): tenant_id B mit der Person
  // von A → 404 ohne Hinweis auf A; Positivkontrolle: dieselbe Person unter ihrem eigenen Tenant → 201.
  it("two-tenant (operator path): tenant_id B with A's owner is 404 (own tenant: 201)", async () => {
    const tenantA: SeededTenant = await seedTenant(migrator);
    const tenantB: SeededTenant = await seedTenant(migrator);
    const ownerA = await seedUser(migrator, tenantA.id, { role: 'owner', pinHash: null });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const own = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenantA.id, purpose: 'owner_reset', user_id: ownerA },
      });
      expect(own.statusCode).toBe(201);

      const foreign = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenantB.id, purpose: 'owner_reset', user_id: ownerA },
      });
      expect(foreign.statusCode).toBe(404);
      expect(foreign.body).not.toContain(ownerA);

      const rowsInB = await runAsTenant(migrator, tenantB.id, async () => {
        const r = await migrator.query<{ n: string }>(
          `select count(*)::text as n from invitations`,
        );
        return Number(r.rows[0]?.n ?? '0');
      });
      expect(rowsInB).toBe(0);
    } finally {
      await app.close();
    }
  });

  // --- SFH-S1: Versand entkoppelt vom 201 --------------------------------------------------------------

  it('a throwing MailProvider does not lose the invitation: 201 with the token and delivery:"failed"', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const throwing: MailProvider = {
      async sendInvitation() {
        throw new Error('Mail-Dienst nicht erreichbar (injizierter Testfehler)');
      },
    };
    const app = buildApp({ deps: { ...fixedDeps(), mail: throwing } });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(201);
      const json = res.json() as { token: string; delivery: string; invitation_id: string };
      expect(typeof json.token).toBe('string');
      expect(json.delivery).toBe('failed');
      // Die Einladung existiert — der Fehler beim Versand hat nichts zurueckgerollt.
      const stored = await runAsTenant(migrator, tenant.id, async () => {
        const r = await migrator.query<{ n: string }>(
          `select count(*)::text as n from invitations where id = $1`,
          [json.invitation_id],
        );
        return Number(r.rows[0]?.n ?? '0');
      });
      expect(stored).toBe(1);
      // Die Fehlermeldung des Adapters taucht nicht in der Antwort auf.
      expect(res.body).not.toContain('injizierter');
    } finally {
      await app.close();
    }
  });

  // security-reviewer R2: ein Adapter, der NIE antwortet, darf die Antwort nicht unbegrenzt aufhalten. Die
  // Frist ist ueber `deps.mailTimeoutMs` steuerbar (Standard 10 s), damit der Test nicht wartet.
  it('a MailProvider that never resolves hits the deadline: 201 with the token and delivery:"failed"', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const hanging: MailProvider = {
      sendInvitation() {
        return new Promise(() => {
          // loest absichtlich nie auf
        });
      },
    };
    const app = buildApp({ deps: { ...fixedDeps(), mail: hanging, mailTimeoutMs: 50 } });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(201);
      const json = res.json() as { token: string; delivery: string };
      expect(typeof json.token).toBe('string');
      expect(json.delivery).toBe('failed');
    } finally {
      await app.close();
    }
  });

  it('a MailProvider that reports "sent" is reflected as delivery:"sent"', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const sending: MailProvider = {
      async sendInvitation() {
        return 'sent';
      },
    };
    const app = buildApp({ deps: { ...fixedDeps(), mail: sending } });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(201);
      expect((res.json() as { delivery: string }).delivery).toBe('sent');
    } finally {
      await app.close();
    }
  });

  // --- Security S3/S4: Haertung des Betreiber-Schluessels (Spiegel von devices-bootstrap) ---------------

  it('rejects a wrong operator key as 401 without a hint', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': 'falsch' },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain(OPERATOR_KEY);
      expect(res.body).not.toContain('token');
    } finally {
      await app.close();
    }
  });

  it('rejects every keyed request as 401 when FLUVO_OPERATOR_KEY is unset (fail-closed)', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const saved = process.env.FLUVO_OPERATOR_KEY;
    delete process.env.FLUVO_OPERATOR_KEY;
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      process.env.FLUVO_OPERATOR_KEY = saved;
      await app.close();
    }
  });

  it('rejects a matching but too short operator key (< 32 chars) as 401', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const saved = process.env.FLUVO_OPERATOR_KEY;
    const shortKey = 'zu-kurz-erfunden-ap027';
    process.env.FLUVO_OPERATOR_KEY = shortKey;
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': shortKey },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      process.env.FLUVO_OPERATOR_KEY = saved;
      await app.close();
    }
  });

  it('rejects the header sent more than once (array value) as 401', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': [OPERATOR_KEY, OPERATOR_KEY] },
        payload: { tenant_id: tenant.id, purpose: 'owner_setup' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('a presented (wrong) key never falls back to a valid owner session: 401', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': 'falsch', cookie: owner.cookie },
        payload: { tenant_id: owner.tenantId, purpose: 'owner_reset', user_id: owner.userId },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  // Umformuliert (ADR 0026 N1 / security-reviewer R2: owner-Zweig entfernt). Vorher SFH-K6: „leerer Header
  // gilt als nicht gesendet → Sitzungsweg". Ohne Sitzungsweg ist ein leerer Header einfach kein gueltiger
  // Schluessel → 401, mit und ohne Cookie.
  it('an EMPTY X-Operator-Key header is 401 — with or without a valid owner session', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const withSession = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': '', cookie: owner.cookie },
        payload: { tenant_id: owner.tenantId, purpose: 'owner_reset', user_id: owner.userId },
      });
      expect(withSession.statusCode).toBe(401);

      const withoutSession = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': '' },
        payload: { tenant_id: owner.tenantId, purpose: 'owner_reset', user_id: owner.userId },
      });
      expect(withoutSession.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('rejects a request without the operator key and without a session as 401', async () => {
    const tenant: SeededTenant = await seedTenant(migrator);
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        payload: { tenant_id: tenant.id, purpose: 'owner_setup', display_name: 'X (erfunden)' },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  // --- ADR 0026 N1 / security-reviewer R2: keine Sitzung oeffnet /invitations -------------------------

  // Umformuliert: vorher „Rollen-Gate: annahme → 403, owner → 201" (Sitzungsweg). Der Sitzungsweg ist
  // entfernt, weil er unter N1 nur den Inhaber-Selbstreset bewirkt haette, der dem Betreiber vorbehalten
  // ist (gekaperte Sitzung → dauerhafte Uebernahme). Jetzt: beide Rollen ohne Schluessel → 401.
  it('a valid owner session WITHOUT the operator key is 401 (no owner self-reset via session)', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { cookie: owner.cookie },
        payload: { tenant_id: owner.tenantId, purpose: 'owner_reset', user_id: owner.userId },
      });
      expect(res.statusCode).toBe(401);
      expect(res.body).not.toContain('token');

      // Nichts ausgestellt: keine Einladung, kein Ereignis.
      const written = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ n: string }>(
          `select count(*)::text as n from invitations`,
        );
        return Number(r.rows[0]?.n ?? '0');
      });
      expect(written).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('an annahme session without the operator key is 401 as well (no role gate, the session is not read)', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { cookie: annahme.cookie },
        payload: { tenant_id: annahme.tenantId, purpose: 'owner_reset', user_id: annahme.userId },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  // Umformuliert (vorher FA-19-T2: „Akteur aus der Sitzung"): ohne Sitzungsweg ist der Akteur des
  // Betreiber-Pfads immer `system` — auch wenn ein Cookie mitgeschickt wird.
  it('the invitation.created event carries actor "system" on the operator path, even with a cookie present', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const app = buildApp({ deps: fixedDeps() });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': OPERATOR_KEY, cookie: owner.cookie },
        payload: { tenant_id: owner.tenantId, purpose: 'owner_reset', user_id: owner.userId },
      });
      expect(res.statusCode).toBe(201);

      const actors = await runAsTenant(migrator, owner.tenantId, async () => {
        const r = await migrator.query<{ actor: string }>(
          `select actor from order_events where type = 'invitation.created'`,
        );
        return r.rows.map((row) => row.actor);
      });
      expect(actors.length).toBeGreaterThan(0);
      for (const actor of actors) expect(actor).toBe('system');
    } finally {
      await app.close();
    }
  });
});
