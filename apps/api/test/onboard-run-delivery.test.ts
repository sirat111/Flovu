import { describe, expect, it } from 'vitest';
import {
  countMenuImport,
  DELIVERY_SETUP_ISSUE_TEXT,
  IMPORT_ISSUE_TEXT,
  menuImportSourceSha256,
} from '@fluvo/schemas';
import type { ImportMenuOptions } from '@fluvo/core';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import {
  bytesOf,
  deliverySetupFiles,
  itemsWith,
  menuFiles,
  RESTAURANT_NAME,
  restaurantCsv,
} from './helpers/onboard-folder.js';

// `pnpm onboard` mit den zwei freiwilligen Dateien `lieferzonen.csv` und `oeffnungszeiten.csv`, ohne Datenbank und
// ohne Dateisystem: Ordner, Verbindung, Anlage, Import und Einladung werden am Rand ersetzt. Geprüft wird: Beide
// Dateien gehen durch dieselbe Prüfung wie die Karte, im selben Raster, bevor etwas angelegt wird; Zeitzone und
// Tagesgrenze dafür kommen aus restaurant.csv; mit `--apply` gehen die Pläne an denselben Schreibweg wie Karte und
// Kontakt, und lehnt der Kern sie ab, wird nichts eingerichtet und keine Einladung ausgestellt. Zelleninhalte gehen
// nie in eine Ausgabe. Erfundene Orte, Namen, Pfade und IDs.

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a2';
const EXISTING_ID = '7e57e57e-0000-4000-8000-0000000000e2';
const USER_ID = '7e57e57e-0000-4000-8000-0000000000b2';
const MENU_ID = '7e57e57e-0000-4000-8000-0000000000c2';
const LINK_TOKEN = 'tok-onboard-zonen-erfunden';
const DIR = 'C:/kunden/testlokal-zonenordner';
const ENV = { PGHOST: 'localhost' };

// Auffällige Zelleninhalte; keiner davon darf in einer Ausgabe stehen.
const CELL_SECRETS = [
  RESTAURANT_NAME,
  'zonenordner',
  'Geheimweiler',
  'GEHEIMPLZ',
  'Geheimbetrag',
  'Geheimdauer',
  'Geheimdorf',
  'Geheimtag',
  'Geheimzeit',
  // Orte der Vorlage.
  'Musterdorf',
  'Beispielhausen',
  'Probstadt',
];

type Folder = Awaited<ReturnType<OnboardPorts['readFolder']>>;
type FolderFiles = Extract<Folder, { kind: 'ok' }>['files'];
type FileEntry = FolderFiles['restaurant.csv'];
type DeliverySetup = Parameters<OnboardPorts['importMenu']>[5];
type WriteResult = Awaited<ReturnType<OnboardPorts['importMenu']>>;

const ok = (bytes: Uint8Array | undefined): FileEntry =>
  bytes === undefined ? { kind: 'missing' } : { kind: 'ok', bytes };

// Ein gültiger Ordner ohne die zwei freiwilligen Dateien; einzelne Dateien ersetzbar.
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

// Derselbe Ordner mit Lieferzonen und Öffnungszeiten der Vorlage.
function withSetup(overrides: Partial<FolderFiles> = {}): Folder {
  const setup = deliverySetupFiles();
  return folder({
    'lieferzonen.csv': ok(setup['lieferzonen.csv']),
    'oeffnungszeiten.csv': ok(setup['oeffnungszeiten.csv']),
    ...overrides,
  });
}

const csv = (header: string, rows: readonly string[]): Uint8Array =>
  bytesOf(`${[header, ...rows].join('\r\n')}\r\n`);
const zonesCsv = (...rows: string[]): Uint8Array =>
  csv('Ortsteil;PLZ;Mindestbestellwert;Liefergebühr;Lieferzeit', rows);
const hoursCsv = (...rows: string[]): Uint8Array => csv('Tag;Von;Bis', rows);

// Was der Schreibweg für diese Pläne meldete, hätte er sie geschrieben.
function countsOf(setup: DeliverySetup) {
  const days = setup.hours?.days ?? [];
  return {
    zones: setup.zones?.zones.length ?? 0,
    zones_without_time:
      setup.zones?.zones.filter((zone) => zone.delivery_time_minutes === null).length ?? 0,
    open_days: days.filter((day) => day.windows.length > 0).length,
    windows: days.reduce((sum, day) => sum + day.windows.length, 0),
  };
}

