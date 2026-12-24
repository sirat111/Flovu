import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvitation, findTenantIdentity, menuIsEmpty } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { createTenant, findSameTenants, isDatabaseRejection } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { importWithContact } from '../ops/onboard-write.js';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import { menuFiles, restaurantCsv } from './helpers/onboard-folder.js';

// `pnpm onboard --apply` gegen echtes PostgreSQL: Gibt es ein Restaurant mit gleichem Namen (ohne Groß/klein,
// überzählige Leerzeichen und Unterschiede der Unicode-Schreibweise) und gleicher Zeitzone, legt der Lauf kein zweites
// an und nennt nur die vorhandene Tenant-ID. Gesucht wird über die Wartungsverbindung, auf der angelegt würde.
//
// Jeder Fall legt sein erstes Restaurant selbst an, unter einem eigenen erfundenen Namen: So läuft jeder Fall für sich
// und in beliebiger Reihenfolge, und Restaurants früherer Läufe in derselben Test-Datenbank stören nicht.

const NOW = new Date('2026-11-20T09:00:00.000Z');
const RUN_ENV = { PGHOST: 'localhost' };
const DIR = 'kunden/testlokal-doppel';

type Folder = Awaited<ReturnType<OnboardPorts['readFolder']>>;

const freshName = (stem = 'Testlokal Doppel'): string =>
  `${stem} ${randomUUID().slice(0, 8)} (erfunden)`;

function folderFor(name: string, timezone = 'Europe/Berlin'): Folder {
  const menu = menuFiles();
  const entry = (bytes: Uint8Array | undefined) =>
    bytes === undefined ? ({ kind: 'missing' } as const) : ({ kind: 'ok', bytes } as const);
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': entry(restaurantCsv(name, timezone)),
      'kategorien.csv': entry(menu['kategorien.csv']),
      'gerichte.csv': entry(menu['gerichte.csv']),
      'extras.csv': entry(menu['extras.csv']),
      'pflichtauswahl.csv': entry(menu['pflichtauswahl.csv']),
      'lieferzonen.csv': { kind: 'missing' },
      'oeffnungszeiten.csv': { kind: 'missing' },
    },
  };
}

