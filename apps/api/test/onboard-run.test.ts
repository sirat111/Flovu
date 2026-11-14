import { describe, expect, it } from 'vitest';
import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import {
  countMenuImport,
  IMPORT_ISSUE_TEXT,
  menuImportSourceSha256,
  TENANT_SHEET_ISSUE_TEXT,
  type MenuImportPlan,
} from '@fluvo/schemas';
import type { ImportMenuOptions } from '@fluvo/core';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import {
  bytesOf,
  itemsWith,
  menuFiles,
  RESTAURANT_NAME,
  restaurantCsv,
  TEMPLATE_COUNTS,
} from './helpers/onboard-folder.js';

// Ablauf von `pnpm onboard` ohne Datenbank und ohne Dateisystem: Ordner, Verbindung, Anlage, Import und Einladung
// werden am Rand ersetzt. Geprüft wird vor allem: Ohne `--apply` berührt der Befehl keine Datenbank; ist das Restaurant
// angelegt, steht seine Tenant-ID auf stdout, bevor etwas anderes scheitern kann; scheitert danach etwas, sagt der
// Befehl, wie es ohne zweites Restaurant weitergeht. Name, Ordnerpfad und Zelleninhalte gehen nie in eine Ausgabe.
// Erfundene Namen, Pfade und IDs.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const EXISTING_ID = '7e57e57e-0000-4000-8000-0000000000e1';
const USER_ID = '7e57e57e-0000-4000-8000-0000000000b1';
const MENU_ID = '7e57e57e-0000-4000-8000-0000000000c1';
const LINK_TOKEN = 'tok-onboard-erfunden';
const DIR = 'C:/kunden/testlokal-geheimordner';
const ENV = { PGHOST: 'localhost' };

// Zelleninhalte der Vorlage und der erfundenen Fehler; keiner davon darf in einer Ausgabe stehen.
const CELL_SECRETS = [
  RESTAURANT_NAME,
  'Testpizzeria',
  'Testsalami',
  'Mozzarella',
  'Spaghetti',
  'Pizza-Extras',
  'Nudelsorte',
  'geheimordner',
];

type Folder = Awaited<ReturnType<OnboardPorts['readFolder']>>;
type FolderFiles = Extract<Folder, { kind: 'ok' }>['files'];
type FileEntry = FolderFiles['restaurant.csv'];

const ok = (bytes: Uint8Array | undefined): FileEntry =>
  bytes === undefined ? { kind: 'missing' } : { kind: 'ok', bytes };

// Ein gültiger Ordner: erfundene restaurant.csv und die Speisekarten-Vorlage; einzelne Dateien ersetzbar.
function folder(overrides: Partial<FolderFiles> = {}): Folder {
  const menu = menuFiles();
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': ok(restaurantCsv()),
      'kategorien.csv': ok(menu['kategorien.csv']),
      'gerichte.csv': ok(menu['gerichte.csv']),
      'extras.csv': ok(menu['extras.csv']),
      'pflichtauswahl.csv': ok(menu['pflichtauswahl.csv']),
      ...overrides,
    },
  };
}

// Jeder Aufruf von newId liefert eine andere ID; die erste wird die Tenant-ID. So fiele auf, wenn der Ablauf für
// Import oder Einladung eine frische statt der angelegten ID nähme.
function freshDeps(): { now(): Date; newId(): string; randomBytes(size: number): Buffer } {
  let calls = 0;
  return {
    now: () => new Date('2026-11-13T09:00:00.000Z'),
    newId: () => {
      calls += 1;
      return calls === 1 ? TENANT_ID : `7e57e57e-0000-4000-8000-${String(calls).padStart(12, '0')}`;
    },
    randomBytes: (size: number) => Buffer.alloc(size),
  };
}

// Steht für eine Ablehnung durch den Datenbank-Server (mit SQLSTATE): dann ist sicher nichts angelegt.
class FakeServerRejection extends Error {
  readonly code = '23505';
}

