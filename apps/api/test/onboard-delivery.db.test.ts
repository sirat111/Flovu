import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInvitation, findTenantIdentity, menuIsEmpty } from '@fluvo/core';
import { assertDatabaseEnv, pingDatabase, sql, withTenant } from '@fluvo/db';
import { createTenant, findSameTenants, isDatabaseRejection } from '@fluvo/db/maintenance';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  type DbClient,
} from '@fluvo/db/testing';
import { DeliverySetupSheetSchema, ImportSheetSchema } from '@fluvo/schemas';
import { readCustomerFolderStream } from '../ops/customer-folder-stream.js';
import { importWithContact } from '../ops/onboard-write.js';
import { readCustomerFolder } from '../ops/read-customer-folder.js';
import { runOnboardPack } from '../ops/run-onboard-pack.js';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import {
  NO_WAIT,
  RESTAURANT_NAME,
  restaurantCsvWithContact,
  TEMPLATE_COUNTS,
  TEMPLATE_DELIVERY_COUNTS,
  TEST_CONTACT,
  templateText,
} from './helpers/onboard-folder.js';

// `pnpm onboard` mit Lieferzonen und Öffnungszeiten gegen echtes PostgreSQL: Ein Kunden-Ordner auf der Platte mit
// allen sieben Dateien der Vorlage geht über `--dir` oder über Packer und `--stdin` in den Befehl. Restaurant anlegen
// über die Migrator-Verbindung, Karte, Kontakt, Zonen und Zeiten als Laufzeitrolle `fluvo_app` unter `withTenant` in
// einer Transaktion. Lehnt der Kern Zonen oder Zeiten ab, bleibt auch die Karte leer. Ein zweites Restaurant B mit einer
// Zone gleichen Namens besteht vorher und bleibt in jedem Lauf unberührt und blind für das neue. Erfundene Namen und
// Orte; jeder Test nimmt einen eigenen Restaurant-Namen, weil die Test-Datenbank frühere Läufe behält.

const NOW = new Date('2026-11-20T09:00:00.000Z');
const RUN_ENV = { PGHOST: 'localhost' };
const NEIGHBOUR_NAME = 'Testlokal Nachbar Zonen (erfunden)';

const SETUP_EVENTS = ['delivery_zone.created', 'opening_hours.changed'] as const;

// Die Fenster der Vorlage: Montag bis Freitag mittags und abends, Samstag abends, Sonntag Ruhetag.
const TEMPLATE_WINDOWS = [
  ...[1, 2, 3, 4, 5].flatMap((weekday) => [
    { weekday, open: '11:00', close: '14:30' },
    { weekday, open: '17:00', close: '22:00' },
  ]),
  { weekday: 6, open: '17:00', close: '23:00' },
];

// Die Zonen der Vorlage, nach Name geordnet, Beträge in Cent.
const TEMPLATE_ZONES = [
  {
    name: 'Beispielhausen',
    postal_code: '00002',
    min_order_cents: 2000,
    delivery_fee_cents: 350,
    delivery_time_minutes: 60,
  },
  {
    name: 'Musterdorf',
    postal_code: '00001',
    min_order_cents: 1500,
    delivery_fee_cents: 250,
    delivery_time_minutes: 45,
  },
  {
    name: 'Probstadt',
    postal_code: '00002',
    min_order_cents: 2500,
    delivery_fee_cents: 400,
    delivery_time_minutes: null,
  },
];

const ZONE_NAMES = TEMPLATE_ZONES.map((zone) => zone.name);

