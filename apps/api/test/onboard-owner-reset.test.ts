import { describe, expect, it } from 'vitest';
import type { CreateInvitationInput } from '@fluvo/schemas';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import { RESTAURANT_NAME, restaurantCsv, TEST_TRANSFER_PHONE } from './helpers/onboard-folder.js';

// `pnpm onboard … --tenant <id> --owner-reset` ohne Datenbank: Der Befehl stellt für genau ein Restaurant einen neuen
// Link für den schon vorhandenen Inhaber aus (ADR 0026, Zweck `owner_reset`). Geprüft wird der Ablauf am Rand: erst
// zeigen, welches Restaurant und welcher Inhaber, dann ausstellen; bei keinem oder mehreren Inhabern, unbekanntem
// oder nicht passendem Restaurant nichts ausstellen; der Link steht genau einmal auf stdout und nie auf stderr.
// Erfundene Namen, Pfade und IDs.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000e1';
const OWNER_ID = '7e57e57e-0000-4000-8000-0000000000b1';
const OTHER_OWNER_ID = '7e57e57e-0000-4000-8000-0000000000b2';
const INVITATION_ID = '7e57e57e-0000-4000-8000-0000000000c1';
const LINK_TOKEN = 'tok-inhaber-erfunden';
const DIR = 'C:/kunden/testlokal-geheimordner';
const ENV = { PGHOST: 'localhost' };
const RESET = ['--dir', DIR, '--tenant', TENANT_ID, '--owner-reset'];

const SECRETS = [RESTAURANT_NAME, 'geheimordner', TEST_TRANSFER_PHONE];

type Folder = Awaited<ReturnType<OnboardPorts['readFolder']>>;

// `null`: restaurant.csv fehlt im Ordner.
function folder(restaurant: Uint8Array | null = restaurantCsv()): Folder {
  const missing = { kind: 'missing' } as const;
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': restaurant === null ? missing : { kind: 'ok', bytes: restaurant },
      'kategorien.csv': missing,
      'gerichte.csv': missing,
      'extras.csv': missing,
      'pflichtauswahl.csv': missing,
      'lieferzonen.csv': missing,
      'oeffnungszeiten.csv': missing,
    },
  };
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  // Ports und Ausgaben (`out:…`, `err:…`) in Reihenfolge.
  readonly log: readonly string[];
  readonly invitations: readonly CreateInvitationInput[];
}

const notTouched = (name: string) => (): never => {
  throw new Error(`${name} darf bei --owner-reset nicht laufen`);
};

async function run(
  argv: readonly string[],
  overrides: Partial<OnboardPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const log: string[] = [];
  const invitations: CreateInvitationInput[] = [];
  const out: string[] = [];
  const err: string[] = [];

  const fake: OnboardPorts = {
    readFolder: async () => folder(),
    readStream: async () => {
      const source = folder();
      if (source.kind !== 'ok') throw new Error('Testaufbau: Ordner fehlt');
      return { kind: 'ok', files: source.files };
    },
    stdinIsInteractive: () => false,
    readTenant: async () => ({ name: RESTAURANT_NAME, timezone: 'Europe/Berlin' }),
    readOwnerAccess: async () => ({
      owner_ids: [OWNER_ID],
      is_test: false,
      sign_in_locked: false,
    }),
    assertRuntimeEnv: () => undefined,
    pingRuntime: async () => undefined,
    createInvitation: async () => ({
      ok: true,
      invitation_id: INVITATION_ID,
      user_id: OWNER_ID,
      token: LINK_TOKEN,
    }),
    // Ein neuer Link legt nichts an und importiert nichts.
    openConnection: notTouched('openConnection'),
    createTenant: notTouched('createTenant'),
    isDatabaseRejection: notTouched('isDatabaseRejection'),
    importMenu: notTouched('importMenu'),
    menuIsEmpty: notTouched('menuIsEmpty'),
    findSameTenants: notTouched('findSameTenants'),
    ...overrides,
  };
  const ports: OnboardPorts = {
    ...fake,
    readTenant: (tenantId) => {
      log.push(`readTenant:${tenantId}`);
      return fake.readTenant(tenantId);
    },
    readOwnerAccess: (tenantId, deps) => {
      log.push(`readOwnerAccess:${tenantId}`);
      return fake.readOwnerAccess(tenantId, deps);
    },
    pingRuntime: () => {
      log.push('pingRuntime');
      return fake.pingRuntime();
    },
    createInvitation: (input, deps) => {
      log.push('createInvitation');
      invitations.push(input);
      return fake.createInvitation(input, deps);
    },
  };

  const code = await runOnboard(
    argv,
    env,
    ports,
    {
      now: () => new Date('2026-12-24T09:00:00.000Z'),
      newId: () => INVITATION_ID,
      randomBytes: (size: number) => Buffer.alloc(size),
    },
    {
      out: (text) => {
        log.push(`out:${text}`);
        out.push(text);
      },
      err: (text) => {
        log.push(`err:${text}`);
        err.push(text);
      },
    },
  );
  return { code, out: out.join('\n'), err: err.join('\n'), log, invitations };
}