interface ImportCall {
  readonly tenantId: string;
  readonly plan: MenuImportPlan;
  readonly options: ImportMenuOptions;
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  // Aufgerufene Ports in Reihenfolge, ohne Ausgaben.
  readonly steps: readonly string[];
  // Ports und Ausgaben (`out:…`, `err:…`) in Reihenfolge.
  readonly log: readonly string[];
  readonly folders: readonly string[];
  readonly created: readonly unknown[];
  readonly imports: readonly ImportCall[];
  readonly invitations: readonly unknown[];
}

const DB_PORTS = [
  'readTenant',
  'assertRuntimeEnv',
  'pingRuntime',
  'open',
  'createTenant',
  'close',
  'importMenu',
  'createInvitation',
];

async function run(
  argv: readonly string[],
  overrides: Partial<OnboardPorts> = {},
  env: Readonly<Record<string, string | undefined>> = ENV,
): Promise<Run> {
  const log: string[] = [];
  const folders: string[] = [];
  const created: unknown[] = [];
  const imports: ImportCall[] = [];
  const invitations: unknown[] = [];
  const out: string[] = [];
  const err: string[] = [];

  const fake: OnboardPorts = {
    readFolder: async () => folder(),
    readTenant: async () => ({ name: RESTAURANT_NAME, timezone: 'Europe/Berlin' }),
    assertRuntimeEnv: () => undefined,
    pingRuntime: async () => undefined,
    openConnection: async () => ({
      client: { query: async () => ({}) },
      close: async () => undefined,
    }),
    createTenant: async (_client, tenantId) => ({ ok: true, tenantId, menuId: MENU_ID }),
    createInvitation: async () => ({
      ok: true,
      invitation_id: MENU_ID,
      user_id: USER_ID,
      token: LINK_TOKEN,
    }),
    isDatabaseRejection: (error) => error instanceof FakeServerRejection,
    importMenu: async (_tenantId, plan) => ({
      ok: true,
      applied: true,
      counts: countMenuImport(plan),
    }),
    ...overrides,
  };

  // Jeder Port meldet sich im Protokoll, bevor er arbeitet, auch ein im Test ersetzter.
  const ports: OnboardPorts = {
    readFolder: (dir) => {
      log.push('readFolder');
      folders.push(dir);
      return fake.readFolder(dir);
    },
    readTenant: (tenantId) => {
      log.push(`readTenant:${tenantId}`);
      return fake.readTenant(tenantId);
    },
    assertRuntimeEnv: (e) => {
      log.push('assertRuntimeEnv');
      fake.assertRuntimeEnv(e);
    },
    pingRuntime: () => {
      log.push('pingRuntime');
      return fake.pingRuntime();
    },
    openConnection: async (e) => {
      log.push('open');
      const connection = await fake.openConnection(e);
      return {
        client: connection.client,
        close: () => {
          log.push('close');
          return connection.close();
        },
      };
    },
    createTenant: (client, tenantId, input, deps) => {
      log.push(`createTenant:${tenantId}`);
      created.push(input);
      return fake.createTenant(client, tenantId, input, deps);
    },
    createInvitation: (input, deps) => {
      log.push('createInvitation');
      invitations.push(input);
      return fake.createInvitation(input, deps);
    },
    isDatabaseRejection: (error) => fake.isDatabaseRejection(error),
    importMenu: (tenantId, plan, deps, options) => {
      log.push(`importMenu:${tenantId}`);
      imports.push({ tenantId, plan, options });
      return fake.importMenu(tenantId, plan, deps, options);
    },
  };

  const code = await runOnboard(argv, env, ports, freshDeps(), {
    out: (text) => {
      log.push(`out:${text}`);
      out.push(text);
    },
    err: (text) => {
      log.push(`err:${text}`);
      err.push(text);
    },
  });
  return {
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    steps: log.filter((entry) => !entry.startsWith('out:') && !entry.startsWith('err:')),
    log,
    folders,
    created,
    imports,
    invitations,
  };
}