async function* chunks(parts: readonly string[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield new TextEncoder().encode(part);
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  // Aufrufe der Ports, die schreiben oder eine Verbindung öffnen.
  readonly writes: readonly string[];
  readonly newIds: number;
}

describe('pnpm onboard with delivery zones and opening hours against the database', () => {
  let migrator: DbClient;
  let tenantB: string;
  let neighbourZone: string;
  const dirs: string[] = [];
  let restaurantName = RESTAURANT_NAME;

  beforeAll(async () => {
    migrator = await connectMigrator();
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: NEIGHBOUR_NAME,
        timezone: 'Europe/Vienna',
        business_day_cutoff: '05:00',
        transfer_phone: '+49 30 23125 905',
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    tenantB = created.tenantId;
    // Dieselbe Zone wie in der Vorlage, beim Nachbarn.
    neighbourZone = await seedDeliveryZone(migrator, tenantB, {
      name: 'Musterdorf',
      postalCode: '00001',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    restaurantName = `${RESTAURANT_NAME} Zonen ${randomUUID().slice(0, 8)}`;
  });

  // Ein Kunden-Ordner auf der Platte: alle sieben Dateien der Vorlage, restaurant.csv mit dem Namen dieses Tests und
  // erfundenem Kontakt; einzelne Dateien ersetzbar.
  async function customerDir(overrides: Readonly<Record<string, string>> = {}): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'fluvo-onboard-zonen-'));
    dirs.push(dir);
    const files: Record<string, string | Uint8Array> = {
      'restaurant.csv': restaurantCsvWithContact(TEST_CONTACT, restaurantName),
    };
    for (const sheet of [...ImportSheetSchema.options, ...DeliverySetupSheetSchema.options]) {
      files[sheet] = templateText(sheet);
    }
    for (const [name, content] of Object.entries({ ...files, ...overrides })) {
      await writeFile(join(dir, name), content);
    }
    return dir;
  }

  // lieferzonen.csv der Vorlage, aber Beispielhausen (Zeile 3) mit einer Lieferzeit neben dem Raster (Schritt 15).
  function zonesOffRaster(): string {
    const text = templateText('lieferzonen.csv');
    const row = 'Beispielhausen;00002;20,00;3,50;60;';
    if (!text.includes(row)) throw new Error('Testaufbau: Zeile in der Vorlage fehlt');
    return text.replace(row, 'Beispielhausen;00002;20,00;3,50;37;');
  }

  async function onboard(
    argv: readonly string[],
    readStream: OnboardPorts['readStream'] = () =>
      Promise.reject(new Error('dieser Lauf liest den Ordner, nicht stdin')),
  ): Promise<Run> {
    const writes: string[] = [];
    let newIds = 0;
    const out: string[] = [];
    const err: string[] = [];
    const ports: OnboardPorts = {
      readFolder: readCustomerFolder,
      readStream,
      stdinIsInteractive: () => false,
      readTenant: (tenantId) => withTenant(tenantId, (tx) => findTenantIdentity(tx)),
      assertRuntimeEnv: () => {
        assertDatabaseEnv(process.env);
      },
      pingRuntime: pingDatabase,
      openConnection: async () => {
        writes.push('open');
        return { client: migrator, close: async () => undefined };
      },
      createTenant: (client, tenantId, input, deps) => {
        writes.push('createTenant');
        return createTenant(client, tenantId, input, deps);
      },
      createInvitation: (input, deps) => {
        writes.push('createInvitation');
        return createInvitation(input, deps);
      },
      isDatabaseRejection,
      importMenu: (tenantId, plan, deps, options, contact, deliverySetup, transferPhone) => {
        writes.push('importMenu');
        return importWithContact(
          tenantId,
          plan,
          deps,
          options,
          contact,
          deliverySetup,
          transferPhone,
        );
      },
      // Nur `--owner-reset` liest den Inhaber; diese Läufe nie.
      readOwnerAccess: async () => ({ owner_ids: [], is_test: false, sign_in_locked: false }),
      menuIsEmpty: (tenantId) => withTenant(tenantId, (tx) => menuIsEmpty(tx)),
      findSameTenants,
    };
    const code = await runOnboard(
      argv,
      RUN_ENV,
      ports,
      {
        now: () => NOW,
        newId: () => {
          newIds += 1;
          return randomUUID();
        },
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
    return { code, out: out.join('\n'), err: err.join('\n'), writes, newIds };
  }

  // Die eine Zeile, die `pnpm --silent onboard:pack --dir <dir>` auf stdout schriebe.
  async function packed(dir: string): Promise<string> {
    const outs: string[] = [];
    const errs: string[] = [];
    const code = await runOnboardPack(
      ['--dir', dir],
      { readFolder: readCustomerFolder, stdoutIsInteractive: () => false },
      {
        out: (text) => {
          outs.push(text);
        },
        err: (text) => {
          errs.push(text);
        },
      },
    );
    expect(code, errs.join('\n')).toBe(0);
    expect(outs).toHaveLength(1);
    return outs[0] ?? '';
  }

  function tenantIdIn(out: string): string {
    const id = /Tenant-ID\s+([0-9a-f-]{36})/.exec(out)?.[1];
    if (id === undefined) throw new Error('no tenant id on stdout');
    return id;
  }

  async function query<T extends object>(tenantId: string, text: string): Promise<T[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<T>(text, [tenantId]);
      return res.rows;
    });
  }

  function activeZones(tenantId: string) {
    return query<{
      id: string;
      name: string;
      postal_code: string | null;
      min_order_cents: number | null;
      delivery_fee_cents: number | null;
      delivery_time_minutes: number | null;
    }>(
      tenantId,
      `select id, name, postal_code, min_order_cents, delivery_fee_cents, delivery_time_minutes
         from delivery_zones where tenant_id = $1 and archived_at is null order by name`,
    );
  }

  function activeWindows(tenantId: string) {
    return query<{ weekday: number; open: string; close: string }>(
      tenantId,
      `select weekday, to_char(open_time, 'HH24:MI') as open, to_char(close_time, 'HH24:MI') as close
         from opening_hours where tenant_id = $1 and archived_at is null order by weekday, open_time`,
    );
  }

  function events(tenantId: string) {
    return query<{
      tenant_id: string;
      type: string;
      actor: string;
      payload: Record<string, unknown>;
    }>(
      tenantId,
      `select tenant_id, type, actor, payload from order_events where tenant_id = $1 order by occurred_at, id`,
    );
  }

  async function typeCounts(tenantId: string): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const e of await events(tenantId)) counts[e.type] = (counts[e.type] ?? 0) + 1;
    return counts;
  }

  async function menuItems(tenantId: string): Promise<number> {
    const [row] = await query<{ n: number }>(
      tenantId,
      `select count(*)::int as n from menu_items where tenant_id = $1`,
    );
    return row?.n ?? 0;
  }

  function contactOf(tenantId: string) {
    return query(
      tenantId,
      `select street_line, postal_code, city, phone from tenants where id = $1`,
    );
  }

  // Alles, was ein Lauf an einem Restaurant ändern könnte, soweit es hier um Karte, Kontakt, Zonen und Zeiten geht.
  async function snapshot(tenantId: string) {
    return {
      contact: await contactOf(tenantId),
      menuItems: await menuItems(tenantId),
      categories: await query(
        tenantId,
        `select id from menu_categories where tenant_id = $1 order by id`,
      ),
      zones: await query(
        tenantId,
        `select id, name, archived_at from delivery_zones where tenant_id = $1 order by id`,
      ),
      windows: await query(
        tenantId,
        `select id, weekday, archived_at from opening_hours where tenant_id = $1 order by id`,
      ),
      events: await typeCounts(tenantId),
    };
  }

  const expectSetUp = async (tenantId: string): Promise<void> => {
    expect((await activeZones(tenantId)).map(({ id: _id, ...zone }) => zone)).toEqual(
      TEMPLATE_ZONES,
    );
    expect(await activeWindows(tenantId)).toEqual(TEMPLATE_WINDOWS);
  };

  it('sets up restaurant, menu, contact, zones and opening hours from the folder', async () => {
    const beforeB = await snapshot(tenantB);
    const dir = await customerDir();

    const r = await onboard(['--dir', dir, '--apply']);
    expect(r.code, r.err).toBe(0);
    const tenantA = tenantIdIn(r.out);
    expect(tenantA).not.toBe(tenantB);
    for (const secret of [restaurantName, ...ZONE_NAMES, ...Object.values(TEST_CONTACT)]) {
      expect(r.out + r.err, secret).not.toContain(secret);
    }

    expect(await menuItems(tenantA)).toBe(TEMPLATE_COUNTS.items);
    expect(await contactOf(tenantA)).toEqual([TEST_CONTACT]);
    await expectSetUp(tenantA);
    expect(TEMPLATE_WINDOWS).toHaveLength(TEMPLATE_DELIVERY_COUNTS.windows);

    // Dieselben Einzelereignisse wie bei der Pflege von Hand, geschrieben vom Betreiber-Werkzeug.
    const setup = (await events(tenantA)).filter((e) =>
      SETUP_EVENTS.some((type) => type === e.type),
    );
    expect(setup.filter((e) => e.type === 'delivery_zone.created')).toHaveLength(
      TEMPLATE_DELIVERY_COUNTS.zones,
    );
    expect(
      setup
        .filter((e) => e.type === 'opening_hours.changed')
        .map((e) => e.payload['weekday'])
        .sort(),
    ).toEqual([1, 2, 3, 4, 5, 6]);
    expect(setup.every((e) => e.actor === 'system' && e.tenant_id === tenantA)).toBe(true);
    for (const e of setup) {
      for (const name of ZONE_NAMES) expect(JSON.stringify(e.payload)).not.toContain(name);
    }

    expect(await snapshot(tenantB)).toEqual(beforeB);
  });

  it('sets up the same from the packed line over stdin', async () => {
    const dir = await customerDir();
    const line = await packed(dir);

    const r = await onboard(['--stdin', '--apply'], () =>
      readCustomerFolderStream(chunks([line, '\r\n']), NO_WAIT),
    );
    expect(r.code, r.err).toBe(0);
    const tenantA = tenantIdIn(r.out);
    expect(await menuItems(tenantA)).toBe(TEMPLATE_COUNTS.items);
    expect(await activeZones(tenantA)).toHaveLength(TEMPLATE_DELIVERY_COUNTS.zones);
    expect(await activeWindows(tenantA)).toHaveLength(TEMPLATE_DELIVERY_COUNTS.windows);
    const counts = await typeCounts(tenantA);
    expect(counts['delivery_zone.created']).toBe(TEMPLATE_DELIVERY_COUNTS.zones);
    expect(counts['opening_hours.changed']).toBe(TEMPLATE_DELIVERY_COUNTS.open_days);
  });

  it('leaves menu, contact, zones and opening hours empty when the core refuses a zone, and the run with --tenant then goes through', async () => {
    const beforeB = await snapshot(tenantB);
    const dir = await customerDir({ 'lieferzonen.csv': zonesOffRaster() });

    // Der Probelauf kennt das Raster des Restaurants nicht; er lässt die Datei durch.
    const dry = await onboard(['--dir', dir]);
    expect(dry.code, dry.out).toBe(0);

    const r = await onboard(['--dir', dir, '--apply', '--invite']);
    expect(r.code).toBe(1);
    const tenantA = tenantIdIn(r.out);
    expect(r.err).toMatch(/lieferzonen\.csv\D+3\b/);
    expect(r.err).toContain('off_raster');
    expect(r.err).toContain(`--tenant ${tenantA} --apply`);
    expect(r.writes).not.toContain('createInvitation');

    expect(await menuItems(tenantA)).toBe(0);
    expect(await contactOf(tenantA)).toEqual([
      { street_line: null, postal_code: null, city: null, phone: null },
    ]);
    expect(await activeZones(tenantA)).toEqual([]);
    expect(await activeWindows(tenantA)).toEqual([]);
    const counts = await typeCounts(tenantA);
    for (const type of [
      'menu.imported',
      'tenant.contact_changed',
      'delivery_zone.created',
      'opening_hours.changed',
    ]) {
      expect(counts[type], type).toBeUndefined();
    }
    expect(await query(tenantA, `select id from invitations where tenant_id = $1`)).toEqual([]);

    await writeFile(join(dir, 'lieferzonen.csv'), templateText('lieferzonen.csv'));
    const again = await onboard(['--dir', dir, '--tenant', tenantA, '--apply']);
    expect(again.code, again.err).toBe(0);
    expect(again.writes).toEqual(['importMenu']);
    expect(await menuItems(tenantA)).toBe(TEMPLATE_COUNTS.items);
    expect(await contactOf(tenantA)).toEqual([TEST_CONTACT]);
    await expectSetUp(tenantA);

    expect(await snapshot(tenantB)).toEqual(beforeB);
  });

  it('leaves everything empty when the core refuses opening hours the files accepted, because the business day cutoff in the database differs', async () => {
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: restaurantName,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 905',
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    const existing = created.tenantId;
    // Der Abgleich mit --tenant vergleicht nur Name und Zeitzone; die Tagesgrenze 12:00 liegt im Mittagsfenster der
    // Vorlage (Montag, Zeile 2), die mit 04:00 aus restaurant.csv geprüft wurde.
    await runAsTenant(migrator, existing, async () => {
      await migrator.query(`update tenants set business_day_cutoff = '12:00' where id = $1`, [
        existing,
      ]);
    });
    const beforeB = await snapshot(tenantB);
    const dir = await customerDir();

    const dry = await onboard(['--dir', dir, '--tenant', existing]);
    expect(dry.code, dry.out).toBe(0);

    const r = await onboard(['--dir', dir, '--tenant', existing, '--apply', '--invite']);
    expect(r.code).toBe(1);
    expect(r.writes).toEqual(['importMenu']);
    const line = r.err.split('\n').find((l) => l.includes('oeffnungszeiten.csv'));
    expect(line, r.err).toMatch(/oeffnungszeiten\.csv Zeile 2\b/);
    expect(line).toContain('invalid_windows');
    expect(r.err).toMatch(/nichts geändert/i);
    for (const secret of [restaurantName, ...ZONE_NAMES, ...Object.values(TEST_CONTACT)]) {
      expect(r.out + r.err, secret).not.toContain(secret);
    }

    expect(await menuItems(existing)).toBe(0);
    expect(await contactOf(existing)).toEqual([
      { street_line: null, postal_code: null, city: null, phone: null },
    ]);
    expect(await activeZones(existing)).toEqual([]);
    expect(await activeWindows(existing)).toEqual([]);
    expect(await query(existing, `select id from delivery_zones where tenant_id = $1`)).toEqual([]);
    expect(await query(existing, `select id from opening_hours where tenant_id = $1`)).toEqual([]);
    const counts = await typeCounts(existing);
    for (const type of [
      'menu.imported',
      'tenant.contact_changed',
      'delivery_zone.created',
      'opening_hours.changed',
    ]) {
      expect(counts[type], type).toBeUndefined();
    }
    expect(await query(existing, `select id from invitations where tenant_id = $1`)).toEqual([]);
    expect(await snapshot(tenantB)).toEqual(beforeB);
  });

  it('refuses a restaurant that already has an active zone and changes nothing there', async () => {
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: restaurantName,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 905',
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    const existing = created.tenantId;
    await seedDeliveryZone(migrator, existing, { name: 'Altdorf Test', postalCode: '99998' });
    const before = await snapshot(existing);
    expect(before.menuItems).toBe(0);
    const dir = await customerDir();

    const r = await onboard(['--dir', dir, '--tenant', existing, '--apply', '--invite']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('delivery_setup_not_empty');
    expect(r.err).toMatch(/nichts geändert/i);
    expect(r.writes).toEqual(['importMenu']);
    expect(await snapshot(existing)).toEqual(before);
    expect(await query(existing, `select id from invitations where tenant_id = $1`)).toEqual([]);
  });

  it('sets up restaurant A next to B with a zone of the same name, and B stays unchanged and blind for A', async () => {
    const beforeB = await snapshot(tenantB);
    const dir = await customerDir();

    const r = await onboard(['--dir', dir, '--apply']);
    expect(r.code, r.err).toBe(0);
    const tenantA = tenantIdIn(r.out);
    await expectSetUp(tenantA);
    expect((await activeZones(tenantA)).map((z) => z.id)).not.toContain(neighbourZone);

    expect(await snapshot(tenantB)).toEqual(beforeB);
    expect(beforeB.zones).toEqual([
      expect.objectContaining({ id: neighbourZone, name: 'Musterdorf' }),
    ]);
    expect(beforeB.windows).toEqual([]);

    const seenFromB = await withTenant(tenantB, async (tx) => ({
      zones: (await tx.execute(sql`select id from delivery_zones where tenant_id = ${tenantA}`))
        .rows,
      windows: (await tx.execute(sql`select id from opening_hours where tenant_id = ${tenantA}`))
        .rows,
      events: (await tx.execute(sql`select id from order_events where tenant_id = ${tenantA}`))
        .rows,
      allZones: (await tx.execute<{ id: string }>(sql`select id from delivery_zones`)).rows,
    }));
    expect(seenFromB).toEqual({
      zones: [],
      windows: [],
      events: [],
      allZones: [{ id: neighbourZone }],
    });
  });

  it('touches no database in a dry run with all seven files', async () => {
    const beforeB = await snapshot(tenantB);
    const dir = await customerDir();

    const r = await onboard(['--dir', dir]);
    expect(r.code, r.out).toBe(0);
    expect(r.writes).toEqual([]);
    expect(r.newIds).toBe(0);
    expect(r.out).toMatch(/Probelauf: nichts geschrieben/);
    expect(r.out).toMatch(/^Lieferzonen\D{0,20}\b3\b/m);
    expect(
      await findSameTenants(migrator, {
        name: restaurantName,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 905',
      }),
    ).toEqual([]);
    expect(await snapshot(tenantB)).toEqual(beforeB);
  });
});
