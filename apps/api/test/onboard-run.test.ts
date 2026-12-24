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
import { readCustomerFolderStream, type CustomerStream } from '../ops/customer-folder-stream.js';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import {
  bytesOf,
  itemsWith,
  menuFiles,
  NO_WAIT,
  RESTAURANT_NAME,
  restaurantCsv,
  restaurantCsvWithContact,
  TEST_CONTACT,
  TEMPLATE_COUNTS,
} from './helpers/onboard-folder.js';
import { searchableFor } from './helpers/control-values.js';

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
  ...Object.values(TEST_CONTACT),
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
      'lieferzonen.csv': { kind: 'missing' },
      'oeffnungszeiten.csv': { kind: 'missing' },
      ...overrides,
    },
  };
}

// Derselbe Ordner, wie ihn der Leser aus der Zeile von `pnpm onboard:pack` liefert.
function streamOf(source: Folder): CustomerStream {
  if (source.kind !== 'ok') throw new Error('Testaufbau: Ordner fehlt');
  return { kind: 'ok', files: source.files };
}

// Die Zeile, wie `pnpm onboard:pack` sie aus diesem Ordner schreibt; fehlende Dateien fehlen in ihr.
function packedLine(source: Folder): string {
  if (source.kind !== 'ok') throw new Error('Testaufbau: Ordner fehlt');
  const files = Object.entries(source.files).flatMap(([name, file]) =>
    file.kind === 'ok' ? [[name, Buffer.from(file.bytes).toString('base64')] as const] : [],
  );
  return JSON.stringify({ v: 1, files: Object.fromEntries(files) });
}

async function* stdinOf(...parts: string[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield bytesOf(part);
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

type ImportContact = Parameters<OnboardPorts['importMenu']>[4];

interface ImportCall {
  readonly tenantId: string;
  readonly plan: MenuImportPlan;
  readonly options: ImportMenuOptions;
  readonly contact: ImportContact;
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
  // Wie oft eine frische ID vergeben wurde.
  readonly newIds: number;
}

const DB_PORTS = [
  'readTenant',
  'assertRuntimeEnv',
  'pingRuntime',
  'open',
  'createTenant',
  'close',
  'importMenu',
  'menuIsEmpty',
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
    readStream: async () => streamOf(folder()),
    stdinIsInteractive: () => false,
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
      delivery: { zones: 0, zones_without_time: 0, open_days: 0, windows: 0 },
    }),
    // Nur `--owner-reset` liest den Inhaber; diese Läufe nie.
    readOwnerAccess: async () => ({ owner_ids: [], is_test: false, sign_in_locked: false }),
    menuIsEmpty: async () => false,
    findSameTenants: async () => [],
    ...overrides,
  };

  // Jeder Port meldet sich im Protokoll, bevor er arbeitet, auch ein im Test ersetzter.
  const ports: OnboardPorts = {
    readFolder: (dir) => {
      log.push('readFolder');
      folders.push(dir);
      return fake.readFolder(dir);
    },
    readStream: () => {
      log.push('readStream');
      return fake.readStream();
    },
    // Nur eine Frage an den Prozess, kein Lesen; deshalb nicht im Protokoll.
    stdinIsInteractive: () => fake.stdinIsInteractive(),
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
    importMenu: (tenantId, plan, deps, options, contact, deliverySetup, transferPhone) => {
      log.push(`importMenu:${tenantId}`);
      imports.push({ tenantId, plan, options, contact });
      return fake.importMenu(tenantId, plan, deps, options, contact, deliverySetup, transferPhone);
    },
    readOwnerAccess: (tenantId, deps) => fake.readOwnerAccess(tenantId, deps),
    menuIsEmpty: (tenantId) => {
      log.push(`menuIsEmpty:${tenantId}`);
      return fake.menuIsEmpty(tenantId);
    },
    // Liest nur über die schon offene Wartungsverbindung; in Reihenfolge geprüft wird es eigens.
    findSameTenants: (client, tenant) => fake.findSameTenants(client, tenant),
  };

  const deps = freshDeps();
  let newIds = 0;
  const countedDeps = {
    ...deps,
    newId: () => {
      newIds += 1;
      return deps.newId();
    },
  };
  const code = await runOnboard(argv, env, ports, countedDeps, {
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
    newIds,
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

// Im Betreiber-Container gibt es `pnpm onboard` nicht; dort läuft der Befehl über einen langen Aufruf (ssh, docker
// compose, node). Ein Hinweis zum Weitermachen nach `--stdin` nennt deshalb keinen Befehl, sondern die Schalter, und
// verweist auf denselben Aufruf mit frisch gepackter Zeile.
function expectStdinHints(err: string, label: string): void {
  expect(err, label).not.toMatch(/pnpm (--silent )?onboard --/);
  const hints = err.split('\n').filter((line) => line.includes('--stdin --tenant'));
  expect(hints.length, label).toBeGreaterThan(0);
  for (const line of hints) {
    expect(line, label).toContain('derselbe Aufruf wie eben');
    expect(line, label).toContain(
      'frisch gepackter Zeile aus „pnpm --silent onboard:pack“ per Leitung, aber hinten statt der bisherigen Schalter genau: --stdin --tenant',
    );
  }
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
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLOVU_APP_PASSWORD)');
      },
    });
    expect(own.code).toBe(1);
    expect(own.err).toContain('FLOVU_APP_PASSWORD');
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
      {
        name: RESTAURANT_NAME,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+493023125919',
      },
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
    // Ein frisch angelegtes Restaurant hat noch keinen Zugang zum Ansehen; der zweite Lauf klärt es selbst, und die
    // Einladung stellt der Befehl mit --invite aus.
    expect(r.err).toContain('menu_not_empty');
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
    // Ein Wurf lässt offen, ob die Einladung entstanden ist; die Meldung nennt deshalb keinen sicheren Fehlschlag.
    expect(r.err).toMatch(/unklar/i);
    expect(r.err).not.toMatch(/fehlgeschlagen/);
    expect(r.err).toMatch(/Link/);
    // Die Einladung allein holt der Befehl mit --invite nach; ein zweiter Lauf mit --apply legte ein zweites
    // Restaurant an.
    expect(r.err).toContain(`--tenant ${TENANT_ID} --invite`);
    expect(r.err).toMatch(/--apply/);
    expect(r.err).toMatch(/nicht wiederholen/);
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
    expect(r.out).not.toContain('/einladung');
    expectNoLeak(r);
  });
});