function expectNoLeak(r: Run, { link = false }: { link?: boolean } = {}): void {
  for (const secret of CELL_SECRETS) {
    expect(r.out, secret).not.toContain(secret);
    expect(r.err, secret).not.toContain(secret);
  }
  expect(r.err).not.toContain(LINK_TOKEN);
  if (!link) expect(r.out).not.toContain(LINK_TOKEN);
}

function touchedDatabase(r: Run): readonly string[] {
  return r.steps.filter((step) => DB_PORTS.some((port) => step.startsWith(port)));
}

const lineWith = (text: string, ...parts: string[]): string | undefined =>
  text.split('\n').find((line) => parts.every((part) => line.includes(part)));

const indexOf = (r: Run, predicate: (entry: string) => boolean): number =>
  r.log.findIndex(predicate);

const failingClose = {
  openConnection: async () => ({
    client: { query: async () => ({}) },
    close: async () => {
      throw Object.assign(new Error('socket gone'), { code: 'ECONNRESET' });
    },
  }),
};

const DRY = ['--dir', DIR];
const APPLY = ['--dir', DIR, '--apply'];
const INVITE = ['--dir', DIR, '--apply', '--invite'];

// gerichte.csv mit einem unlesbaren Preis (Zeile 2, Preis Größe 1) und eine restaurant.csv mit erfundener Zone.
const BROKEN_ITEMS = itemsWith(';7,50;', ';zwölf Euro;');
const BROKEN_RESTAURANT = restaurantCsv(RESTAURANT_NAME, 'Mars/Olympus');

describe('runOnboard — dry run', () => {
  it('checks the folder, sums it up and touches no database', async () => {
    const r = await run(DRY);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['readFolder']);
    expect(r.folders).toEqual([DIR]);
    expect(r.out).toMatch(/Probelauf: nichts geschrieben/);
    expect(r.out).toContain('Europe/Berlin');
    expect(r.out).toContain('04:00');
    expect(r.out).toMatch(/Kategorien\D{0,20}3\b/);
    expect(r.out).toMatch(/Gerichte\D{0,20}6\b/);
    expectNoLeak(r);
  });

  it('lists errors of restaurant.csv and of the menu files in one grid and creates nothing', async () => {
    const r = await run(DRY, {
      readFolder: async () =>
        folder({
          'restaurant.csv': ok(BROKEN_RESTAURANT),
          'gerichte.csv': ok(BROKEN_ITEMS),
        }),
    });
    expect(r.code).toBe(1);
    expect(touchedDatabase(r)).toEqual([]);
    expect(
      lineWith(r.out, 'restaurant.csv', '2', 'Zeitzone', TENANT_SHEET_ISSUE_TEXT.value_invalid),
    ).toBeDefined();
    expect(
      lineWith(r.out, 'gerichte.csv', '2', 'Preis Größe 1', IMPORT_ISSUE_TEXT.price_invalid),
    ).toBeDefined();
    expect(r.out).toMatch(/Nichts angelegt/);
    expect(r.out).not.toMatch(/Probelauf: nichts geschrieben/);
    expect(r.out + r.err).not.toContain('Olympus');
    expect(r.out + r.err).not.toContain('zwölf');
    expectNoLeak(r);
  });

  it('shows hints and still passes', async () => {
    const r = await run(DRY, {
      readFolder: async () =>
        folder({
          'gerichte.csv': ok(
            itemsWith(
              'Pizza Testpizzeria Margherita;;',
              'Pizza Testpizzeria Margherita;Geheime Beschreibung;',
            ),
          ),
        }),
    });
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['readFolder']);
    expect(
      lineWith(r.out, 'gerichte.csv', '2', 'Beschreibung', IMPORT_ISSUE_TEXT.description_ignored),
    ).toBeDefined();
    expect(r.out).toMatch(/Probelauf: nichts geschrieben/);
    expect(r.out + r.err).not.toContain('Geheime Beschreibung');
    expectNoLeak(r);
  });

  it('checks an import into an existing tenant without touching the database', async () => {
    const r = await run(['--dir', DIR, '--tenant', EXISTING_ID]);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['readFolder']);
    expect(r.out).toMatch(/Probelauf: nichts geschrieben/);
    expectNoLeak(r);
  });

  it('reports a missing restaurant.csv when it would create a restaurant', async () => {
    const r = await run(DRY, {
      readFolder: async () => folder({ 'restaurant.csv': { kind: 'missing' } }),
    });
    expect(r.code).toBe(1);
    expect(lineWith(r.out, 'restaurant.csv', TENANT_SHEET_ISSUE_TEXT.file_missing)).toBeDefined();
    expect(r.out).toMatch(/Nichts angelegt/);
  });
});