interface ImportCall {
  readonly tenantId: string;
  readonly options: ImportMenuOptions;
  readonly deliverySetup: DeliverySetup;
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly steps: readonly string[];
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
  'menuIsEmpty',
  'createInvitation',
];

async function run(argv: readonly string[], overrides: Partial<OnboardPorts> = {}): Promise<Run> {
  const steps: string[] = [];
  const created: unknown[] = [];
  const imports: ImportCall[] = [];
  const invitations: unknown[] = [];
  const out: string[] = [];
  const err: string[] = [];

  const fake: OnboardPorts = {
    readFolder: async () => withSetup(),
    readStream: () => Promise.reject(new Error('dieser Lauf liest den Ordner, nicht stdin')),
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
    isDatabaseRejection: () => false,
    importMenu: async (_tenantId, plan, _deps, _options, _contact, deliverySetup) => ({
      ok: true,
      applied: true,
      counts: countMenuImport(plan),
      delivery: countsOf(deliverySetup),
    }),
    // Nur `--owner-reset` liest den Inhaber; diese Läufe nie.
    readOwnerAccess: async () => ({ owner_ids: [], is_test: false, sign_in_locked: false }),
    menuIsEmpty: async () => false,
    findSameTenants: async () => [],
    ...overrides,
  };

  const ports: OnboardPorts = {
    ...fake,
    readFolder: (dir) => {
      steps.push('readFolder');
      return fake.readFolder(dir);
    },
    readTenant: (tenantId) => {
      steps.push(`readTenant:${tenantId}`);
      return fake.readTenant(tenantId);
    },
    assertRuntimeEnv: (e) => {
      steps.push('assertRuntimeEnv');
      fake.assertRuntimeEnv(e);
    },
    pingRuntime: () => {
      steps.push('pingRuntime');
      return fake.pingRuntime();
    },
    openConnection: async (e) => {
      steps.push('open');
      const connection = await fake.openConnection(e);
      return {
        client: connection.client,
        close: () => {
          steps.push('close');
          return connection.close();
        },
      };
    },
    createTenant: (client, tenantId, input, deps) => {
      steps.push(`createTenant:${tenantId}`);
      created.push(input);
      return fake.createTenant(client, tenantId, input, deps);
    },
    createInvitation: (input, deps) => {
      steps.push('createInvitation');
      invitations.push(input);
      return fake.createInvitation(input, deps);
    },
    importMenu: (tenantId, plan, deps, options, contact, deliverySetup, transferPhone) => {
      steps.push(`importMenu:${tenantId}`);
      imports.push({ tenantId, options, deliverySetup });
      return fake.importMenu(tenantId, plan, deps, options, contact, deliverySetup, transferPhone);
    },
    readOwnerAccess: (tenantId, deps) => fake.readOwnerAccess(tenantId, deps),
    menuIsEmpty: (tenantId) => {
      steps.push(`menuIsEmpty:${tenantId}`);
      return fake.menuIsEmpty(tenantId);
    },
  };

  let calls = 0;
  const code = await runOnboard(
    argv,
    ENV,
    ports,
    {
      now: () => new Date('2026-11-20T09:00:00.000Z'),
      newId: () => {
        calls += 1;
        return calls === 1
          ? TENANT_ID
          : `7e57e57e-0000-4000-8000-${String(calls).padStart(12, '0')}`;
      },
      randomBytes: (size: number) => Buffer.alloc(size),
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
  return {
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    steps,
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

const linesOf = (text: string): string[] => text.split('\n');

const lineWith = (text: string, ...parts: string[]): string | undefined =>
  linesOf(text).find((line) => parts.every((part) => line.includes(part)));

const lineStarting = (text: string, prefix: string): string | undefined =>
  linesOf(text).find((line) => line.startsWith(prefix));

// Die Zeile im Raster Datei · Zeile · Spalte · Grund, wie für die Dateien der Karte.
function grid(
  kind: 'Fehler' | 'Hinweis',
  sheet: string,
  row: number | null,
  column: string | null,
  text: string,
): string {
  const where = row === null ? 'ganze Datei' : `Zeile ${row}`;
  return `${kind}  ${sheet} · ${where} · ${column === null ? '–' : `Spalte ${column}`} · ${text}`;
}

const DRY = ['--dir', DIR];
const APPLY = ['--dir', DIR, '--apply'];
const INVITE = ['--dir', DIR, '--apply', '--invite'];
const INTO = ['--dir', DIR, '--tenant', EXISTING_ID, '--apply'];

// Zeile 3 ohne Mindestbestellwert.
const ZONES_AMOUNT_MISSING = zonesCsv(
  'Testort Eins;99991;15,00;2,50;45',
  'Testort Zwei;99992;;3,50;60',
);
// Zeile 2 endet um 25:00.
const HOURS_TIME_INVALID = hoursCsv('Mo;11:00;25:00');
// gerichte.csv mit einem unlesbaren Preis (Zeile 2, Preis Größe 1).
const BROKEN_ITEMS = itemsWith(';7,50;', ';zwölf Euro;');
const BROKEN_RESTAURANT = restaurantCsv(RESTAURANT_NAME, 'Mars/Olympus');

describe('runOnboard — delivery zones and opening hours in the dry run', () => {
  it('sums up zones and opening hours of the template and touches no database', async () => {
    const r = await run(DRY);
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(['readFolder']);
    const zones = lineStarting(r.out, 'Lieferzonen');
    expect(zones).toMatch(/^Lieferzonen\D{0,20}\b3\b/);
    expect(zones).toMatch(/davon ohne Lieferzeit 1\b/);
    const hours = lineStarting(r.out, 'Öffnungszeiten');
    expect(hours).toMatch(/offene Tage 6\b/);
    expect(hours).toMatch(/Fenster 11\b/);
    expect(r.out).toMatch(/Probelauf: nichts geschrieben/);
    expect(r.imports).toEqual([]);
    expectNoLeak(r);
  });

  it('says that zones and opening hours are not given when the files are missing', async () => {
    const none = await run(DRY, { readFolder: async () => folder() });
    expect(none.code).toBe(0);
    expect(none.steps).toEqual(['readFolder']);
    expect(lineStarting(none.out, 'Lieferzonen')).toMatch(/nicht angegeben/);
    expect(lineStarting(none.out, 'Öffnungszeiten')).toMatch(/nicht angegeben/);
    expect(none.out).toMatch(/Probelauf: nichts geschrieben/);
    expect(none.out).not.toMatch(/^(Fehler|Hinweis) {2}(lieferzonen|oeffnungszeiten)\.csv/m);

    const onlyZones = await run(DRY, {
      readFolder: async () => withSetup({ 'oeffnungszeiten.csv': { kind: 'missing' } }),
    });
    expect(onlyZones.code).toBe(0);
    expect(lineStarting(onlyZones.out, 'Lieferzonen')).toMatch(/^Lieferzonen\D{0,20}\b3\b/);
    expect(lineStarting(onlyZones.out, 'Lieferzonen')).not.toMatch(/nicht angegeben/);
    expect(lineStarting(onlyZones.out, 'Öffnungszeiten')).toMatch(/nicht angegeben/);
  });

  it('takes time zone and business day cutoff for the check from restaurant.csv', async () => {
    const zones = zonesCsv('Testort Eins;9999;15,00;2,50;45');
    const hours = hoursCsv('Mo-So;11:00;14:00');
    const files = (restaurant: Uint8Array) =>
      folder({
        'restaurant.csv': ok(restaurant),
        'lieferzonen.csv': ok(zones),
        'oeffnungszeiten.csv': ok(hours),
      });

    // Mittags als Tagesgrenze liegt im Fenster; vier Ziffern sind in Deutschland eine verkürzte PLZ.
    const noon = await run(DRY, {
      readFolder: async () => files(restaurantCsv(RESTAURANT_NAME, 'Europe/Berlin', '12:00')),
    });
    expect(noon.code).toBe(1);
    expect(linesOf(noon.out)).toContain(
      grid(
        'Fehler',
        'oeffnungszeiten.csv',
        2,
        null,
        DELIVERY_SETUP_ISSUE_TEXT.window_cutoff_inside,
      ),
    );
    expect(linesOf(noon.out)).toContain(
      grid('Hinweis', 'lieferzonen.csv', 2, 'PLZ', DELIVERY_SETUP_ISSUE_TEXT.postal_code_short),
    );

    // In Wien hat eine PLZ vier Ziffern, und die Tagesgrenze 04:00 liegt in keinem Fenster.
    const vienna = await run(DRY, {
      readFolder: async () => files(restaurantCsv(RESTAURANT_NAME, 'Europe/Vienna', '04:00')),
    });
    expect(vienna.code).toBe(0);
    expect(vienna.out).not.toMatch(/^(Fehler|Hinweis) {2}(lieferzonen|oeffnungszeiten)\.csv/m);
    expect(lineStarting(vienna.out, 'Öffnungszeiten')).toMatch(/offene Tage 7\b/);
  });

  it('does not check zones and opening hours without a valid restaurant.csv and says so once per file', async () => {
    for (const restaurant of [ok(BROKEN_RESTAURANT), { kind: 'missing' } as const]) {
      const r = await run(DRY, {
        readFolder: async () =>
          folder({
            'restaurant.csv': restaurant,
            'lieferzonen.csv': ok(ZONES_AMOUNT_MISSING),
            'oeffnungszeiten.csv': ok(HOURS_TIME_INVALID),
          }),
      });
      expect(r.code).toBe(1);
      expect(touchedDatabase(r)).toEqual([]);
      expect(lineWith(r.out, 'Fehler', 'restaurant.csv')).toBeDefined();
      for (const sheet of ['lieferzonen.csv', 'oeffnungszeiten.csv']) {
        expect(lineWith(r.out, 'Fehler', sheet), sheet).toBeUndefined();
        const lines = linesOf(r.out).filter((line) => line.includes(sheet));
        expect(lines, sheet).toHaveLength(1);
        expect(lines[0], sheet).toContain('nicht geprüft');
      }
      expect(r.out).toMatch(/Nichts angelegt/);
    }

    // Ohne die zwei Dateien gibt es dazu nichts zu sagen.
    const without = await run(DRY, {
      readFolder: async () => folder({ 'restaurant.csv': ok(BROKEN_RESTAURANT) }),
    });
    expect(without.code).toBe(1);
    expect(without.out).not.toMatch(/nicht geprüft/);
  });
});

describe('runOnboard — errors in zones and opening hours', () => {
  it('lists an error of lieferzonen.csv in the grid and creates nothing, also with --apply', async () => {
    for (const argv of [DRY, APPLY, INVITE]) {
      const r = await run(argv, {
        readFolder: async () => withSetup({ 'lieferzonen.csv': ok(ZONES_AMOUNT_MISSING) }),
      });
      const label = argv.join(' ');
      expect(r.code, label).toBe(1);
      expect(linesOf(r.out), label).toContain(
        grid(
          'Fehler',
          'lieferzonen.csv',
          3,
          'Mindestbestellwert',
          DELIVERY_SETUP_ISSUE_TEXT.amount_missing,
        ),
      );
      expect(touchedDatabase(r), label).toEqual([]);
      expect(r.created, label).toEqual([]);
      expect(r.imports, label).toEqual([]);
      expect(r.invitations, label).toEqual([]);
      expect(r.out, label).toMatch(/Nichts angelegt/);
      expect(r.out, label).not.toMatch(/Probelauf: nichts geschrieben/);
      expectNoLeak(r);
    }
  });

  it('lists an error of oeffnungszeiten.csv in the grid and creates nothing, also with --apply', async () => {
    for (const argv of [DRY, APPLY, INVITE]) {
      const r = await run(argv, {
        readFolder: async () => withSetup({ 'oeffnungszeiten.csv': ok(HOURS_TIME_INVALID) }),
      });
      const label = argv.join(' ');
      expect(r.code, label).toBe(1);
      expect(linesOf(r.out), label).toContain(
        grid('Fehler', 'oeffnungszeiten.csv', 2, 'Bis', DELIVERY_SETUP_ISSUE_TEXT.time_invalid),
      );
      expect(touchedDatabase(r), label).toEqual([]);
      expect(r.created, label).toEqual([]);
      expect(r.imports, label).toEqual([]);
      expect(r.out, label).toMatch(/Nichts angelegt/);
    }
  });

  it('lists errors of the menu, the zones and the opening hours together in one run', async () => {
    const r = await run(APPLY, {
      readFolder: async () =>
        withSetup({
          'gerichte.csv': ok(BROKEN_ITEMS),
          'lieferzonen.csv': ok(ZONES_AMOUNT_MISSING),
          'oeffnungszeiten.csv': ok(HOURS_TIME_INVALID),
        }),
    });
    expect(r.code).toBe(1);
    expect(touchedDatabase(r)).toEqual([]);
    expect(linesOf(r.out)).toEqual(
      expect.arrayContaining([
        grid('Fehler', 'gerichte.csv', 2, 'Preis Größe 1', IMPORT_ISSUE_TEXT.price_invalid),
        grid(
          'Fehler',
          'lieferzonen.csv',
          3,
          'Mindestbestellwert',
          DELIVERY_SETUP_ISSUE_TEXT.amount_missing,
        ),
        grid('Fehler', 'oeffnungszeiten.csv', 2, 'Bis', DELIVERY_SETUP_ISSUE_TEXT.time_invalid),
      ]),
    );
    expect(r.out + r.err).not.toContain('zwölf');
  });

  it('stops at a too large or unreadable file of zones or opening hours and creates nothing', async () => {
    const one = (
      sheet: 'lieferzonen.csv' | 'oeffnungszeiten.csv',
      entry: FileEntry,
    ): Partial<FolderFiles> =>
      sheet === 'lieferzonen.csv' ? { 'lieferzonen.csv': entry } : { 'oeffnungszeiten.csv': entry };
    for (const sheet of ['lieferzonen.csv', 'oeffnungszeiten.csv'] as const) {
      const tooLarge = await run(APPLY, {
        readFolder: async () => withSetup(one(sheet, { kind: 'too_large' })),
      });
      expect(tooLarge.code, sheet).toBe(1);
      expect(linesOf(tooLarge.out), sheet).toContain(
        grid('Fehler', sheet, null, null, DELIVERY_SETUP_ISSUE_TEXT.file_too_large),
      );
      expect(touchedDatabase(tooLarge), sheet).toEqual([]);
      expect(tooLarge.created, sheet).toEqual([]);

      const unreadable = await run(APPLY, {
        readFolder: async () => withSetup(one(sheet, { kind: 'unreadable' })),
      });
      expect(unreadable.code, sheet).toBe(1);
      expect(lineWith(unreadable.out, 'Fehler', sheet, 'ganze Datei'), sheet).toMatch(
        /nicht lesen/,
      );
      expect(touchedDatabase(unreadable), sheet).toEqual([]);
      expect(unreadable.created, sheet).toEqual([]);
    }
  });
});

describe('runOnboard — hints on zones and opening hours', () => {
  it('shows a short postal code, an ignored holiday row and a day of rest as hints and still passes', async () => {
    const zones = zonesCsv('Testort Eins;9999;15,00;2,50;45');
    const hours = hoursCsv('Mo-Fr;11:00;22:00', 'Feiertag;12:00;20:00');
    for (const argv of [DRY, APPLY]) {
      const r = await run(argv, {
        readFolder: async () =>
          withSetup({ 'lieferzonen.csv': ok(zones), 'oeffnungszeiten.csv': ok(hours) }),
      });
      const label = argv.join(' ');
      expect(r.code, label).toBe(0);
      expect(linesOf(r.out), label).toEqual(
        expect.arrayContaining([
          grid('Hinweis', 'lieferzonen.csv', 2, 'PLZ', DELIVERY_SETUP_ISSUE_TEXT.postal_code_short),
          grid(
            'Hinweis',
            'oeffnungszeiten.csv',
            3,
            'Tag',
            DELIVERY_SETUP_ISSUE_TEXT.holiday_row_ignored,
          ),
        ]),
      );
      // Ein Ruhetag hat keine Zeile; der Hinweis nennt den Wochentag als Wort.
      const closed = linesOf(r.out).filter(
        (line) =>
          line.startsWith('Hinweis  oeffnungszeiten.csv') &&
          line.includes(DELIVERY_SETUP_ISSUE_TEXT.day_closed),
      );
      expect(closed, label).toHaveLength(2);
      expect(
        closed.some((line) => line.includes('Samstag')),
        label,
      ).toBe(true);
      expect(
        closed.some((line) => line.includes('Sonntag')),
        label,
      ).toBe(true);
      expect(
        closed.some((line) => line.includes('Montag')),
        label,
      ).toBe(false);
      expect(r.out, label).not.toMatch(/^Fehler/m);
      expect(r.imports.length, label).toBe(argv === APPLY ? 1 : 0);
    }
  });

  it('names Sunday as the day of rest of the template', async () => {
    const r = await run(DRY);
    expect(r.code).toBe(0);
    expect(
      lineWith(
        r.out,
        'Hinweis',
        'oeffnungszeiten.csv',
        'Sonntag',
        DELIVERY_SETUP_ISSUE_TEXT.day_closed,
      ),
    ).toBeDefined();
  });

  it('shows a file with only its header as a hint and still passes', async () => {
    const r = await run(DRY, {
      readFolder: async () =>
        withSetup({ 'lieferzonen.csv': ok(zonesCsv()), 'oeffnungszeiten.csv': ok(hoursCsv()) }),
    });
    expect(r.code).toBe(0);
    expect(linesOf(r.out)).toEqual(
      expect.arrayContaining([
        grid('Hinweis', 'lieferzonen.csv', null, null, DELIVERY_SETUP_ISSUE_TEXT.no_rows),
        grid('Hinweis', 'oeffnungszeiten.csv', null, null, DELIVERY_SETUP_ISSUE_TEXT.no_rows),
      ]),
    );
    expect(lineStarting(r.out, 'Lieferzonen')).toMatch(/^Lieferzonen\D{0,20}\b0\b/);
    expect(lineStarting(r.out, 'Öffnungszeiten')).toMatch(/offene Tage 0\b/);
    expect(r.out).toMatch(/Probelauf: nichts geschrieben/);
  });
});

describe('runOnboard — no cell value of zones or opening hours in any output', () => {
  it('never prints a district, a postal code or a time from the files', async () => {
    const valid = withSetup({
      'lieferzonen.csv': ok(zonesCsv('Geheimweiler;GEHEIMPLZ;15,00;2,50;45')),
      'oeffnungszeiten.csv': ok(hoursCsv('Mo;11:00;22:00')),
    });
    const broken = withSetup({
      'lieferzonen.csv': ok(
        zonesCsv(
          'Geheimweiler\u0007;GEHEIMPLZ;Geheimbetrag;2,50;Geheimdauer',
          'Geheimdorf;GEHEIMPLZ-VIEL-ZU-LANG-123456;15,00;2,50;45',
        ),
      ),
      'oeffnungszeiten.csv': ok(hoursCsv('Geheimtag;Geheimzeit;22:00')),
    });
    const outcomes = await Promise.all([
      run(DRY, { readFolder: async () => valid }),
      run(INVITE, { readFolder: async () => valid }),
      run(DRY, { readFolder: async () => broken }),
      run(INVITE, { readFolder: async () => broken }),
      run(DRY, {
        readFolder: async () =>
          withSetup({
            'restaurant.csv': ok(BROKEN_RESTAURANT),
            'lieferzonen.csv': ok(zonesCsv('Geheimweiler;GEHEIMPLZ;15,00;2,50;45')),
          }),
      }),
      run(INVITE, {
        readFolder: async () => valid,
        importMenu: async () => ({
          ok: false,
          error: 'off_raster',
          source: { sheet: 'lieferzonen.csv', row: 2 },
        }),
      }),
      run(DRY),
      run(INVITE),
    ]);
    expect(outcomes.map((r) => r.code)).toEqual([0, 0, 1, 1, 1, 1, 0, 0]);
    // Die Zusammenfassung steht da, nur ohne Inhalt.
    expect(lineStarting(outcomes[0]?.out ?? '', 'Lieferzonen')).toBeDefined();
    expect(lineWith(outcomes[2]?.out ?? '', 'Fehler', 'lieferzonen.csv')).toBeDefined();
    expect(lineWith(outcomes[2]?.out ?? '', 'Fehler', 'oeffnungszeiten.csv')).toBeDefined();
    for (const r of outcomes) expectNoLeak(r, { link: true });
  });
});

describe('runOnboard — writing zones and opening hours', () => {
  it('hands the plans of both files to the same write as menu and contact', async () => {
    const r = await run(APPLY);
    expect(r.code).toBe(0);
    expect(r.imports.map((i) => i.tenantId)).toEqual([TENANT_ID]);
    const setup = r.imports[0]?.deliverySetup;
    expect(setup?.zones).toEqual({
      zones: [
        {
          name: 'Musterdorf',
          postal_code: '00001',
          min_order_cents: 1500,
          delivery_fee_cents: 250,
          delivery_time_minutes: 45,
          source: { sheet: 'lieferzonen.csv', row: 2 },
        },
        {
          name: 'Beispielhausen',
          postal_code: '00002',
          min_order_cents: 2000,
          delivery_fee_cents: 350,
          delivery_time_minutes: 60,
          source: { sheet: 'lieferzonen.csv', row: 3 },
        },
        {
          name: 'Probstadt',
          postal_code: '00002',
          min_order_cents: 2500,
          delivery_fee_cents: 400,
          delivery_time_minutes: null,
          source: { sheet: 'lieferzonen.csv', row: 4 },
        },
      ],
    });
    const lunch = {
      open: '11:00',
      close: '14:30',
      source: { sheet: 'oeffnungszeiten.csv', row: 2 },
    };
    const evening = {
      open: '17:00',
      close: '22:00',
      source: { sheet: 'oeffnungszeiten.csv', row: 3 },
    };
    expect(setup?.hours).toEqual({
      days: [
        { weekday: 0, windows: [] },
        { weekday: 1, windows: [lunch, evening] },
        { weekday: 2, windows: [lunch, evening] },
        { weekday: 3, windows: [lunch, evening] },
        { weekday: 4, windows: [lunch, evening] },
        { weekday: 5, windows: [lunch, evening] },
        {
          weekday: 6,
          windows: [
            { open: '17:00', close: '23:00', source: { sheet: 'oeffnungszeiten.csv', row: 4 } },
          ],
        },
      ],
    });
    expectNoLeak(r);
  });

  it('hands no plans when the files are missing', async () => {
    for (const argv of [APPLY, INTO]) {
      const r = await run(argv, { readFolder: async () => folder() });
      expect(r.code, argv.join(' ')).toBe(0);
      expect(r.imports.map((i) => i.deliverySetup)).toEqual([{ zones: null, hours: null }]);
    }
  });

  it('hands the plans also to an import into an existing tenant', async () => {
    const r = await run(INTO);
    expect(r.code).toBe(0);
    expect(r.imports.map((i) => i.tenantId)).toEqual([EXISTING_ID]);
    expect(r.imports[0]?.deliverySetup.zones?.zones).toHaveLength(3);
    expect(r.imports[0]?.deliverySetup.hours?.days).toHaveLength(7);
  });

  it('prints the counts the write reports for zones and opening hours next to the menu', async () => {
    const reported: WriteResult = {
      ok: true,
      applied: true,
      counts: {
        categories: 3,
        sizes: 4,
        items: 6,
        ingredients: 4,
        extras: 7,
        choice_groups: 2,
        choices: 5,
      },
      delivery: { zones: 7, zones_without_time: 2, open_days: 4, windows: 9 },
    };
    const r = await run(INVITE, { importMenu: async () => reported });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Karte importiert/);
    const zones = lineStarting(r.out, 'Lieferzonen');
    expect(zones).toMatch(/^Lieferzonen\D{0,20}\b7\b/);
    expect(zones).toMatch(/davon ohne Lieferzeit 2\b/);
    const hours = lineStarting(r.out, 'Öffnungszeiten');
    expect(hours).toMatch(/offene Tage 4\b/);
    expect(hours).toMatch(/Fenster 9\b/);
    expect(r.invitations).toEqual([{ tenantId: TENANT_ID, purpose: 'owner_setup' }]);
    expectNoLeak(r, { link: true });
  });

  it('keeps the source hash of the menu the same with and without the two files', async () => {
    const without = await run(APPLY, { readFolder: async () => folder() });
    const withFiles = await run(APPLY);
    expect(withFiles.imports[0]?.options.sourceSha256).toBe(
      without.imports[0]?.options.sourceSha256,
    );
    expect(withFiles.imports[0]?.options.sourceSha256).toBe(
      await menuImportSourceSha256(menuFiles()),
    );
  });
});

describe('runOnboard — the core refuses zones or opening hours', () => {
  const REFUSALS = [
    { error: 'off_raster', sheet: 'lieferzonen.csv', row: 3 },
    { error: 'invalid_windows', sheet: 'oeffnungszeiten.csv', row: 4 },
  ] as const;

  it('names sheet, row and reason for a new restaurant and how to finish with --tenant, without inviting', async () => {
    for (const { error, sheet, row } of REFUSALS) {
      const r = await run(INVITE, {
        importMenu: async () => ({ ok: false, error, source: { sheet, row } }),
      });
      expect(r.code, error).toBe(1);
      expect(r.out, error).toContain(TENANT_ID);
      expect(lineWith(r.err, sheet, String(row), error), error).toBeDefined();
      expect(r.err, error).toMatch(/leer geblieben|nichts geschrieben/i);
      expect(r.err, error).toContain(`--tenant ${TENANT_ID} --apply`);
      expect(r.err, error).toMatch(/zweites Restaurant/);
      expect(r.out, error).not.toMatch(/Karte importiert/);
      expect(r.invitations, error).toEqual([]);
      expect(
        r.steps.filter((s) => s === 'createInvitation'),
        error,
      ).toEqual([]);
      expectNoLeak(r);
    }
  });

  it('says nothing was changed for an existing tenant, without inviting', async () => {
    for (const { error, sheet, row } of REFUSALS) {
      const r = await run([...INTO, '--invite'], {
        importMenu: async () => ({ ok: false, error, source: { sheet, row } }),
      });
      expect(r.code, error).toBe(1);
      expect(lineWith(r.err, sheet, String(row), error), error).toBeDefined();
      expect(r.err, error).toMatch(/nichts geändert/i);
      expect(r.err, error).not.toMatch(/zweites Restaurant/);
      expect(r.out, error).not.toMatch(/Karte importiert/);
      expect(r.invitations, error).toEqual([]);
    }
  });

  it('explains the refusals the dry run cannot show, next to the code, and adds nothing to other codes', async () => {
    const EXPLAINED = [
      {
        error: 'off_raster',
        sheet: 'lieferzonen.csv',
        row: 3,
        words: ['Zeitraster', 'Höchstwert'],
      },
      {
        error: 'invalid_windows',
        sheet: 'oeffnungszeiten.csv',
        row: 4,
        words: ['Tagesgrenze', 'Datenbank'],
      },
      { error: 'name_taken', sheet: 'lieferzonen.csv', row: 2, words: ['gibt es schon'] },
    ] as const;
    const ALL_WORDS = EXPLAINED.flatMap((e) => e.words);
    for (const argv of [INVITE, [...INTO, '--invite']]) {
      for (const { error, sheet, row, words } of EXPLAINED) {
        const r = await run(argv, {
          importMenu: async () => ({ ok: false, error, source: { sheet, row } }),
        });
        const label = `${argv.join(' ')} ${error}`;
        expect(r.code, label).toBe(1);
        const line = lineWith(r.err, sheet, `Zeile ${row}`, error);
        expect(line, label).toBeDefined();
        for (const word of words) expect(line, `${label}: ${word}`).toContain(word);
        expectNoLeak(r);
      }
      const other = await run(argv, {
        importMenu: async () => ({
          ok: false,
          error: 'invalid_input',
          source: { sheet: 'lieferzonen.csv', row: 2 },
        }),
      });
      expect(other.code).toBe(1);
      const line = lineWith(other.err, 'lieferzonen.csv', 'Zeile 2', 'invalid_input');
      expect(line).toBeDefined();
      for (const word of ALL_WORDS) expect(line, word).not.toContain(word);
    }
  });

  it('names delivery_setup_not_empty and says nothing was changed, without inviting', async () => {
    const r = await run([...INTO, '--invite'], {
      importMenu: async () => ({ ok: false, error: 'delivery_setup_not_empty' }),
    });
    expect(r.code).toBe(1);
    expect(r.err).toContain('delivery_setup_not_empty');
    expect(r.err).toMatch(/nichts geändert/i);
    expect(r.out).not.toMatch(/Karte importiert/);
    expect(r.invitations).toEqual([]);
    expectNoLeak(r);
  });
});

describe('runOnboard — inviting alone with zones and opening hours in the folder', () => {
  const INVITE_ALONE = ['--dir', DIR, '--tenant', EXISTING_ID, '--invite'];

  it('does not set zones and opening hours and says so', async () => {
    const r = await run(INVITE_ALONE);
    expect(r.code).toBe(0);
    expect(r.imports).toEqual([]);
    expect(r.invitations).toEqual([{ tenantId: EXISTING_ID, purpose: 'owner_setup' }]);
    const zonesHint = lineWith(r.out, 'Hinweis', 'lieferzonen.csv');
    const hoursHint = lineWith(r.out, 'Hinweis', 'oeffnungszeiten.csv');
    expect(zonesHint).toMatch(/nicht/);
    expect(hoursHint).toMatch(/nicht/);
    expectNoLeak(r, { link: true });

    const without = await run(INVITE_ALONE, { readFolder: async () => folder() });
    expect(without.code).toBe(0);
    expect(lineWith(without.out, 'lieferzonen.csv')).toBeUndefined();
    expect(lineWith(without.out, 'oeffnungszeiten.csv')).toBeUndefined();
  });

  it('is not held up by errors in the two files', async () => {
    const r = await run(INVITE_ALONE, {
      readFolder: async () =>
        withSetup({
          'lieferzonen.csv': ok(ZONES_AMOUNT_MISSING),
          'oeffnungszeiten.csv': ok(HOURS_TIME_INVALID),
        }),
    });
    expect(r.code).toBe(0);
    expect(r.invitations).toEqual([{ tenantId: EXISTING_ID, purpose: 'owner_setup' }]);
    expect(r.out).not.toMatch(/^Fehler/m);
    expect(lineWith(r.out, 'Hinweis', 'lieferzonen.csv')).toBeDefined();
  });
});