describe('runOnboard — the invitation is refused after the import', () => {
  it('points to inviting alone with --tenant and --invite when the refusal is not owner_exists', async () => {
    const r = await run(INVITE, {
      createInvitation: async () => ({ ok: false, error: 'not_found' }),
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain(TENANT_ID);
    expect(r.err).toMatch(/Einladung fehlgeschlagen/);
    expect(r.err).toContain('not_found');
    expect(r.err).toContain(`--tenant ${TENANT_ID} --invite`);
    expect(r.err).toMatch(/nicht wiederholen/);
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

  // Ist die Karte schon vollständig, fehlt oft nur die Einladung; die stellt der Befehl mit --invite allein aus.
  it('says nothing was changed when the menu is not empty and points to inviting alone', async () => {
    const r = await run([...INTO, '--invite'], {
      importMenu: async () => ({ ok: false, error: 'menu_not_empty' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/nichts geändert/i);
    expect(r.err).toContain(`--tenant ${EXISTING_ID} --invite`);
    expect(r.err).not.toMatch(/zweites Restaurant/);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });
});

describe('runOnboard — address and phone of the restaurant', () => {
  const withContact = (): Folder => folder({ 'restaurant.csv': ok(restaurantCsvWithContact()) });

  it('says in the dry run only whether address and phone are given, never their values', async () => {
    const given = await run(DRY, { readFolder: async () => withContact() });
    expect(given.code).toBe(0);
    expect(given.steps).toEqual(['readFolder']);
    const line = lineWith(given.out, 'Adresse', 'angegeben');
    expect(line).toBeDefined();
    expect(line).not.toMatch(/nicht angegeben/);
    expectNoLeak(given);

    const none = await run(DRY);
    expect(none.code).toBe(0);
    expect(lineWith(none.out, 'Adresse', 'nicht angegeben')).toBeDefined();
  });

  it('hands address and phone to the import of a new restaurant', async () => {
    const r = await run(APPLY, { readFolder: async () => withContact() });
    expect(r.code).toBe(0);
    expect(r.imports.map((i) => [i.tenantId, i.contact])).toEqual([[TENANT_ID, TEST_CONTACT]]);
    expectNoLeak(r);
  });

  it('hands an empty contact cell to the import as not set', async () => {
    const r = await run(APPLY, {
      readFolder: async () =>
        folder({
          'restaurant.csv': ok(
            restaurantCsvWithContact({ ...TEST_CONTACT, postal_code: '', city: '  ' }),
          ),
        }),
    });
    expect(r.code).toBe(0);
    expect(r.imports.map((i) => i.contact)).toEqual([
      { ...TEST_CONTACT, postal_code: null, city: null },
    ]);
  });

  it('hands no contact to the import when restaurant.csv has none', async () => {
    const r = await run(APPLY);
    expect(r.code).toBe(0);
    expect(r.imports).toHaveLength(1);
    expect(r.imports[0]?.contact).toBeUndefined();
  });

  it('hands address and phone also to an import into an existing tenant, compared by name and zone only', async () => {
    const r = await run(['--dir', DIR, '--tenant', EXISTING_ID, '--apply'], {
      readFolder: async () => withContact(),
    });
    expect(r.code).toBe(0);
    expect(r.imports.map((i) => [i.tenantId, i.contact])).toEqual([[EXISTING_ID, TEST_CONTACT]]);
    expectNoLeak(r);
  });

  it('lists an invalid phone in the grid without its value and creates nothing', async () => {
    const r = await run(APPLY, {
      readFolder: async () =>
        folder({
          'restaurant.csv': ok(
            restaurantCsvWithContact({ ...TEST_CONTACT, phone: '+49 30 23125 GEHEIM' }),
          ),
        }),
    });
    expect(r.code).toBe(1);
    expect(touchedDatabase(r)).toEqual([]);
    expect(
      lineWith(r.out, 'restaurant.csv', '2', 'Telefon', TENANT_SHEET_ISSUE_TEXT.value_invalid),
    ).toBeDefined();
    expect(r.out).toMatch(/Nichts angelegt/);
    expect(r.out + r.err).not.toContain('GEHEIM');
    expect(searchableFor(r.out + r.err, '23125')).not.toContain('23125');
    expectNoLeak(r);
  });
});

describe('runOnboard — inviting into an existing tenant', () => {
  const INVITE_ONLY = ['--dir', DIR, '--tenant', EXISTING_ID, '--invite'];

  it('checks restaurant.csv, compares the tenant, makes sure its menu is filled, then invites its owner', async () => {
    const r = await run(INVITE_ONLY);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'readFolder',
      'assertRuntimeEnv',
      'pingRuntime',
      `readTenant:${EXISTING_ID}`,
      `menuIsEmpty:${EXISTING_ID}`,
      'createInvitation',
    ]);
    expect(r.invitations).toEqual([{ tenantId: EXISTING_ID, purpose: 'owner_setup' }]);
    expect(r.imports).toEqual([]);
    expect(r.created).toEqual([]);
    expect(r.newIds).toBe(0);
    expect(lineWith(r.out, `/einladung#t=${LINK_TOKEN}`)).toBeDefined();
    expect(r.out.split(LINK_TOKEN)).toHaveLength(2);
    expectNoLeak(r, { link: true });
  });

  it('ignores the menu files, also broken, missing, too large or unreadable ones', async () => {
    const variants: readonly Partial<FolderFiles>[] = [
      { 'gerichte.csv': ok(BROKEN_ITEMS) },
      { 'kategorien.csv': { kind: 'missing' } },
      { 'gerichte.csv': { kind: 'too_large' } },
      { 'extras.csv': { kind: 'unreadable' } },
    ];
    for (const files of variants) {
      const r = await run(INVITE_ONLY, { readFolder: async () => folder(files) });
      const label = Object.keys(files).join();
      expect(r.code, label).toBe(0);
      expect(r.invitations, label).toEqual([{ tenantId: EXISTING_ID, purpose: 'owner_setup' }]);
      expect(r.out + r.err, label).not.toMatch(/gerichte\.csv|kategorien\.csv|extras\.csv/);
      expectNoLeak(r, { link: true });
    }
  });

  it('says that it sets no transfer phone, without naming it', async () => {
    const r = await run(INVITE_ONLY);
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      'Hinweis: Die Durchstellnummer aus restaurant.csv setzt dieser Lauf nicht',
    );
    expect(searchableFor(r.out + r.err, '23125')).not.toContain('23125');
    expect(r.out + r.err).not.toMatch(/\+49\d/);
  });

  it('writes no address or phone, even when restaurant.csv carries them', async () => {
    const r = await run(INVITE_ONLY, {
      readFolder: async () => folder({ 'restaurant.csv': ok(restaurantCsvWithContact()) }),
    });
    expect(r.code).toBe(0);
    expect(r.imports).toEqual([]);
    expect(r.steps.some((s) => s === 'open' || s.startsWith('createTenant'))).toBe(false);
    expectNoLeak(r, { link: true });
  });

  it('needs a valid restaurant.csv and touches no database without one', async () => {
    const files: readonly FileEntry[] = [
      { kind: 'missing' },
      { kind: 'too_large' },
      { kind: 'unreadable' },
      ok(BROKEN_RESTAURANT),
      ok(restaurantCsvWithContact({ ...TEST_CONTACT, phone: 'keine Nummer' })),
    ];
    for (const file of files) {
      const r = await run(INVITE_ONLY, {
        readFolder: async () => folder({ 'restaurant.csv': file }),
      });
      expect(r.code, file.kind).toBe(1);
      expect(r.steps, file.kind).toEqual(['readFolder']);
      expect(lineWith(r.out, 'restaurant.csv'), file.kind).toBeDefined();
      expect(r.out).toMatch(/Nichts geändert/);
      expect(r.invitations).toEqual([]);
      expectNoLeak(r);
    }
  });

  it('refuses a test environment and an unusable runtime role as --apply does', async () => {
    const testEnv = await run(INVITE_ONLY, {}, { ...ENV, VITEST: 'true' });
    expect(testEnv.code).toBe(1);
    expect(testEnv.steps).toEqual(['readFolder']);
    expect(testEnv.err).toMatch(/Testumgebung/);

    const badEnv = await run(INVITE_ONLY, {
      assertRuntimeEnv: () => {
        throw new MaintenanceSetupError('Laufzeit-Umgebung ungueltig (pruefe: FLOVU_APP_PASSWORD)');
      },
    });
    expect(badEnv.code).toBe(1);
    expect(badEnv.err).toContain('FLOVU_APP_PASSWORD');
    expect(badEnv.steps).toEqual(['readFolder', 'assertRuntimeEnv']);

    const noPing = await run(INVITE_ONLY, {
      pingRuntime: async () => {
        throw Object.assign(new Error('auth failed for fluvo_app'), { code: '28P01' });
      },
    });
    expect(noPing.code).toBe(1);
    expect(noPing.err).toContain('28P01');
    expect(noPing.steps).toEqual(['readFolder', 'assertRuntimeEnv', 'pingRuntime']);
  });

  // Eine vertippte Tenant-ID soll nie eine Einladung in ein fremdes Restaurant lenken.
  it('invites nobody when restaurant.csv does not match the given tenant', async () => {
    const otherName = 'Testlokal Fremd (erfunden)';
    for (const [actual, differing] of [
      [{ name: otherName, timezone: 'Europe/Berlin' }, 'Name'],
      [{ name: RESTAURANT_NAME, timezone: 'Europe/Vienna' }, 'Zeitzone'],
    ] as const) {
      const r = await run(INVITE_ONLY, { readTenant: async () => actual });
      expect(r.code, differing).toBe(1);
      expect(r.err).toContain(differing);
      expect(r.err).toMatch(/nichts geändert/i);
      expect(r.err).not.toContain(otherName);
      expect(r.steps.some((s) => s.startsWith('menuIsEmpty'))).toBe(false);
      expect(r.invitations).toEqual([]);
      expectNoLeak(r);
    }
  });

  it('invites nobody when there is no restaurant under the tenant id', async () => {
    const r = await run(INVITE_ONLY, { readTenant: async () => undefined });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/gibt es kein Restaurant/);
    expect(r.steps.some((s) => s.startsWith('menuIsEmpty'))).toBe(false);
    expect(r.invitations).toEqual([]);
  });

  it('never takes a failing read for a missing restaurant when inviting', async () => {
    const r = await run(INVITE_ONLY, {
      readTenant: async () => {
        throw new Error(`Connection terminated ${RESTAURANT_NAME}`);
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/unklar/i);
    expect(r.err).not.toMatch(/gibt es kein Restaurant/);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });

  // Eine Einladung in ein Restaurant ohne Karte führte den Inhaber in einen leeren Betrieb; erst kommt die Karte.
  it('invites nobody into a restaurant whose menu is empty and says to import it with --apply first', async () => {
    const r = await run(INVITE_ONLY, { menuIsEmpty: async () => true });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/Karte/);
    expect(r.err).toMatch(/leer/);
    expect(r.err).toContain('--apply');
    expect(r.invitations).toEqual([]);
    expect(r.imports).toEqual([]);
    expect(r.out).not.toContain('/einladung');
    expectNoLeak(r);
  });

  it('calls it unclear and invites nobody when the menu cannot be checked', async () => {
    const r = await run(INVITE_ONLY, {
      menuIsEmpty: async () => {
        throw Object.assign(new Error(`timeout ${RESTAURANT_NAME}`), { code: '57014' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/unklar/i);
    expect(r.err).toContain('57014');
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });

  // Je Restaurant gibt es genau einen Inhaber; eine zweite Erst-Einladung stellt der Kern nicht aus.
  it('says plainly that there already is an owner or an open invitation, and prints no link', async () => {
    const r = await run(INVITE_ONLY, {
      createInvitation: async () => ({ ok: false, error: 'owner_exists' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('owner_exists');
    expect(r.err).toMatch(/Inhaber/);
    expect(r.err).toMatch(/offene Einladung/);
    expect(r.err).toMatch(/keine zweite/i);
    expect(r.out).not.toContain('/einladung');
    expectNoLeak(r);
  });

  it('prints no link when the invitation fails', async () => {
    const thrown = await run(INVITE_ONLY, {
      createInvitation: async () => {
        throw Object.assign(new Error(`connect failed ${RESTAURANT_NAME}`), {
          code: 'ECONNREFUSED',
        });
      },
    });
    expect(thrown.code).toBe(1);
    expect(thrown.steps.at(-1)).toBe('createInvitation');
    expect(thrown.err).toContain('ECONNREFUSED');
    expect(thrown.out).not.toContain('/einladung');
    expectNoLeak(thrown);

    const refused = await run(INVITE_ONLY, {
      createInvitation: async () => ({ ok: false, error: 'not_found' }),
    });
    expect(refused.code).toBe(1);
    expect(refused.steps.at(-1)).toBe('createInvitation');
    expect(refused.err).toContain('not_found');
    expect(refused.out).not.toContain('/einladung');
  });

  it('checks whether the menu is empty only when inviting alone', async () => {
    const inviting = await run(INVITE_ONLY);
    expect(inviting.steps).toContain(`menuIsEmpty:${EXISTING_ID}`);
    for (const argv of [
      DRY,
      APPLY,
      INVITE,
      ['--dir', DIR, '--tenant', EXISTING_ID],
      ['--dir', DIR, '--tenant', EXISTING_ID, '--apply'],
      ['--dir', DIR, '--tenant', EXISTING_ID, '--apply', '--invite'],
    ]) {
      const r = await run(argv);
      expect(r.code, argv.join(' ')).toBe(0);
      expect(
        r.steps.some((s) => s.startsWith('menuIsEmpty')),
        argv.join(' '),
      ).toBe(false);
    }
  });
});

describe('runOnboard — a lost invitation link', () => {
  // Wirft das Ausstellen, kann die Einladung trotzdem entstanden sein; ihr Link ist dann verloren. Die Meldung darf
  // das nicht als erledigt darstellen.
  it('does not call an unclear invitation done', async () => {
    const r = await run(['--dir', DIR, '--tenant', EXISTING_ID, '--invite'], {
      createInvitation: async () => {
        throw Object.assign(new Error('connection lost'), { code: 'ECONNRESET' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/unklar/i);
    expect(r.err).toMatch(/Link/);
    expect(r.err).toMatch(/verloren/);
    // Der Inhaber kann schon vor diesem Lauf eingeladen worden sein; dann gilt sein Link weiter.
    expect(r.err).toMatch(/Stammt seine Einladung aus dem Lauf eben/);
    expect(r.err).toMatch(/sonst gilt der Link/);
    expect(r.out).not.toContain('/einladung');
  });

  it('prints the user id of the owner under the link, for a later new link', async () => {
    const r = await run(['--dir', DIR, '--tenant', EXISTING_ID, '--invite']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(new RegExp(`Nutzer-ID\\s+${USER_ID}`));
  });

  it('says that inviting alone does not set address and phone from the file', async () => {
    const r = await run(['--dir', DIR, '--tenant', EXISTING_ID, '--invite'], {
      readFolder: async () => folder({ 'restaurant.csv': ok(restaurantCsvWithContact()) }),
    });
    expect(r.code).toBe(0);
    expect(lineWith(r.out, 'Hinweis', 'Adresse', 'leere Karte')).toBeDefined();
    expect(r.imports).toEqual([]);
    expectNoLeak(r, { link: true });

    const without = await run(['--dir', DIR, '--tenant', EXISTING_ID, '--invite']);
    expect(lineWith(without.out, 'Hinweis', 'Adresse')).toBeUndefined();
  });

  // Die Nutzer-ID kennt nur, wer den Link bekommen hat; der Weg zum neuen Link braucht sie deshalb nicht.
  it('names a way to a new link that needs no user id when a second invitation is refused', async () => {
    const r = await run(['--dir', DIR, '--tenant', EXISTING_ID, '--invite'], {
      createInvitation: async () => ({ ok: false, error: 'owner_exists' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain(`--tenant ${EXISTING_ID} --owner-reset`);
    expect(r.err).not.toMatch(/Nutzer-ID/);
    expect(r.err).not.toContain(USER_ID);
  });

  // Lehnt der Kern ab, ist sicher nichts entstanden; das ist kein unklarer Ausgang.
  it('calls a refusal of the invitation plain, not unclear', async () => {
    const r = await run(['--dir', DIR, '--tenant', EXISTING_ID, '--invite'], {
      createInvitation: async () => ({ ok: false, error: 'not_found' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('not_found');
    expect(r.err).toMatch(/nichts geändert/i);
    expect(r.err).not.toMatch(/unklar/i);
    expect(r.err).not.toMatch(/verloren/);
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

  it('never prints address or phone in any outcome', async () => {
    const withContact = async (): Promise<Folder> =>
      folder({ 'restaurant.csv': ok(restaurantCsvWithContact()) });
    const outcomes = await Promise.all([
      run(DRY, { readFolder: withContact }),
      run(INVITE, { readFolder: withContact }),
      run(['--dir', DIR, '--tenant', EXISTING_ID, '--apply'], { readFolder: withContact }),
      run(['--dir', DIR, '--tenant', EXISTING_ID, '--invite'], { readFolder: withContact }),
      run(INVITE, {
        readFolder: withContact,
        importMenu: async () => ({ ok: false, error: 'menu_not_empty' }),
      }),
      run(INVITE, {
        readFolder: withContact,
        importMenu: async () => {
          throw Object.assign(new Error(`timeout ${TEST_CONTACT.street_line}`), { code: '57014' });
        },
      }),
      run(DRY, {
        readFolder: async () =>
          folder({
            'restaurant.csv': ok(
              restaurantCsvWithContact({
                ...TEST_CONTACT,
                street_line: `${TEST_CONTACT.street_line}\u0007`,
              }),
            ),
          }),
      }),
    ]);
    for (const r of outcomes) expectNoLeak(r, { link: true });
    expect(outcomes.map((r) => r.code)).toEqual([0, 0, 0, 0, 1, 1, 1]);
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

// Im Betreiber-Container der Server-Aufstellung arbeitet das Skript gegen den Rechner `db`.
describe('runOnboard inside the server container', () => {
  it('runs against the host db when the server-container context is set', async () => {
    const r = await run(DRY, {}, { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' });
    expect(r.code).toBe(0);
    expect(r.steps).not.toEqual([]);
  });

  it('refuses an unknown context before touching anything and names only the variable', async () => {
    const r = await run(DRY, {}, { PGHOST: 'localhost', FLOVU_OPS_CONTEXT: 'server-erfunden' });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual([]);
    expect(r.err).toContain('FLOVU_OPS_CONTEXT');
    expect(r.err).not.toContain('server-erfunden');
  });
});

// Mit `--stdin` kommt der Ordner als eine Zeile aus `pnpm onboard:pack` (ADR 0057); auf dem Server liegt so nie eine
// Datei. Danach läuft alles wie mit `--dir`: dieselbe Prüfung, derselbe Probelauf, dasselbe Schreiben.
describe('runOnboard — the folder from stdin', () => {
  const STREAM_PROBLEMS = ['empty', 'no_input', 'read_failed', 'too_large', 'malformed'] as const;
  const STDIN_DRY = ['--stdin'];
  const STDIN_APPLY = ['--stdin', '--apply'];
  const STDIN_INVITE = ['--stdin', '--apply', '--invite'];

  it('reads the folder from stdin instead of from disk and gives the same dry run', async () => {
    const fromDir = await run(DRY);
    const fromStdin = await run(STDIN_DRY);
    expect(fromStdin.code).toBe(0);
    expect(fromStdin.steps).toEqual(['readStream']);
    expect(fromStdin.folders).toEqual([]);
    expect(fromStdin.out).toBe(fromDir.out);
    expect(fromStdin.err).toBe(fromDir.err);
    expectNoLeak(fromStdin);
  });

  it('creates, imports and invites exactly as from a folder, with the same source hash', async () => {
    const fromDir = await run(INVITE);
    const fromStdin = await run(STDIN_INVITE);
    expect(fromStdin.code).toBe(0);
    expect(fromStdin.steps).toEqual(
      fromDir.steps.map((s) => (s === 'readFolder' ? 'readStream' : s)),
    );
    expect(fromStdin.out).toBe(fromDir.out);
    expect(fromStdin.imports).toEqual(fromDir.imports);
    expect(fromStdin.created).toEqual(fromDir.created);
    expectNoLeak(fromStdin, { link: true });
  });

  it('takes the real line of the packer with BOM and CRLF and imports what the folder holds', async () => {
    const source = folder({ 'restaurant.csv': ok(restaurantCsvWithContact()) });
    const fromDir = await run(APPLY, { readFolder: async () => source });
    const fromStdin = await run(STDIN_APPLY, {
      readStream: () =>
        readCustomerFolderStream(stdinOf('\uFEFF', packedLine(source), '\r\n'), NO_WAIT),
    });
    expect(fromStdin.code).toBe(0);
    expect(fromStdin.imports).toEqual(fromDir.imports);
    expect(fromStdin.imports[0]?.options.sourceSha256).toBe(
      await menuImportSourceSha256(menuFiles()),
    );
    expect(fromStdin.imports[0]?.contact).toEqual(fromDir.imports[0]?.contact);
  });

  it('reports a missing optional file as from a folder', async () => {
    const source = folder({ 'extras.csv': { kind: 'missing' } });
    const fromDir = await run(DRY, { readFolder: async () => source });
    const fromStdin = await run(STDIN_DRY, {
      readStream: () => readCustomerFolderStream(stdinOf(packedLine(source), '\n'), NO_WAIT),
    });
    expect(fromStdin.code).toBe(fromDir.code);
    expect(fromStdin.out).toBe(fromDir.out);
  });

  it('lists a file of the stream that is too large in the grid and creates nothing', async () => {
    const r = await run(STDIN_APPLY, {
      readStream: async () => streamOf(folder({ 'gerichte.csv': { kind: 'too_large' } })),
    });
    expect(r.code).toBe(1);
    expect(touchedDatabase(r)).toEqual([]);
    expect(lineWith(r.out, 'gerichte.csv', IMPORT_ISSUE_TEXT.file_too_large)).toBeDefined();
    expect(r.out).toMatch(/Nichts angelegt/);
  });

  it('invites alone into an existing tenant from stdin', async () => {
    const r = await run(['--stdin', '--tenant', EXISTING_ID, '--invite']);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual([
      'readStream',
      'assertRuntimeEnv',
      'pingRuntime',
      `readTenant:${EXISTING_ID}`,
      `menuIsEmpty:${EXISTING_ID}`,
      'createInvitation',
    ]);
    expect(r.out.split(LINK_TOKEN)).toHaveLength(2);
  });

  it('stops at once with a hint when stdin is a terminal instead of a pipe', async () => {
    const r = await run(STDIN_APPLY, { stdinIsInteractive: () => true });
    expect(r.code).toBe(2);
    expect(r.steps).toEqual([]);
    expect(r.out).toBe('');
    expect(r.err).toMatch(/Pipe/);
    expect(r.err).toContain('onboard:pack');
  });

  it('does not care about a terminal when the folder is named with --dir', async () => {
    const r = await run(DRY, { stdinIsInteractive: () => true });
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['readFolder']);
  });

  it('stops on a stream that does not pass, touches no database and creates nothing', async () => {
    for (const problem of STREAM_PROBLEMS) {
      const r = await run(STDIN_INVITE, { readStream: async () => ({ kind: 'invalid', problem }) });
      expect(r.code, problem).toBe(1);
      expect(r.steps, problem).toEqual(['readStream']);
      expect(r.err, problem).not.toBe('');
      expect(r.out, problem).not.toMatch(/Probelauf|Karte importiert/);
    }
  });

  it('tells the problems of a stream apart', async () => {
    const texts = await Promise.all(
      STREAM_PROBLEMS.map(
        async (problem) =>
          (await run(STDIN_DRY, { readStream: async () => ({ kind: 'invalid', problem }) })).err,
      ),
    );
    expect(new Set(texts).size).toBe(STREAM_PROBLEMS.length);
  });

  const streamError = async (problem: (typeof STREAM_PROBLEMS)[number]): Promise<string> =>
    (await run(STDIN_DRY, { readStream: async () => ({ kind: 'invalid', problem }) })).err;

  // Ohne `--silent` schreibt pnpm seine Kopfzeilen mit in die Leitung; die Zeile taugt dann nicht.
  it('reminds of pnpm --silent for the packer when the line does not pass', async () => {
    expect(await streamError('malformed')).toContain('pnpm --silent onboard:pack');
    expect(await streamError('malformed')).toMatch(/ohne --silent/);
  });

  // Über ssh ist stdin nie ein Terminal; ohne Leitung käme nie ein Byte.
  it('points to the missing pipe when nothing arrived in time', async () => {
    const text = await streamError('no_input');
    expect(text).toMatch(/Leitung/);
    expect(text).toContain('pnpm --silent onboard:pack');
    expect(text).toMatch(/Nichts geändert/);
  });

  it('says that stdin broke off and that nothing changed', async () => {
    const text = await streamError('read_failed');
    expect(text).toMatch(/stdin brach ab/);
    expect(text).toMatch(/Nichts geändert; neu packen und erneut übergeben/);
  });

  // Der Ordner liegt auf dem Server nicht; ein Hinweis auf `--dir` führte dort ins Leere.
  it('names the switches with --stdin, not --dir, in every hint on how to go on', async () => {
    const throwing = (): never => {
      throw Object.assign(new Error('timeout'), { code: '57014' });
    };
    const failures: readonly [readonly string[], Partial<OnboardPorts>][] = [
      [
        STDIN_INVITE,
        {
          importMenu: async () => ({
            ok: false,
            error: 'name_taken',
            source: { sheet: 'gerichte.csv', row: 4 },
          }),
        },
      ],
      [STDIN_INVITE, { createTenant: async () => throwing() }],
      [STDIN_INVITE, { importMenu: async () => throwing() }],
      [STDIN_INVITE, { createInvitation: async () => throwing() }],
      [STDIN_INVITE, { createInvitation: async () => ({ ok: false, error: 'not_found' }) }],
      [['--stdin', '--tenant', EXISTING_ID, '--invite'], { menuIsEmpty: async () => true }],
      [
        ['--stdin', '--tenant', EXISTING_ID, '--apply'],
        { importMenu: async () => ({ ok: false, error: 'menu_not_empty' }) },
      ],
    ];
    for (const [argv, overrides] of failures) {
      const r = await run(argv, overrides);
      expect(r.code, argv.join(' ')).toBe(1);
      expect(r.err, argv.join(' ')).toMatch(/Schalter genau: --stdin --tenant [0-9a-f-]{36}/);
      expect(r.err, argv.join(' ')).not.toContain('--dir');
      expectStdinHints(r.err, argv.join(' '));
    }
  });

  it('never prints anything of a broken stream', async () => {
    const marker = 'Geheimmarke7e57';
    for (const text of [
      marker,
      `{"v":1,"files":{"${marker}.csv":"QQ=="}}`,
      `{"v":1,"files":{"../${marker}.csv":"QQ=="}}`,
      `{"v":"${marker}","files":{}}`,
      `{"v":1,"files":{"gerichte.csv":"${marker}!"}}`,
      `{"v":1,"files":"${marker}"}`,
      `{"v":1,"files":{},"${marker}":1}`,
    ]) {
      const r = await run(STDIN_APPLY, {
        readStream: () => readCustomerFolderStream(stdinOf(text, '\n'), NO_WAIT),
      });
      expect(r.code, text).toBe(1);
      expect(r.out + r.err, text).not.toContain(marker);
      expect(r.out + r.err, text).not.toContain('QQ==');
      expect(touchedDatabase(r), text).toEqual([]);
    }
  });
});

// Reißt die Verbindung nach dem Anlegen ab, sieht der Betreiber die Tenant-ID nicht; ein zweiter Lauf legte ein Doppel
// an. Deshalb sieht `onboard` vor dem Anlegen nach, ob es ein Restaurant mit gleichem Namen und gleicher Zeitzone gibt.
describe('runOnboard — a restaurant of the same name exists', () => {
  const OTHER_ID = '7e57e57e-0000-4000-8000-0000000000e2';

  it('creates nothing, names only the existing tenant id and how to go on with --tenant', async () => {
    const r = await run(INVITE, { findSameTenants: async () => [EXISTING_ID] });
    expect(r.code).toBe(1);
    expect(r.created).toEqual([]);
    expect(r.imports).toEqual([]);
    expect(r.invitations).toEqual([]);
    expect(r.steps.some((step) => step.startsWith('createTenant'))).toBe(false);
    expect(r.steps).toContain('close');
    expect(r.out).not.toMatch(/Tenant-ID/);
    expect(r.err).toContain(EXISTING_ID);
    expect(r.err).toContain(`onboard --dir <Kunden-Ordner> --tenant ${EXISTING_ID} --apply`);
    expect(r.err).not.toContain(TENANT_ID);
    expect(r.out + r.err).not.toContain(RESTAURANT_NAME);
    expectNoLeak(r);
  });

  it('gives the hint with --stdin and the pipe when the folder came from stdin', async () => {
    const r = await run(['--stdin', '--apply'], { findSameTenants: async () => [EXISTING_ID] });
    expect(r.code).toBe(1);
    expect(r.created).toEqual([]);
    expect(r.err).toContain(`Schalter genau: --stdin --tenant ${EXISTING_ID} --apply`);
    expect(r.err).not.toContain('--dir');
    expectStdinHints(r.err, 'same name');
  });

  it('names every restaurant of the same name', async () => {
    const r = await run(APPLY, { findSameTenants: async () => [EXISTING_ID, OTHER_ID] });
    expect(r.code).toBe(1);
    expect(r.created).toEqual([]);
    expect(r.err).toContain(EXISTING_ID);
    expect(r.err).toContain(OTHER_ID);
  });

  it('looks on the maintenance connection of the creation, with name and time zone, before creating', async () => {
    const looked: { client: unknown; name: string; timezone: string; createdBefore: number }[] = [];
    const clients: unknown[] = [];
    let created = 0;
    const r = await run(APPLY, {
      findSameTenants: async (client, tenant) => {
        looked.push({
          client,
          name: tenant.name,
          timezone: tenant.timezone,
          createdBefore: created,
        });
        return [];
      },
      createTenant: async (client, tenantId) => {
        clients.push(client);
        created += 1;
        return { ok: true, tenantId, menuId: MENU_ID };
      },
    });
    expect(r.code).toBe(0);
    expect(looked).toEqual([
      { client: clients[0], name: RESTAURANT_NAME, timezone: 'Europe/Berlin', createdBefore: 0 },
    ]);
  });

  it('does not look when nothing is created: dry run and runs with --tenant', async () => {
    let looked = 0;
    const findSameTenants = async (): Promise<readonly string[]> => {
      looked += 1;
      return [EXISTING_ID];
    };
    for (const argv of [
      DRY,
      ['--stdin'],
      ['--dir', DIR, '--tenant', EXISTING_ID, '--apply'],
      ['--dir', DIR, '--tenant', EXISTING_ID, '--invite'],
    ]) {
      expect((await run(argv, { findSameTenants })).code, argv.join(' ')).toBe(0);
    }
    expect(looked).toBe(0);
  });

  it('creates nothing when looking fails, and says it is safe to run again', async () => {
    const r = await run(APPLY, {
      findSameTenants: async () => {
        throw Object.assign(new Error('timeout'), { code: '57014' });
      },
    });
    expect(r.code).toBe(1);
    expect(r.created).toEqual([]);
    expect(r.steps).toContain('close');
    expect(r.out).not.toMatch(/Tenant-ID/);
    expect(r.err).toMatch(/nichts angelegt/i);
    expect(r.err).not.toMatch(/Ausgang unklar/);
  });
});