describe('pnpm onboard refuses a second restaurant of the same name', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function onboard(folder: Folder): Promise<{ code: number; out: string; err: string }> {
    const out: string[] = [];
    const err: string[] = [];
    const ports: OnboardPorts = {
      readFolder: async () => folder,
      readStream: () => Promise.reject(new Error('dieser Lauf liest den Ordner, nicht stdin')),
      stdinIsInteractive: () => false,
      readTenant: (tenantId) => withTenant(tenantId, (tx) => findTenantIdentity(tx)),
      assertRuntimeEnv: () => undefined,
      pingRuntime: async () => undefined,
      openConnection: async () => ({ client: migrator, close: async () => undefined }),
      createTenant,
      createInvitation,
      isDatabaseRejection,
      importMenu: importWithContact,
      // Nur `--owner-reset` liest den Inhaber; diese Läufe nie.
      readOwnerAccess: async () => ({ owner_ids: [], is_test: false, sign_in_locked: false }),
      menuIsEmpty: (tenantId) => withTenant(tenantId, (tx) => menuIsEmpty(tx)),
      findSameTenants,
    };
    const code = await runOnboard(
      ['--dir', DIR, '--apply'],
      RUN_ENV,
      ports,
      { now: () => NOW, newId: () => randomUUID(), randomBytes: (size) => randomBytes(size) },
      {
        out: (text) => {
          out.push(text);
        },
        err: (text) => {
          err.push(text);
        },
      },
    );
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  // Das erste Restaurant eines Falls, unmittelbar angelegt wie von `pnpm tenant:create`.
  async function existing(name: string, timezone = 'Europe/Berlin'): Promise<string> {
    const created = await createTenant(
      migrator,
      randomUUID(),
      { name, timezone, business_day_cutoff: '04:00', transfer_phone: '+49 30 23125 906' },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    return created.tenantId;
  }

  function tenantIdIn(out: string): string {
    const id = /Tenant-ID\s+([0-9a-f-]{36})/.exec(out)?.[1];
    if (id === undefined) throw new Error('no tenant id on stdout');
    return id;
  }

  // Wie viele Restaurants dieses Namens es gibt, über alle Restaurants (Schalter der Policy `retention_scan`).
  async function countNamed(text: string): Promise<number> {
    await migrator.query('begin');
    try {
      await migrator.query(
        `select set_config('app.tenant_id', '', true), set_config('app.retention_scan', 'on', true)`,
      );
      const res = await migrator.query<{ n: number }>(
        'select count(*)::int as n from tenants where name = $1',
        [text],
      );
      return res.rows[0]?.n ?? 0;
    } finally {
      await migrator.query('commit');
    }
  }

  it('creates a restaurant whose name is new', async () => {
    const name = freshName();
    const r = await onboard(folderFor(name));
    expect(r.code, r.err).toBe(0);
    tenantIdIn(r.out);
    expect(await countNamed(name)).toBe(1);
  });

  it('refuses the same name again, names only the first tenant id, and leaves exactly one', async () => {
    const name = freshName();
    const first = await existing(name);
    const r = await onboard(folderFor(name));
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/Tenant-ID/);
    expect(r.err).toContain(first);
    expect(r.err).toContain(`--tenant ${first} --apply`);
    expect(r.out + r.err).not.toContain(name);
    expect(await countNamed(name)).toBe(1);
  });

  it('counts another case and extra spaces as the same name', async () => {
    const name = freshName();
    const first = await existing(name);
    const variant = `  ${name.toUpperCase().replace(' ', '   ')} `;
    const r = await onboard(folderFor(variant));
    expect(r.code).toBe(1);
    expect(r.err).toContain(first);
    expect(await countNamed(variant.trim())).toBe(0);
    expect(await countNamed(name)).toBe(1);
  });

  // Dasselbe „é“, einmal als ein Zeichen, einmal als „e“ mit kombinierendem Akzent: je nach Tastatur und Programm
  // kommt die eine oder die andere Schreibweise in die Datei.
  it('counts a decomposed accent as the same name as a composed one, either way round', async () => {
    const stem = freshName('Testlokal Café');
    const composed = stem;
    const decomposed = stem.replace('é', 'é');
    expect(decomposed).not.toBe(composed);
    for (const [stored, inFile] of [
      [composed, decomposed],
      [`${decomposed} Zwei`, `${composed} Zwei`],
    ] as const) {
      const first = await existing(stored);
      const r = await onboard(folderFor(inFile));
      expect(r.code, inFile).toBe(1);
      expect(r.err, inFile).toContain(first);
    }
  });

  it('matches a lower-case time zone in restaurant.csv against a restaurant in Europe/Berlin', async () => {
    const name = freshName();
    const first = await existing(name, 'Europe/Berlin');
    const r = await onboard(folderFor(name, 'europe/berlin'));
    expect(r.code).toBe(1);
    expect(r.err).toContain(first);
    expect(await countNamed(name)).toBe(1);
  });

  it('creates a restaurant of another name or another time zone', async () => {
    const name = freshName();
    const first = await existing(name);

    const other = await onboard(folderFor(`${name} Zwei`));
    expect(other.code, other.err).toBe(0);
    expect(tenantIdIn(other.out)).not.toBe(first);

    const elsewhere = await onboard(folderFor(name, 'Europe/Vienna'));
    expect(elsewhere.code, elsewhere.err).toBe(0);
    expect(tenantIdIn(elsewhere.out)).not.toBe(first);
    expect(await countNamed(name)).toBe(2);
  });

  // Stünde auf der Verbindung noch ein Restaurant aus einem früheren Schritt, sähe die Suche sonst nur dieses. Beide
  // Schalter gelten nur in der Transaktion der Suche; danach hat die Verbindung wieder ihre eigenen Werte.
  it('finds only ids over all restaurants, also with a tenant set on the connection, and changes nothing there', async () => {
    const name = freshName();
    const first = await existing(name);
    const elsewhere = await existing(freshName('Testlokal Sitzung'));
    await migrator.query(`select set_config('app.tenant_id', $1, false)`, [elsewhere]);
    try {
      expect(
        await findSameTenants(migrator, {
          name,
          timezone: 'Europe/Berlin',
          business_day_cutoff: '04:00',
          transfer_phone: '+49 30 23125 906',
        }),
      ).toEqual([first]);
      const res = await migrator.query<{ tenant: string | null; scan: string | null }>(
        `select current_setting('app.tenant_id', true) as tenant,
                current_setting('app.retention_scan', true) as scan`,
      );
      expect(res.rows[0]?.tenant).toBe(elsewhere);
      expect(res.rows[0]?.scan ?? '').not.toBe('on');
    } finally {
      await migrator.query(`select set_config('app.tenant_id', '', false)`);
    }
  });
});
