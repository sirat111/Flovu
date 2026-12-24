import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createInvitation,
  findTenantIdentity,
  hashPin,
  menuIsEmpty,
  readOwnerAccess,
} from '@fluvo/core';
import { assertDatabaseEnv, pingDatabase, sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  freshToken,
  runAsTenant,
  seedDevice,
  seedInvitation,
  seedSession,
  seedTenant,
  seedUser,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import { SESSION_COOKIE } from './helpers/auth-fixture.js';
import { RESTAURANT_NAME, restaurantCsv } from './helpers/onboard-folder.js';

// Der ganze Weg „Inhaber kommt nicht mehr hinein“ gegen echtes PostgreSQL (ADR 0026): `pnpm onboard … --tenant <id>
// --owner-reset` stellt als Laufzeitrolle einen neuen Link aus, der Inhaber löst ihn über die Route ein und meldet
// sich mit dem neuen Code an. Festgehalten wird, was der Kern mit altem Code, laufenden Anmeldungen, Geräten und
// älteren Links tut. Ein zweites Restaurant B trägt denselben Namen und dieselbe Zeitzone und bleibt in jedem Lauf
// unberührt. Ersetzt sind nur die Ausgabe und das Lesen des Ordners. Erfundene Namen und Codes.

const OLD_PIN = '4242';
const NEW_PIN = '2468';
const DAY_MS = 24 * 60 * 60 * 1000;
const DIR = 'kunden/testlokal-inhaber-link';
// Ohne Test-Kennungen: Der Lauf lehnt eine Testumgebung ab; hier zeigt der Pool gewollt auf die Test-Datenbank.
const RUN_ENV = { PGHOST: 'localhost' };

type Folder = Awaited<ReturnType<OnboardPorts['readFolder']>>;

interface Restaurant {
  readonly tenantId: string;
  readonly ownerId: string;
  readonly staffId: string;
  readonly deviceId: string;
  readonly deviceToken: string;
  readonly ownerCookie: string;
  readonly staffCookie: string;
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly writes: readonly string[];
}

const notTouched = (name: string) => (): never => {
  throw new Error(`${name} darf bei --owner-reset nicht laufen`);
};

const occurrences = (text: string, part: string): number => text.split(part).length - 1;

function tokenIn(out: string): string {
  const token = /\/einladung#t=([A-Za-z0-9_-]+)/.exec(out)?.[1];
  if (token === undefined) throw new Error('no link on stdout');
  return token;
}

describe('pnpm onboard --owner-reset against the database', () => {
  let migrator: DbClient;
  let restaurantName = RESTAURANT_NAME;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(() => {
    restaurantName = `${RESTAURANT_NAME} ${randomUUID().slice(0, 8)}`;
  });

  function folderOf(name: string = restaurantName): Folder {
    const missing = { kind: 'missing' } as const;
    return {
      kind: 'ok',
      files: {
        'restaurant.csv': { kind: 'ok', bytes: restaurantCsv(name) },
        'kategorien.csv': missing,
        'gerichte.csv': missing,
        'extras.csv': missing,
        'pflichtauswahl.csv': missing,
        'lieferzonen.csv': missing,
        'oeffnungszeiten.csv': missing,
      },
    };
  }

  async function onboard(
    argv: readonly string[],
    options: { readonly now?: Date; readonly folder?: Folder } = {},
  ): Promise<Run> {
    const writes: string[] = [];
    const out: string[] = [];
    const err: string[] = [];
    const ports: OnboardPorts = {
      readFolder: async () => options.folder ?? folderOf(),
      readStream: notTouched('readStream'),
      stdinIsInteractive: () => false,
      readTenant: (tenantId) => withTenant(tenantId, (tx) => findTenantIdentity(tx)),
      readOwnerAccess: (tenantId, deps) => withTenant(tenantId, (tx) => readOwnerAccess(tx, deps)),
      assertRuntimeEnv: () => {
        assertDatabaseEnv(process.env);
      },
      pingRuntime: pingDatabase,
      createInvitation: (input, deps) => {
        writes.push('createInvitation');
        return createInvitation(input, deps);
      },
      menuIsEmpty: (tenantId) => withTenant(tenantId, (tx) => menuIsEmpty(tx)),
      openConnection: notTouched('openConnection'),
      createTenant: notTouched('createTenant'),
      isDatabaseRejection: notTouched('isDatabaseRejection'),
      importMenu: notTouched('importMenu'),
      findSameTenants: notTouched('findSameTenants'),
    };
    const code = await runOnboard(
      argv,
      RUN_ENV,
      ports,
      {
        now: () => options.now ?? new Date(),
        newId: () => randomUUID(),
        randomBytes: (size) => randomBytes(size),
      },
      {
        out: (text) => {
          out.push(text);
        },
        err: (text) => {
          err.push(text);
        },
      },
    );
    return { code, out: out.join('\n'), err: err.join('\n'), writes };
  }

  const reset = (tenantId: string, options: { readonly now?: Date } = {}): Promise<Run> =>
    onboard(['--dir', DIR, '--tenant', tenantId, '--owner-reset'], options);

  async function signedIn(tenantId: string, userId: string, deviceId: string): Promise<string> {
    const sessionToken = freshToken();
    const now = new Date();
    await seedSession(migrator, tenantId, {
      userId,
      deviceId,
      tokenHash: sha256Hex(sessionToken),
      createdAt: now,
      expiresAt: new Date(now.getTime() + DAY_MS),
      endedAt: null,
      endReason: null,
    });
    return `${SESSION_COOKIE}=${sessionToken}`;
  }

  // Ein eingerichtetes Restaurant: Inhaber mit Code und laufender Anmeldung, eine Annahme-Person mit laufender
  // Anmeldung an einem zweiten Gerät.
  async function seedRestaurant(
    name: string = restaurantName,
    ownerPin: string | null = OLD_PIN,
  ): Promise<Restaurant> {
    const tenant = await seedTenant(migrator, { name });
    const pinHash = ownerPin === null ? null : await hashPin(ownerPin, { randomBytes });
    const ownerId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash });
    const staffId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const deviceToken = freshToken();
    const deviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const staffDeviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    return {
      tenantId: tenant.id,
      ownerId,
      staffId,
      deviceId,
      deviceToken,
      ownerCookie: await signedIn(tenant.id, ownerId, deviceId),
      staffCookie: await signedIn(tenant.id, staffId, staffDeviceId),
    };
  }

  // `$1` ist immer das Restaurant, weitere Werte folgen ab `$2`.
  async function rows<T extends object>(
    tenantId: string,
    text: string,
    ...more: readonly string[]
  ): Promise<T[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<T>(text, [tenantId, ...more]);
      return res.rows;
    });
  }

  // Alles, was ein neuer Inhaber-Link an einem Restaurant ändern könnte.
  async function snapshot(tenantId: string) {
    return {
      users: await rows<{ id: string }>(
        tenantId,
        `select id, role, active, pin_hash from users where tenant_id = $1 order by id`,
      ),
      devices: await rows<{ id: string; revoked_at: Date | null }>(
        tenantId,
        `select id, revoked_at from devices where tenant_id = $1 order by id`,
      ),
      sessions: await rows(
        tenantId,
        `select id, ended_at, end_reason from auth_sessions where tenant_id = $1 order by id`,
      ),
      invitations: await rows(
        tenantId,
        `select id, purpose, used_at from invitations where tenant_id = $1 order by id`,
      ),
      events: await rows<{ id: string; type: string }>(
        tenantId,
        `select id, type from order_events where tenant_id = $1 order by id`,
      ),
      attempts: await rows(
        tenantId,
        `select subject_id, failed_count from auth_attempts where tenant_id = $1 order by subject_id`,
      ),
    };
  }

  // Jede Zeile des Restaurants, in der ein Link im Klartext stehen könnte, als Text.
  async function storedText(tenantId: string): Promise<string> {
    const events = await rows<{ line: string }>(
      tenantId,
      `select row_to_json(e)::text as line from order_events e where tenant_id = $1`,
    );
    const invitations = await rows<{ line: string }>(
      tenantId,
      `select row_to_json(i)::text as line from invitations i where tenant_id = $1`,
    );
    const dispatch = await rows<{ line: string }>(
      tenantId,
      `select row_to_json(d)::text as line from event_dispatch d where tenant_id = $1`,
    );
    return [...events, ...invitations, ...dispatch].map((row) => row.line).join('\n');
  }

  type App = ReturnType<typeof buildApp>;

  // Die App, wie sie läuft, mit mitgeschriebenem Log.
  async function withApp<T>(use: (app: App, logLines: string[]) => Promise<T>): Promise<T> {
    const logLines: string[] = [];
    const app = buildApp({
      log: {
        level: 'info',
        stream: {
          write: (line: string) => {
            logLines.push(line);
          },
        },
      },
    });
    try {
      return await use(app, logLines);
    } finally {
      await app.close();
    }
  }

  const redeem = (app: App, token: string, pin: string = NEW_PIN) =>
    app.inject({ method: 'POST', url: '/api/invitations/redeem', payload: { token, pin } });

  const login = (app: App, deviceToken: string, userId: string, pin: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { device_token: deviceToken, user_id: userId, pin },
    });

  const session = (app: App, cookie: string) =>
    app.inject({ method: 'GET', url: '/api/session', headers: { cookie } });

  it('forgotten code: new link, redeem, sign in with the new code; the old code no longer works', async () => {
    const a = await seedRestaurant();
    const b = await seedRestaurant();
    const beforeA = await snapshot(a.tenantId);
    const beforeB = await snapshot(b.tenantId);

    const r = await reset(a.tenantId);
    expect(r.code).toBe(0);
    expect(r.writes).toEqual(['createInvitation']);
    expect(r.out).toContain(`Tenant-ID ${a.tenantId}`);
    expect(r.out).toContain(`Nutzer-ID ${a.ownerId}`);
    const token = tokenIn(r.out);
    expect(occurrences(r.out, token)).toBe(1);
    expect(r.err).not.toContain(token);
    expect(r.out + r.err).not.toContain(restaurantName);

    // Ausstellen allein ändert weder Code noch Anmeldungen noch Geräte: Es gibt eine offene Einladung und ein
    // Ereignis mehr, vom Betreiber-Weg (`system`), ohne Personendaten.
    const issued = await snapshot(a.tenantId);
    expect(issued.users).toEqual(beforeA.users);
    expect(issued.devices).toEqual(beforeA.devices);
    expect(issued.sessions).toEqual(beforeA.sessions);
    expect(
      await rows(
        a.tenantId,
        `select purpose, user_id, used_at, created_by from invitations where tenant_id = $1`,
      ),
    ).toEqual([
      { purpose: 'owner_reset', user_id: a.ownerId, used_at: null, created_by: 'system' },
    ]);
    const created = await rows<{ actor: string; order_id: string | null; payload: unknown }>(
      a.tenantId,
      `select actor, order_id, payload from order_events
        where tenant_id = $1 and type = 'invitation.created'`,
    );
    expect(created).toHaveLength(1);
    expect(created[0]?.actor).toBe('system');
    expect(created[0]?.payload).toMatchObject({ user_id: a.ownerId, purpose: 'owner_reset' });

    await withApp(async (app, logLines) => {
      // Bis zum Einlösen gilt der bisherige Code weiter.
      expect((await session(app, a.ownerCookie)).statusCode).toBe(200);

      const redeemed = await redeem(app, token);
      expect(redeemed.statusCode).toBe(200);
      const fresh = redeemed.json<{ user_id: string; device_id: string; device_token: string }>();
      expect(fresh.user_id).toBe(a.ownerId);

      // Neuer Code am neuen Gerät: Anmeldung klappt.
      expect((await login(app, fresh.device_token, a.ownerId, NEW_PIN)).statusCode).toBe(200);
      // Der alte Code geht nicht mehr, weder am neuen noch am bisherigen Gerät.
      expect((await login(app, fresh.device_token, a.ownerId, OLD_PIN)).statusCode).toBe(401);
      expect((await login(app, a.deviceToken, a.ownerId, OLD_PIN)).statusCode).toBe(401);
      // Die laufende Anmeldung des Inhabers ist beendet, die der Annahme läuft weiter.
      expect((await session(app, a.ownerCookie)).statusCode).toBe(401);
      expect((await session(app, a.staffCookie)).statusCode).toBe(200);
      // Das Restaurant nebenan merkt nichts.
      expect((await session(app, b.ownerCookie)).statusCode).toBe(200);
      expect((await login(app, b.deviceToken, b.ownerId, OLD_PIN)).statusCode).toBe(200);
      // Der neue Code gilt nicht im Restaurant nebenan.
      expect((await login(app, b.deviceToken, b.ownerId, NEW_PIN)).statusCode).toBe(401);

      const log = logLines.join('\n');
      expect(log).not.toContain(token);
      expect(log).not.toContain(fresh.device_token);
    });

    // Bisherige Geräte bleiben eingerichtet, eines ist dazugekommen; kein Gerät wird von selbst gesperrt.
    const after = await snapshot(a.tenantId);
    expect(after.devices).toHaveLength(beforeA.devices.length + 1);
    expect(after.devices.every((device) => device.revoked_at === null)).toBe(true);
    expect(
      await rows(
        a.tenantId,
        `select end_reason from auth_sessions
          where tenant_id = $1 and user_id = $2 and end_reason = 'pin_reset'`,
        a.ownerId,
      ),
    ).toHaveLength(1);
    expect(after.users.map((user) => user.id)).toEqual(beforeA.users.map((user) => user.id));

    // Der Link steht in keiner gespeicherten Zeile des Restaurants, nur sein Hash.
    const stored = await storedText(a.tenantId);
    expect(stored).not.toContain(token);
    expect(stored).toContain(sha256Hex(token));

    // B: bis auf die eine eigene Anmeldung aus der Gegenprobe unverändert.
    const afterB = await snapshot(b.tenantId);
    expect(afterB.users).toEqual(beforeB.users);
    expect(afterB.devices).toEqual(beforeB.devices);
    expect(afterB.invitations).toEqual([]);
    expect(afterB.events.filter((event) => event.type.startsWith('invitation.'))).toEqual([]);
    expect(await storedText(b.tenantId)).not.toContain(sha256Hex(token));
  });

  it('touches nothing in a restaurant of the same name next door', async () => {
    const a = await seedRestaurant();
    const b = await seedRestaurant();
    const beforeB = await snapshot(b.tenantId);

    const r = await reset(a.tenantId);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain(b.tenantId);
    expect(r.out).not.toContain(b.ownerId);

    expect(await snapshot(b.tenantId)).toEqual(beforeB);
    // Aus Sicht von B gibt es weder die Einladung noch ihren Inhaber.
    const seenFromB = await withTenant(b.tenantId, async (tx) => {
      const invitations = await tx.execute(sql`select id from invitations`);
      const owner = await tx.execute(sql`select id from users where id = ${a.ownerId}`);
      return [...invitations.rows, ...owner.rows];
    });
    expect(seenFromB).toEqual([]);
  });

  it('refuses a link that was used once, and keeps the code from the first use', async () => {
    const a = await seedRestaurant();
    const token = tokenIn((await reset(a.tenantId)).out);

    await withApp(async (app) => {
      const first = await redeem(app, token, NEW_PIN);
      expect(first.statusCode).toBe(200);
      const fresh = first.json<{ device_token: string }>();

      const second = await redeem(app, token, '1357');
      expect(second.statusCode).toBe(409);
      expect((await login(app, fresh.device_token, a.ownerId, '1357')).statusCode).toBe(401);
      expect((await login(app, fresh.device_token, a.ownerId, NEW_PIN)).statusCode).toBe(200);
    });
    expect(await rows(a.tenantId, `select id from devices where tenant_id = $1`)).toHaveLength(3);
  });

  it('refuses an expired link like the first invitation, after 7 days, and leaves the old code', async () => {
    const a = await seedRestaurant();
    const expired = await reset(a.tenantId, { now: new Date(Date.now() - 7 * DAY_MS - 60_000) });
    const before = await snapshot(a.tenantId);
    // Gegenprobe in einem eigenen Restaurant, damit hier allein der Ablauf entscheidet: Kurz vor Ablauf gilt er noch.
    const inTime = await seedRestaurant();
    const almost = await reset(inTime.tenantId, {
      now: new Date(Date.now() - 7 * DAY_MS + 60_000),
    });

    await withApp(async (app) => {
      expect((await redeem(app, tokenIn(expired.out))).statusCode).toBe(409);
      expect(await snapshot(a.tenantId)).toEqual(before);
      expect((await login(app, a.deviceToken, a.ownerId, OLD_PIN)).statusCode).toBe(200);
      expect((await redeem(app, tokenIn(almost.out))).statusCode).toBe(200);
    });
  });

  it('a newer link makes the older open one worthless', async () => {
    const a = await seedRestaurant();
    const older = tokenIn((await reset(a.tenantId, { now: new Date(Date.now() - 60_000) })).out);
    const newer = tokenIn((await reset(a.tenantId)).out);

    await withApp(async (app) => {
      expect((await redeem(app, older)).statusCode).toBe(409);
      expect((await login(app, a.deviceToken, a.ownerId, OLD_PIN)).statusCode).toBe(200);
      expect((await redeem(app, newer)).statusCode).toBe(200);
    });
  });

  it('replaces a first invitation whose link never arrived, without a second owner', async () => {
    const a = await seedRestaurant(restaurantName, null);
    const lost = freshToken();
    await seedInvitation(migrator, a.tenantId, {
      purpose: 'owner_setup',
      userId: a.ownerId,
      tokenHash: sha256Hex(lost),
      expiresAt: new Date(Date.now() + 6 * DAY_MS),
      createdAt: new Date(Date.now() - DAY_MS),
    });

    const r = await reset(a.tenantId);
    expect(r.code).toBe(0);
    await withApp(async (app) => {
      expect((await redeem(app, lost)).statusCode).toBe(409);
      const redeemed = await redeem(app, tokenIn(r.out));
      expect(redeemed.statusCode).toBe(200);
      const fresh = redeemed.json<{ device_token: string }>();
      expect((await login(app, fresh.device_token, a.ownerId, NEW_PIN)).statusCode).toBe(200);
    });
    expect(
      await rows(a.tenantId, `select id from users where tenant_id = $1 and role = 'owner'`),
    ).toEqual([{ id: a.ownerId }]);
  });

  it('issues nothing and creates nobody where the restaurant has no owner', async () => {
    const tenant = await seedTenant(migrator, { name: restaurantName });
    await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
    const before = await snapshot(tenant.id);

    const r = await reset(tenant.id);
    expect(r.code).toBe(1);
    expect(r.writes).toEqual([]);
    expect(r.err).toMatch(/keinen Inhaber/);
    expect(r.err).toContain('--invite');
    expect(r.out).not.toContain('/einladung#t=');
    expect(await snapshot(tenant.id)).toEqual(before);
  });

  it('issues nothing for an unknown tenant id or a restaurant that restaurant.csv does not describe', async () => {
    const a = await seedRestaurant();
    const other = await seedRestaurant(`Anderes ${restaurantName}`);
    const beforeA = await snapshot(a.tenantId);
    const beforeOther = await snapshot(other.tenantId);

    const unknown = await reset(randomUUID());
    expect(unknown.code).toBe(1);
    expect(unknown.err).toMatch(/kein Restaurant/);

    const mismatch = await reset(other.tenantId);
    expect(mismatch.code).toBe(1);
    expect(mismatch.err).toMatch(/passt nicht/);
    expect(mismatch.out + mismatch.err).not.toContain(restaurantName);

    for (const r of [unknown, mismatch]) {
      expect(r.writes).toEqual([]);
      expect(r.out).not.toContain('/einladung#t=');
    }
    expect(await snapshot(a.tenantId)).toEqual(beforeA);
    expect(await snapshot(other.tenantId)).toEqual(beforeOther);
  });

  it('marks a test restaurant and a running sign-in lock of the owner in what it shows', async () => {
    const a = await seedRestaurant();
    await runAsTenant(migrator, a.tenantId, async () => {
      await migrator.query(`update tenants set is_test = true where id = $1`, [a.tenantId]);
      await migrator.query(
        `insert into auth_attempts (tenant_id, subject_kind, subject_id, failed_count, locked_until)
         values ($1, 'user', $2, 5, now() + interval '4 minutes')`,
        [a.tenantId, a.ownerId],
      );
    });

    const r = await reset(a.tenantId);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Test-Restaurant\s+ja/);
    expect(r.out).toMatch(/gesperrt/);

    // Der neue Link hebt die Sperre nicht auf: Auch mit neuem Code bleibt die Anmeldung zu, bis sie endet.
    await withApp(async (app) => {
      const redeemed = await redeem(app, tokenIn(r.out));
      expect(redeemed.statusCode).toBe(200);
      const fresh = redeemed.json<{ device_token: string }>();
      expect((await login(app, fresh.device_token, a.ownerId, NEW_PIN)).statusCode).toBe(423);
    });
  });
});