describe('runOnboard — folder', () => {
  it('stops when the folder is missing, without naming its path', async () => {
    const r = await run(APPLY, { readFolder: async () => ({ kind: 'dir_missing' }) });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual(['readFolder']);
    expect(r.out + r.err).toMatch(/Ordner/);
    expect(r.out + r.err).not.toContain(DIR);
    expectNoLeak(r);
  });

  it('lists a file that is too large or unreadable in the grid and creates nothing', async () => {
    for (const entry of [{ kind: 'too_large' }, { kind: 'unreadable' }] as const) {
      for (const name of ['restaurant.csv', 'gerichte.csv'] as const) {
        const files: Partial<FolderFiles> = { [name]: entry };
        const r = await run(APPLY, { readFolder: async () => folder(files) });
        expect(r.code, `${name} ${entry.kind}`).toBe(1);
        expect(touchedDatabase(r)).toEqual([]);
        expect(lineWith(r.out, name), `${name} ${entry.kind}`).toBeDefined();
        expect(r.out).toMatch(/Nichts angelegt/);
        expectNoLeak(r);
      }
    }
  });
});

describe('runOnboard — arguments', () => {
  it('answers a wrong call with the usage and touches nothing', async () => {
    for (const argv of [
      [],
      [...APPLY, '--force'],
      ['--dir', DIR, '--invite'],
      [...APPLY, '--name', RESTAURANT_NAME],
    ]) {
      const r = await run(argv);
      expect(r.code).toBe(2);
      expect(r.err).toContain('Aufruf:');
      expect(r.steps).toEqual([]);
      expectNoLeak(r);
    }
  });

  it('names --tenant but never its value when it is no UUID', async () => {
    const r = await run(['--dir', DIR, '--tenant', 'geheim-keine-uuid', '--apply']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('--tenant');
    expect(r.err).not.toContain('geheim-keine-uuid');
    expect(r.steps).toEqual([]);
  });

  it('refuses a remote host before reading anything', async () => {
    const r = await run(APPLY, {}, { PGHOST: 'db.example.invalid' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
  });
});

describe('runOnboard — before creating', () => {
  it('stops on errors in the files with --apply and touches no database', async () => {
    const r = await run(INVITE, {
      readFolder: async () => folder({ 'gerichte.csv': ok(BROKEN_ITEMS) }),
    });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual(['readFolder']);
    expect(r.out).toMatch(/Nichts angelegt/);
    expectNoLeak(r);
  });

  it('refuses a test environment, where the runtime pool would fall back to test defaults', async () => {
    for (const env of [
      { ...ENV, VITEST: 'true' },
      { ...ENV, VITEST: '1' },
      { ...ENV, NODE_ENV: 'test' },
    ]) {
      const r = await run(APPLY, {}, env);
      expect(r.code).toBe(1);
      expect(r.steps).toEqual(['readFolder']);
      expect(r.err).toMatch(/Testumgebung/);
    }
  });

  it('stops before creating anything when the runtime environment is invalid', async () => {
    const own = await run(APPLY, {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLUVO_APP_PASSWORD)');
      },
    });
    expect(own.code).toBe(1);
    expect(own.err).toContain('FLUVO_APP_PASSWORD');
    expect(own.steps).toEqual(['readFolder', 'assertRuntimeEnv']);

    // Fremde Fehlertexte gehen nicht nach außen, nur Klasse und Code.
    const foreign = await run(APPLY, {
      assertRuntimeEnv: () => {
        throw new Error('geheim-beispiel steht im Text');
      },
    });
    expect(foreign.code).toBe(1);
    expect(foreign.err).not.toContain('geheim-beispiel');
    expect(foreign.steps).toEqual(['readFolder', 'assertRuntimeEnv']);
  });

  it('stops before creating anything when the runtime role cannot reach the database', async () => {
    const r = await run(APPLY, {
      pingRuntime: async () => {
        throw Object.assign(new Error('auth failed for fluvo_app'), { code: '28P01' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('28P01');
    expect(r.err).not.toContain('fluvo_app');
    expect(r.steps).toEqual(['readFolder', 'assertRuntimeEnv', 'pingRuntime']);
  });

  it('prints no tenant id when the connection cannot be opened', async () => {
    const r = await run(APPLY, {
      openConnection: async () => {
        throw new MaintenanceSetupError('Datenbank nicht erreichbar');
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('Datenbank nicht erreichbar');
    expect(r.out).not.toContain(TENANT_ID);
    expect(r.steps).toEqual(['readFolder', 'assertRuntimeEnv', 'pingRuntime', 'open']);
  });
});

describe('runOnboard — creating and importing', () => {
  it('creates the tenant, prints its id before closing, then imports exactly into it', async () => {
    const r = await run(APPLY);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'readFolder',
      'assertRuntimeEnv',
      'pingRuntime',
      'open',
      `createTenant:${TENANT_ID}`,
      'close',
      `importMenu:${TENANT_ID}`,
    ]);
    const idLine = indexOf(r, (e) => e.startsWith('out:') && e.includes(TENANT_ID));
    expect(idLine).toBeGreaterThan(indexOf(r, (e) => e.startsWith('createTenant:')));
    expect(idLine).toBeLessThan(indexOf(r, (e) => e === 'close'));
    expect(r.out).toMatch(new RegExp(`Tenant-ID\\s+${TENANT_ID}`));

    expect(r.created).toEqual([
      { name: RESTAURANT_NAME, timezone: 'Europe/Berlin', business_day_cutoff: '04:00' },
    ]);
    const files = menuFiles();
    expect(r.imports).toHaveLength(1);
    const [call] = r.imports;
    expect(call?.tenantId).toBe(TENANT_ID);
    expect(call?.options).toEqual({
      apply: true,
      sourceSha256: await menuImportSourceSha256(files),
    });
    expect(call === undefined ? undefined : countMenuImport(call.plan)).toEqual(TEMPLATE_COUNTS);

    expect(r.out).toMatch(/Gerichte\D{0,20}6\b/);
    expect(r.out).not.toContain('/einladung');
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });

  it('hashes only the four menu files, not restaurant.csv', async () => {
    const other = await run(APPLY, {
      readFolder: async () =>
        folder({
          'restaurant.csv': ok(
            restaurantCsv('Testlokal Anders (erfunden)', 'Europe/Vienna', '05:00'),
          ),
        }),
    });
    const base = await run(APPLY);
    expect(other.imports[0]?.options.sourceSha256).toBe(base.imports[0]?.options.sourceSha256);
  });

  it('invites the owner of exactly the new tenant after the import and prints the link on its own line', async () => {
    const r = await run(INVITE);
    expect(r.code).toBe(0);
    expect(r.steps.slice(-2)).toEqual([`importMenu:${TENANT_ID}`, 'createInvitation']);
    expect(r.invitations).toEqual([{ tenantId: TENANT_ID, purpose: 'owner_setup' }]);
    const linkLine = lineWith(r.out, `/einladung#t=${LINK_TOKEN}`);
    expect(linkLine).toBeDefined();
    expect(linkLine).not.toContain(TENANT_ID);
    expect(r.out.split(LINK_TOKEN)).toHaveLength(2);
    expectNoLeak(r, { link: true });
  });

  it('says plainly that nothing was created when the database refused', async () => {
    const r = await run(INVITE, {
      ...failingClose,
      createTenant: async () => {
        throw new FakeServerRejection(`duplicate ${RESTAURANT_NAME}`);
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/nicht angelegt/);
    expect(r.err).toContain('23505');
    expect(r.err).not.toMatch(/Ausgang unklar/);
    expect(r.out).not.toContain(TENANT_ID);
    expect(r.steps.some((s) => s.startsWith('importMenu'))).toBe(false);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });

  it('names the pre-assigned tenant id when the outcome of creating is unclear', async () => {
    const r = await run(INVITE, {
      createTenant: async () => {
        throw Object.assign(new Error(`connection lost ${RESTAURANT_NAME}`), {
          code: 'ECONNRESET',
        });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/Ausgang unklar/);
    expect(r.err).toContain(TENANT_ID);
    expect(r.err).toMatch(/nicht wiederholen/i);
    expect(r.err).toContain('ECONNRESET');
    // Ob es das Restaurant gibt, klärt der Lauf mit --tenant, ohne ein zweites anzulegen.
    expect(r.err).toContain(`--tenant ${TENANT_ID}`);
    expect(r.steps.some((s) => s.startsWith('importMenu'))).toBe(false);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });

  it('imports nothing when creating is refused as invalid input', async () => {
    const r = await run(INVITE, {
      createTenant: async () => ({ ok: false, error: 'invalid_input' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/nicht angelegt/);
    expect(r.steps.some((s) => s.startsWith('importMenu'))).toBe(false);
    expect(r.invitations).toEqual([]);
  });

  it('reports a failing close after the id and still imports', async () => {
    const r = await run(APPLY, failingClose);
    expect(r.code).toBe(0);
    expect(r.err).toContain('ECONNRESET');
    const idLine = indexOf(r, (e) => e.startsWith('out:') && e.includes(TENANT_ID));
    const closeHint = indexOf(r, (e) => e.startsWith('err:') && e.includes('ECONNRESET'));
    expect(idLine).toBeGreaterThanOrEqual(0);
    expect(idLine).toBeLessThan(closeHint);
    expect(r.imports.map((i) => i.tenantId)).toEqual([TENANT_ID]);
  });
});

describe('runOnboard — the import fails after creating', () => {
  it('names sheet, row and code of a refused step and how to finish with --tenant, without inviting', async () => {
    const r = await run(INVITE, {
      importMenu: async () => ({
        ok: false,
        error: 'name_taken',
        source: { sheet: 'gerichte.csv', row: 4 },
      }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TENANT_ID);
    expect(indexOf(r, (e) => e.startsWith('out:') && e.includes(TENANT_ID))).toBeLessThan(
      indexOf(r, (e) => e.startsWith('importMenu:')),
    );
    const refusal = lineWith(r.err, 'gerichte.csv', '4', 'name_taken');
    expect(refusal).toBeDefined();
    expect(r.err).toContain(`--tenant ${TENANT_ID}`);
    expect(r.err).toMatch(/zweites Restaurant/);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });

  it('says how to go on when the new menu is not empty or not found, without inviting', async () => {
    for (const error of ['menu_not_empty', 'menu_not_found'] as const) {
      const r = await run(INVITE, { importMenu: async () => ({ ok: false, error }) });
      expect(r.code, error).toBe(1);
      expect(r.out).toContain(TENANT_ID);
      expect(r.err).toContain(error);
      expect(r.err).toContain(`--tenant ${TENANT_ID}`);
      expect(r.err).toMatch(/zweites Restaurant/);
      expect(r.invitations).toEqual([]);
      expectNoLeak(r);
    }
  });

  it('calls an import that throws unclear and points to a second run with --tenant', async () => {
    const r = await run(INVITE, {
      importMenu: async () => {
        throw Object.assign(new Error(`timeout ${RESTAURANT_NAME}`), { code: '57014' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TENANT_ID);
    expect(r.err).toMatch(/unklar/i);
    // Ein frisch angelegtes Restaurant hat noch keinen Zugang zum Ansehen; der zweite Lauf klärt es selbst.
    expect(r.err).toContain('menu_not_empty');
    expect(r.err).toContain('POST /invitations');
    expect(r.err).toContain(`--tenant ${TENANT_ID}`);
    expect(r.err).toContain('57014');
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });
});

describe('runOnboard — the invitation fails after the import', () => {
  it('keeps id and counts on stdout when the invitation throws, and says how to catch up', async () => {
    const r = await run(INVITE, {
      createInvitation: async () => {
        throw Object.assign(new Error(`connect failed ${RESTAURANT_NAME}`), {
          code: 'ECONNREFUSED',
        });
      },
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).toMatch(/Gerichte\D{0,20}6\b/);
    expect(r.err).toMatch(/Einladung fehlgeschlagen/);
    expect(r.err).toContain('POST /invitations');
    expect(r.err).toContain('ECONNREFUSED');
    expect(r.out).not.toContain('/einladung');
    expectNoLeak(r);
  });

  it('keeps id and counts on stdout when the invitation is refused', async () => {
    const r = await run(INVITE, {
      createInvitation: async () => ({ ok: false, error: 'owner_exists' }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TENANT_ID);
    expect(r.out).toMatch(/Gerichte\D{0,20}6\b/);
    expect(r.err).toContain('owner_exists');
    expect(r.err).toContain('POST /invitations');
    expect(r.out).not.toContain('/einladung');
    expectNoLeak(r);
  });
});

describe('runOnboard — into an existing tenant', () => {
  const INTO = ['--dir', DIR, '--tenant', EXISTING_ID, '--apply'];

  it('imports into exactly the given tenant without creating one, after comparing it with restaurant.csv', async () => {
    const r = await run(INTO);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'readFolder',
      'assertRuntimeEnv',
      'pingRuntime',
      `readTenant:${EXISTING_ID}`,
      `importMenu:${EXISTING_ID}`,
    ]);
    expect(r.imports.map((i) => [i.tenantId, i.options.apply])).toEqual([[EXISTING_ID, true]]);
    expect(r.created).toEqual([]);
    expectNoLeak(r);
  });

  // Eine vertippte Tenant-ID soll nie Karte und Einladung in ein fremdes Restaurant lenken.
  it('imports and invites nothing when restaurant.csv does not match the given tenant', async () => {
    const otherName = 'Testlokal Fremd (erfunden)';
    for (const [actual, differing] of [
      [{ name: otherName, timezone: 'Europe/Berlin' }, 'Name'],
      [{ name: RESTAURANT_NAME, timezone: 'Europe/Vienna' }, 'Zeitzone'],
    ] as const) {
      const r = await run([...INTO, '--invite'], { readTenant: async () => actual });
      expect(r.code, differing).toBe(1);
      expect(r.err).toContain(differing);
      expect(r.err).toMatch(/nichts geändert/i);
      expect(r.err).not.toContain(otherName);
      expect(r.imports).toEqual([]);
      expect(r.invitations).toEqual([]);
      expectNoLeak(r);
    }
  });

  it('says plainly that there is no restaurant under an unknown tenant id', async () => {
    const r = await run([...INTO, '--invite'], { readTenant: async () => undefined });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/gibt es kein Restaurant/);
    expect(r.err).toMatch(/nichts geändert/i);
    expect(r.imports).toEqual([]);
    expect(r.invitations).toEqual([]);
  });

  // Nach unklarem Anlegen entscheidet dieser Lauf, ob neu gestartet werden darf: Ein Lesefehler darf deshalb nie
  // wie „gibt es nicht" aussehen, sonst entstünde ein zweites Restaurant.
  it('never takes a failing read for a missing restaurant', async () => {
    const r = await run([...INTO, '--invite'], {
      readTenant: async () => {
        throw new Error(`Connection terminated ${RESTAURANT_NAME}`);
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/unklar/i);
    expect(r.err).not.toMatch(/gibt es kein Restaurant/);
    expect(r.err).toMatch(/nicht ohne --tenant/);
    expect(r.err).toMatch(/nichts geändert/i);
    expect(r.imports).toEqual([]);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });

  it('takes a name for the same whether its umlauts are stored composed or decomposed', async () => {
    const composed = 'Testlokal Caf\u00e9 (erfunden)';
    const decomposed = 'Testlokal Cafe\u0301 (erfunden)';
    const r = await run(INTO, {
      readFolder: async () => folder({ 'restaurant.csv': ok(restaurantCsv(decomposed)) }),
      readTenant: async () => ({ name: composed, timezone: 'Europe/Berlin' }),
    });
    expect(r.code).toBe(0);
    expect(r.imports.map((i) => i.tenantId)).toEqual([EXISTING_ID]);
  });

  it('does not call a refilled menu imported when the tenant existed before', async () => {
    const r = await run(INTO, {
      importMenu: async () => {
        throw Object.assign(new Error('timeout'), { code: '57014' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/unklar/i);
    expect(r.err).not.toMatch(/vollständig importiert/);
    expect(r.err).not.toMatch(/zweites Restaurant/);
  });

  it('needs a valid restaurant.csv also for an existing tenant', async () => {
    for (const file of [{ kind: 'missing' } as const, ok(BROKEN_RESTAURANT)]) {
      const r = await run(INTO, { readFolder: async () => folder({ 'restaurant.csv': file }) });
      expect(r.code).toBe(1);
      expect(r.steps).toEqual(['readFolder']);
      expect(lineWith(r.out, 'restaurant.csv')).toBeDefined();
      expect(r.out).toMatch(/Nichts geändert/);
    }
  });

  it('invites the owner of the given tenant after the import', async () => {
    const r = await run([...INTO, '--invite']);
    expect(r.code).toBe(0);
    expect(r.invitations).toEqual([{ tenantId: EXISTING_ID, purpose: 'owner_setup' }]);
  });

  it('says nothing was changed when the menu is not empty, without asking to repeat', async () => {
    const r = await run([...INTO, '--invite'], {
      importMenu: async () => ({ ok: false, error: 'menu_not_empty' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/nichts geändert/i);
    expect(r.err).not.toContain('--tenant');
    expect(r.err).not.toMatch(/zweites Restaurant/);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });
});

describe('runOnboard — output', () => {
  it('never prints the restaurant name, the folder or a cell value in any outcome', async () => {
    const outcomes = await Promise.all([
      run(DRY),
      run(INVITE),
      run(DRY, {
        readFolder: async () =>
          folder({
            'restaurant.csv': ok(restaurantCsv(`${RESTAURANT_NAME}\u0007`)),
            'gerichte.csv': ok(BROKEN_ITEMS),
          }),
      }),
    ]);
    for (const r of outcomes) expectNoLeak(r, { link: true });
    expect(outcomes[1]?.out.split('\n').filter((l) => l.includes(LINK_TOKEN))).toHaveLength(1);
  });

  it('plans a small comma separated menu without BOM and without the optional files', async () => {
    const commaCategories = bytesOf(
      'Reihenfolge,Kategorie,Größe 1,Größe 2,Größe 3,Größe 4\n1,Testkategorie,,,,\n',
    );
    const commaItems = bytesOf(
      'Kategorie,Nr.,Name,Beschreibung,Preis Größe 1,Preis Größe 2,Preis Größe 3,Preis Größe 4,Allergene,Steuersatz,Zutaten,Ausgleich,Pflichtauswahl,Extras-Gruppe\n' +
        'Testkategorie,1,Testgericht,,"5,00",,,,keine,7 %,,,,\n',
    );
    const r = await run(DRY, {
      readFolder: async () =>
        folder({
          'kategorien.csv': ok(commaCategories),
          'gerichte.csv': ok(commaItems),
          'extras.csv': { kind: 'missing' },
          'pflichtauswahl.csv': { kind: 'missing' },
        }),
    });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Gerichte\D{0,20}1\b/);
    expect(r.out).not.toContain('Testgericht');
  });
});