function expectNothingIssued(r: Run): void {
  expect(r.code).toBe(1);
  expect(r.invitations).toEqual([]);
  expect(r.out + r.err).not.toContain(LINK_TOKEN);
  expect(r.out + r.err).not.toContain('/einladung#t=');
}

function expectNoLeak(r: Run): void {
  for (const secret of SECRETS) expect(r.out + r.err, secret).not.toContain(secret);
  expect(r.err).not.toContain(LINK_TOKEN);
}

const occurrences = (text: string, part: string): number => text.split(part).length - 1;

describe('pnpm onboard --owner-reset', () => {
  it('issues a reset link for the one owner of exactly this restaurant', async () => {
    const r = await run(RESET);

    expect(r.code).toBe(0);
    expect(r.invitations).toEqual([
      { tenantId: TENANT_ID, purpose: 'owner_reset', userId: OWNER_ID },
    ]);
    expect(occurrences(r.out, LINK_TOKEN)).toBe(1);
    expect(r.out).toContain(`/einladung#t=${LINK_TOKEN}`);
    expect(r.err).toBe('');
    expectNoLeak(r);
  });

  it('shows which restaurant and which owner before it issues anything', async () => {
    const r = await run(RESET);

    const issued = r.log.indexOf('createInvitation');
    const shown = r.log.findIndex(
      (entry) => entry.startsWith('out:') && entry.includes(`Tenant-ID ${TENANT_ID}`),
    );
    const owner = r.log.findIndex(
      (entry) => entry.startsWith('out:') && entry.includes(`Nutzer-ID ${OWNER_ID}`),
    );
    expect(shown).toBeGreaterThanOrEqual(0);
    expect(owner).toBeGreaterThan(shown);
    expect(issued).toBeGreaterThan(owner);
    expect(r.out).toContain('Zeitzone Europe/Berlin');
    expect(r.out).toMatch(/Test-Restaurant\s+nein/);
  });

  it('says what happens to the old code, running sign-ins, devices and older links', async () => {
    const r = await run(RESET);

    expect(r.out).toContain('einmalig, gilt 7 Tage');
    expect(r.out).toMatch(/bisheriger Code/);
    expect(r.out).toMatch(/Anmeldungen enden/);
    expect(r.out).toMatch(/Geräte bleiben eingerichtet/);
    expect(r.out).toMatch(/Mitarbeiter und Geräte/);
    expect(r.out).toMatch(/Ältere[^\n]*Links[^\n]*nicht mehr/);
  });

  it('issues nothing where the restaurant has no owner yet, and points to --invite', async () => {
    const r = await run(RESET, {
      readOwnerAccess: async () => ({ owner_ids: [], is_test: false, sign_in_locked: false }),
    });

    expectNothingIssued(r);
    expect(r.err).toMatch(/keinen Inhaber/);
    expect(r.err).toContain(`--tenant ${TENANT_ID} --invite`);
    expect(r.err).toMatch(/Nichts geändert/);
  });

  it('issues nothing where more than one active owner turns up', async () => {
    const r = await run(RESET, {
      readOwnerAccess: async () => ({
        owner_ids: [OWNER_ID, OTHER_OWNER_ID],
        is_test: false,
        sign_in_locked: false,
      }),
    });

    expectNothingIssued(r);
    expect(r.err).toMatch(/mehr als einen/);
    expect(r.err).toMatch(/Nichts geändert/);
  });

  it('issues nothing when there is no restaurant under the tenant id', async () => {
    const r = await run(RESET, {
      readTenant: async () => undefined,
      readOwnerAccess: notTouched('readOwnerAccess'),
    });

    expectNothingIssued(r);
    expect(r.err).toMatch(/kein Restaurant/);
  });

  it('issues nothing when restaurant.csv describes another restaurant, and never prints either name', async () => {
    const r = await run(RESET, {
      readTenant: async () => ({ name: 'Anderes Testlokal (erfunden)', timezone: 'Europe/Berlin' }),
      readOwnerAccess: notTouched('readOwnerAccess'),
    });

    expectNothingIssued(r);
    expect(r.err).toMatch(/passt nicht/);
    expect(r.out + r.err).not.toContain('Anderes Testlokal');
    expectNoLeak(r);
  });

  it('issues nothing without a readable restaurant.csv, before it touches the database', async () => {
    const r = await run(RESET, {
      readFolder: async () => folder(null),
      readTenant: notTouched('readTenant'),
      pingRuntime: notTouched('pingRuntime'),
    });

    expectNothingIssued(r);
    expect(r.out).toMatch(/Nichts geändert/);
  });

  it('calls it unclear and issues nothing when the owner cannot be read', async () => {
    const r = await run(RESET, {
      readOwnerAccess: async () => {
        throw Object.assign(new Error('socket gone'), { code: 'ECONNRESET' });
      },
    });

    expectNothingIssued(r);
    expect(r.err).toMatch(/Ausgang unklar/);
    expect(r.err).toMatch(/Nichts geändert/);
  });

  it('marks a test restaurant and still issues the link', async () => {
    const r = await run(RESET, {
      readOwnerAccess: async () => ({
        owner_ids: [OWNER_ID],
        is_test: true,
        sign_in_locked: false,
      }),
    });

    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Test-Restaurant\s+ja/);
    expect(occurrences(r.out, LINK_TOKEN)).toBe(1);
  });

  it('says that a running sign-in lock of the owner stays until it ends by itself', async () => {
    const locked = await run(RESET, {
      readOwnerAccess: async () => ({
        owner_ids: [OWNER_ID],
        is_test: false,
        sign_in_locked: true,
      }),
    });
    const free = await run(RESET);

    expect(locked.code).toBe(0);
    expect(locked.out).toMatch(/gesperrt/);
    expect(locked.out).toMatch(/endet von selbst/);
    expect(free.out).not.toMatch(/gesperrt/);
  });

  it('says so when the owner changed between showing and issuing', async () => {
    const r = await run(RESET, {
      createInvitation: async () => ({ ok: false, error: 'not_found' }),
    });

    expect(r.code).toBe(1);
    expect(r.err).toContain('not_found');
    expect(r.err).toMatch(/Kein Link ausgestellt/);
    expect(r.out).not.toContain('/einladung#t=');
  });

  it('calls the outcome unclear when issuing throws, and says a second run is safe', async () => {
    const r = await run(RESET, {
      createInvitation: async () => {
        // Ein Treiberfehler könnte den Link im Text tragen; er darf nie in die Meldung.
        throw new Error(`boom ${LINK_TOKEN}`);
      },
    });

    expect(r.code).toBe(1);
    expect(r.err).toMatch(/Ausgang unklar/);
    expect(r.err).toMatch(/erneut ausführen/);
    expect(r.out + r.err).not.toContain(LINK_TOKEN);
  });

  it('refuses to run against the test database by accident', async () => {
    const r = await run(
      RESET,
      { readTenant: notTouched('readTenant') },
      {
        ...ENV,
        NODE_ENV: 'test',
      },
    );

    expectNothingIssued(r);
    expect(r.err).toMatch(/Testumgebung/);
  });

  it('works from stdin like from a folder', async () => {
    const r = await run(['--stdin', '--tenant', TENANT_ID, '--owner-reset']);

    expect(r.code).toBe(0);
    expect(occurrences(r.out, LINK_TOKEN)).toBe(1);
  });

  it('names only the switches for the server call when the folder came from stdin', async () => {
    const r = await run(['--stdin', '--tenant', TENANT_ID, '--owner-reset'], {
      readOwnerAccess: async () => ({ owner_ids: [], is_test: false, sign_in_locked: false }),
    });

    expectNothingIssued(r);
    expect(r.err).not.toMatch(/pnpm (--silent )?onboard --/);
    expect(r.err).toContain(`--stdin --tenant ${TENANT_ID} --invite`);
  });
});

describe('pnpm onboard --invite for a restaurant that already has an owner', () => {
  it('points to --owner-reset instead of a way that is closed', async () => {
    const r = await run(['--dir', DIR, '--tenant', TENANT_ID, '--invite'], {
      menuIsEmpty: async () => false,
      createInvitation: async () => ({ ok: false, error: 'owner_exists' }),
    });

    expect(r.code).toBe(1);
    expect(r.err).toContain('owner_exists');
    expect(r.err).toContain(`--tenant ${TENANT_ID} --owner-reset`);
    expect(r.err).not.toContain('POST /invitations');
  });
});
