import { randomUUID } from 'node:crypto';
import { connectOrFail } from '../../../../packages/db/test/helpers/db-clients.js';
import { seedTenant, type SeededTenant } from '../../../../packages/db/test/helpers/seed.js';

// Migrator-Client-Typ aus dem Verbindungs-Helfer ableiten, statt `pg` direkt zu importieren (apps/api
// darf den Treiber nicht sehen — Regel 10 / depcruise `no-direct-pg`; Muster aus den Kern-DB-Tests).
type Migrator = Awaited<ReturnType<typeof connectOrFail>>;
import {
  freshToken,
  seedDevice,
  seedSession,
  seedUser,
  sha256Hex,
} from '../../../../packages/db/test/helpers/seed-auth.js';

// Test-Stuetze fuer die AP-026-Routen-Tests (B4/B5): legt eine ANGEMELDETE Sitzung direkt in der DB an
// (ueber die bestehenden Seed-Helfer aus packages/db) und liefert das Klartext-Sitzungs-Token als Cookie.
// So haengen die Routen-Tests NICHT am Anmelde-Pfad (`/auth/login`) — sie pruefen das Verhalten HINTER
// der Sitzung. Erfundene, erkennbar unechte Testdaten; keine Personendaten.
//
// ROT AUS DEM RICHTIGEN GRUND: In Phase 2 fehlen die Auth-Tabellen (`users`/`devices`/`auth_sessions`)
// → `seedUser`/`seedDevice`/`seedSession` scheitern mit 42P01, bevor eine Route erreicht wird. Sobald die
// AP-026-Migration steht (Phase 3), bauen diese Helfer eine echte Sitzung.

// Cookie-Name der Sitzung (ADR 0025 Punkt 1). Doppelt mit apps/api/src/plugins/auth.ts gehalten, damit
// die Tests nicht am noch werfenden Produktions-Stub haengen.
export const SESSION_COOKIE = 'fluvo_session';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SessionFixture {
  readonly tenant: SeededTenant;
  readonly tenantId: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly sessionToken: string;
  // Fertiger Cookie-Header-Wert fuer app.inject({ headers: { cookie } }).
  readonly cookie: string;
  // Audit-Akteur, den die Route serverseitig setzen MUSS (FA-19-T2): `user:<session user id>`.
  readonly actor: string;
}

// Legt (optional in einem vorhandenen Tenant) Geraet + Nutzer + aktive Sitzung an und gibt den Cookie
// zurueck. `expired`/`ended` erzeugen eine serverseitig UNGUELTIGE Sitzung (fuer die Auth-Hook-Tests).
export async function seedSignedInSession(
  migrator: Migrator,
  opts: {
    readonly role: 'owner' | 'annahme';
    readonly tenant?: SeededTenant;
    readonly now?: Date;
    readonly expired?: boolean;
    readonly ended?: boolean;
    // Sitzungszeile intakt, aber Geraet widerrufen bzw. Person deaktiviert → serverseitig ungueltig
    // (Review AP-026 R1, T4).
    readonly deviceRevoked?: boolean;
    readonly userInactive?: boolean;
  },
): Promise<SessionFixture> {
  const tenant = opts.tenant ?? (await seedTenant(migrator));
  // Ohne `opts.now` gilt die echte Uhr — wie in `buildApp()` ohne `deps`. Ein fester Zeitpunkt liesse
  // die Sitzung 24 h nach diesem Datum ablaufen und die Tests ab dann rot werden.
  const now = opts.now ?? new Date();

  const deviceToken = freshToken();
  const deviceId = await seedDevice(migrator, tenant.id, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(deviceToken),
    revokedAt: opts.deviceRevoked ? now : null,
  });
  // PIN hier bewusst null: diese Sitzung wird NICHT ueber PIN erzeugt, sondern direkt geseedet.
  const userId = await seedUser(migrator, tenant.id, {
    role: opts.role,
    pinHash: null,
    active: !opts.userInactive,
  });

  const sessionToken = freshToken();
  const createdAt = opts.expired ? new Date(now.getTime() - 2 * DAY_MS) : now;
  const expiresAt = opts.expired
    ? new Date(now.getTime() - DAY_MS) // Deckel laengst ueberschritten
    : new Date(createdAt.getTime() + DAY_MS);
  await seedSession(migrator, tenant.id, {
    userId,
    deviceId,
    tokenHash: sha256Hex(sessionToken),
    createdAt,
    expiresAt,
    endedAt: opts.ended ? now : null,
    endReason: opts.ended ? 'signed_out' : null,
  });

  return {
    tenant,
    tenantId: tenant.id,
    userId,
    deviceId,
    sessionToken,
    cookie: `${SESSION_COOKIE}=${sessionToken}`,
    actor: `user:${userId}`,
  };
}

// Ein zufaelliger, aber gueltig geformter Cookie-Wert einer NICHT existierenden Sitzung.
export function unknownSessionCookie(): string {
  return `${SESSION_COOKIE}=${freshToken()}`;
}

// Erfundene, wohlgeformte UUID (Pfad-Parameter fuer „gibt es nicht").
export function fakeId(): string {
  return randomUUID();
}
