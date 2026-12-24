import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createInvitation,
  createMenuCategory,
  findTenantIdentity,
  menuIsEmpty,
  setTenantContact,
  setTenantTransferPhone,
} from '@fluvo/core';
import { assertDatabaseEnv, pingDatabase, sql, withTenant } from '@fluvo/db';
import { createTenant, findSameTenants, isDatabaseRejection } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { menuImportSourceSha256 } from '@fluvo/schemas';
import { importWithContact } from '../ops/onboard-write.js';
import { runOnboard, type OnboardPorts } from '../ops/run-onboard.js';
import {
  menuFiles,
  RESTAURANT_NAME,
  restaurantCsv,
  restaurantCsvWithContact,
  TEMPLATE_COUNTS,
  TEST_CONTACT,
  TEST_TRANSFER_PHONE,
} from './helpers/onboard-folder.js';
import { searchableFor } from './helpers/control-values.js';

// `pnpm onboard` gegen echtes PostgreSQL: Restaurant anlegen (Migrator-Verbindung), Karte importieren und
// Einladung ausstellen (beides als Laufzeitrolle `fluvo_app` über `withTenant`). Ein zweites Restaurant B
// besteht vorher und bleibt in jedem Lauf unberührt und blind für das neue. Ersetzt sind nur die Ausgabe, das
// Lesen des Ordners (Vorlage und erfundene restaurant.csv im Speicher) und das Öffnen der Wartungsverbindung
// (die Migrator-Verbindung der Test-Helfer, die der Lauf nicht schließen darf). Erfundene Namen.

const NOW = new Date('2026-11-13T09:00:00.000Z');
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000cc';
const DIR = 'kunden/testlokal-onboard';
const NEIGHBOUR_NAME = 'Testlokal Nachbar (erfunden)';

// Der Lauf prüft seine Umgebung selbst: Unter VITEST oder NODE_ENV=test lehnt er `--apply` ab, weil der
// Laufzeit-Pool dann Test-Vorgaben nähme. Hier ist genau das gewollt — Pool und Migrator zeigen beide auf die
// Test-Datenbank —, deshalb bekommt der Lauf eine Umgebung ohne diese Kennungen. Die Laufzeit-Umgebung prüft der
// Port gegen die echte Prozess-Umgebung, aus der der Pool tatsächlich liest.
const RUN_ENV = { PGHOST: 'localhost' };

const MENU_TABLES = [
  'menu_categories',
  'menu_category_sizes',
  'menu_items',
  'menu_item_ingredients',
  'menu_options',
  'menu_item_choice_groups',
  'menu_item_choices',
] as const;

type Folder = Awaited<ReturnType<OnboardPorts['readFolder']>>;

// Jeder Test nimmt einen eigenen erfundenen Namen: `onboard` legt kein zweites Restaurant mit gleichem Namen und gleicher
// Zeitzone an, und die Test-Datenbank behält Restaurants früherer Tests und Läufe.
let restaurantName = RESTAURANT_NAME;

function templateFolder(restaurant: Uint8Array | null = restaurantCsv(restaurantName)): Folder {
  const menu = menuFiles();
  const entry = (bytes: Uint8Array | undefined) =>
    bytes === undefined ? ({ kind: 'missing' } as const) : ({ kind: 'ok', bytes } as const);
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': entry(restaurant ?? undefined),
      'kategorien.csv': entry(menu['kategorien.csv']),
      'gerichte.csv': entry(menu['gerichte.csv']),
      'extras.csv': entry(menu['extras.csv']),
      'pflichtauswahl.csv': entry(menu['pflichtauswahl.csv']),
      'lieferzonen.csv': { kind: 'missing' },
      'oeffnungszeiten.csv': { kind: 'missing' },
    },
  };
}

// Ein Ordner, dessen restaurant.csv das Nachbar-Restaurant B beschreibt.
const neighbourFolder = (): Folder =>
  templateFolder(restaurantCsv(NEIGHBOUR_NAME, 'Europe/Vienna', '05:00'));

// Ein Versprechen, das der Test von außen einlöst.
function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  const handle: { resolve?: (value: T) => void } = {};
  const promise = new Promise<T>((resolve) => {
    handle.resolve = resolve;
  });
  return {
    promise,
    resolve: (value) => {
      handle.resolve?.(value);
    },
  };
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  // Aufrufe der Ports, die schreiben oder eine Verbindung öffnen.
  readonly writes: readonly string[];
  readonly newIds: number;
}

describe('pnpm onboard against the database', () => {
  let migrator: DbClient;
  let tenantB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: NEIGHBOUR_NAME,
        timezone: 'Europe/Vienna',
        business_day_cutoff: '05:00',
        transfer_phone: '+49 30 23125 907',
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    tenantB = created.tenantId;
    const category = await withTenant(tenantB, (tx) =>
      createMenuCategory(
        tx,
        { role: 'owner', actor: OWNER_ACTOR, name: 'Vorspeisen B (erfunden)' },
        { newId: () => randomUUID() },
      ),
    );
    if (!category.ok) throw new Error(`createMenuCategory: ${category.error}`);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  beforeEach(() => {
    restaurantName = `${RESTAURANT_NAME} ${randomUUID().slice(0, 8)}`;
  });

  async function onboard(argv: readonly string[], folder: Folder = templateFolder()): Promise<Run> {
    const writes: string[] = [];
    let newIds = 0;
    const out: string[] = [];
    const err: string[] = [];
    const ports: OnboardPorts = {
      readFolder: async () => folder,
      readStream: () => Promise.reject(new Error('dieser Lauf liest den Ordner, nicht stdin')),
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

  async function menuCounts(tenantId: string): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const table of MENU_TABLES) {
      const [row] = await query<{ n: string }>(
        tenantId,
        `select count(*)::text as n from ${table} where tenant_id = $1`,
      );
      counts[table] = Number(row?.n ?? '0');
    }
    return counts;
  }

  // Alles, was ein Lauf an einem Restaurant ändern könnte.
  async function snapshot(tenantId: string) {
    return {
      tenant: await query(
        tenantId,
        `select name, timezone, business_day_cutoff::text as cutoff,
                street_line, postal_code, city, phone
           from tenants where id = $1`,
      ),
      categories: await query(
        tenantId,
        `select id, name from menu_categories where tenant_id = $1 order by id`,
      ),
      menu: await menuCounts(tenantId),
      events: await query(
        tenantId,
        `select type, count(*)::int as n from order_events where tenant_id = $1 group by type order by type`,
      ),
      invitations: await query(
        tenantId,
        `select id, purpose from invitations where tenant_id = $1 order by id`,
      ),
      users: await query(tenantId, `select id from users where tenant_id = $1 order by id`),
    };
  }

  it('creates the restaurant with its menu and an open owner invitation, and leaves the other alone', async () => {
    const beforeB = await snapshot(tenantB);

    const r = await onboard(['--dir', DIR, '--apply', '--invite']);
    expect(r.code).toBe(0);
    const tenantA = tenantIdIn(r.out);
    expect(tenantA).not.toBe(tenantB);
    expect(r.out).toMatch(/\/einladung#t=/);
    expect(r.out + r.err).not.toContain(RESTAURANT_NAME);

    expect(
      await query(
        tenantA,
        `select name, timezone, business_day_cutoff::text as cutoff from tenants where id = $1`,
      ),
    ).toEqual([{ name: restaurantName, timezone: 'Europe/Berlin', cutoff: '04:00:00' }]);
    expect(await menuCounts(tenantA)).toEqual({
      menu_categories: TEMPLATE_COUNTS.categories,
      menu_category_sizes: TEMPLATE_COUNTS.sizes,
      menu_items: TEMPLATE_COUNTS.items,
      menu_item_ingredients: TEMPLATE_COUNTS.ingredients,
      menu_options: TEMPLATE_COUNTS.extras,
      menu_item_choice_groups: TEMPLATE_COUNTS.choice_groups,
      menu_item_choices: TEMPLATE_COUNTS.choices,
    });

    const imported = await query<{ payload: Record<string, unknown> }>(
      tenantA,
      `select payload from order_events where tenant_id = $1 and type = 'menu.imported'`,
    );
    expect(imported).toEqual([
      {
        payload: {
          ...TEMPLATE_COUNTS,
          source_sha256: await menuImportSourceSha256(menuFiles()),
        },
      },
    ]);

    const invitations = await query<{ purpose: string; used_at: Date | null }>(
      tenantA,
      `select purpose, used_at from invitations where tenant_id = $1`,
    );
    expect(invitations).toEqual([{ purpose: 'owner_setup', used_at: null }]);

    expect(await snapshot(tenantB)).toEqual(beforeB);
    const seenFromB = await withTenant(tenantB, async (tx) => ({
      tenants: (await tx.execute(sql`select id from tenants where id = ${tenantA}`)).rows,
      categories: (
        await tx.execute(sql`select id from menu_categories where tenant_id = ${tenantA}`)
      ).rows,
      events: (await tx.execute(sql`select id from order_events where tenant_id = ${tenantA}`))
        .rows,
      invitations: (await tx.execute(sql`select id from invitations where tenant_id = ${tenantA}`))
        .rows,
      items: (await tx.execute(sql`select id from menu_items where tenant_id = ${tenantA}`)).rows,
      users: (await tx.execute(sql`select id from users where tenant_id = ${tenantA}`)).rows,
    }));
    expect(seenFromB).toEqual({
      tenants: [],
      categories: [],
      events: [],
      invitations: [],
      items: [],
      users: [],
    });
  });

  it('refuses to import into a restaurant whose menu is not empty, and invites nobody there', async () => {
    const beforeB = await snapshot(tenantB);

    const r = await onboard(
      ['--dir', DIR, '--tenant', tenantB, '--apply', '--invite'],
      neighbourFolder(),
    );
    expect(r.code).toBe(1);
    expect(r.writes).toEqual(['importMenu']);
    expect(await snapshot(tenantB)).toEqual(beforeB);
    expect(beforeB.invitations).toEqual([]);
  });

  it('touches nothing when restaurant.csv describes another restaurant than the given tenant', async () => {
    const beforeB = await snapshot(tenantB);

    // restaurant.csv des neuen Restaurants, aber die Tenant-ID von B: eine vertippte ID.
    const r = await onboard(['--dir', DIR, '--tenant', tenantB, '--apply', '--invite']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/passt nicht/);
    expect(r.err).not.toMatch(/unklar/i);
    expect(r.writes).toEqual([]);
    expect(r.out + r.err).not.toContain(NEIGHBOUR_NAME);
    expect(r.out + r.err).not.toContain(RESTAURANT_NAME);
    expect(await snapshot(tenantB)).toEqual(beforeB);
  });

  it('refuses a second import into the restaurant it has just set up', async () => {
    const first = await onboard(['--dir', DIR, '--apply']);
    expect(first.code).toBe(0);
    const tenantA = tenantIdIn(first.out);
    const beforeA = await snapshot(tenantA);

    const again = await onboard(['--dir', DIR, '--tenant', tenantA, '--apply']);
    expect(again.code).toBe(1);
    expect(again.writes).toEqual(['importMenu']);
    expect(await snapshot(tenantA)).toEqual(beforeA);
  });

  it('creates no restaurant when the given tenant does not exist', async () => {
    const unknown = randomUUID();
    const r = await onboard(['--dir', DIR, '--tenant', unknown, '--apply']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/gibt es kein Restaurant/);
    expect(r.err).not.toMatch(/unklar/i);
    expect(r.writes).toEqual([]);
    expect(r.newIds).toBe(0);
    expect(await snapshot(unknown)).toEqual({
      tenant: [],
      categories: [],
      menu: Object.fromEntries(MENU_TABLES.map((t) => [t, 0])),
      events: [],
      invitations: [],
      users: [],
    });
  });

  it('writes nothing and opens no connection in a dry run', async () => {
    const beforeB = await snapshot(tenantB);

    const r = await onboard(['--dir', DIR]);
    expect(r.code).toBe(0);
    expect(r.writes).toEqual([]);
    // Ohne vergebene ID kann es auch kein neues Restaurant geben.
    expect(r.newIds).toBe(0);
    expect(r.out).toMatch(/Probelauf: nichts geschrieben/);
    expect(await snapshot(tenantB)).toEqual(beforeB);

    const intoB = await onboard(['--dir', DIR, '--tenant', tenantB], neighbourFolder());
    expect(intoB.code).toBe(0);
    expect(intoB.writes).toEqual([]);
    expect(await snapshot(tenantB)).toEqual(beforeB);
  });

  async function contactOf(tenantId: string) {
    return query(
      tenantId,
      `select street_line, postal_code, city, phone from tenants where id = $1`,
    );
  }

  async function contactEvents(tenantId: string) {
    return query<{ actor: string; payload: Record<string, unknown> }>(
      tenantId,
      `select actor, payload from order_events
        where tenant_id = $1 and type = 'tenant.contact_changed'`,
    );
  }

  async function openInvitations(tenantId: string) {
    return query<{ purpose: string; used_at: Date | null }>(
      tenantId,
      `select purpose, used_at from invitations where tenant_id = $1`,
    );
  }

  it('writes address and phone of the new restaurant together with its menu, and leaves the other alone', async () => {
    const beforeB = await snapshot(tenantB);

    const r = await onboard(
      ['--dir', DIR, '--apply'],
      templateFolder(restaurantCsvWithContact(TEST_CONTACT, restaurantName)),
    );
    expect(r.code).toBe(0);
    const tenantA = tenantIdIn(r.out);
    for (const value of Object.values(TEST_CONTACT)) {
      expect(r.out + r.err).not.toContain(value);
    }

    expect(await contactOf(tenantA)).toEqual([TEST_CONTACT]);
    // Das Ereignis nennt nur die Felder, nie die Werte; geschrieben hat das Betreiber-Werkzeug.
    expect(await contactEvents(tenantA)).toEqual([
      { actor: 'system', payload: { fields: ['street_line', 'postal_code', 'city', 'phone'] } },
    ]);
    expect((await menuCounts(tenantA)).menu_items).toBe(TEMPLATE_COUNTS.items);
    expect(await snapshot(tenantB)).toEqual(beforeB);
  });

  it('leaves address and phone unset when restaurant.csv has none', async () => {
    const r = await onboard(['--dir', DIR, '--apply']);
    expect(r.code).toBe(0);
    const tenantA = tenantIdIn(r.out);
    expect(await contactOf(tenantA)).toEqual([
      { street_line: null, postal_code: null, city: null, phone: null },
    ]);
    expect(await contactEvents(tenantA)).toEqual([]);
  });

  it('changes no address or phone when the import is refused', async () => {
    const beforeB = await snapshot(tenantB);

    const r = await onboard(
      ['--dir', DIR, '--tenant', tenantB, '--apply'],
      templateFolder(
        restaurantCsvWithContact(TEST_CONTACT, NEIGHBOUR_NAME, 'Europe/Vienna', '05:00'),
      ),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain('menu_not_empty');
    expect(r.writes).toEqual(['importMenu']);
    expect(await snapshot(tenantB)).toEqual(beforeB);
    expect(await contactEvents(tenantB)).toEqual([]);
  });

  it('adds address and phone to an existing restaurant, keeps what the file leaves empty, and touches only that one', async () => {
    const beforeB = await snapshot(tenantB);
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: restaurantName,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 907',
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    const existing = created.tenantId;
    const keptPhone = '+49 30 23125 111';
    const before = await withTenant(existing, (tx) =>
      setTenantContact(tx, {
        role: 'owner',
        actor: OWNER_ACTOR,
        street_line: null,
        postal_code: null,
        city: null,
        phone: keptPhone,
      }),
    );
    if (!before.ok) throw new Error(`setTenantContact: ${before.error}`);

    const r = await onboard(
      ['--dir', DIR, '--tenant', existing, '--apply'],
      templateFolder(restaurantCsvWithContact({ ...TEST_CONTACT, phone: '' }, restaurantName)),
    );
    expect(r.code).toBe(0);
    expect(r.writes).toEqual(['importMenu']);
    expect(r.out + r.err).not.toContain(keptPhone);

    expect(await contactOf(existing)).toEqual([{ ...TEST_CONTACT, phone: keptPhone }]);
    // Das Ereignis des Befehls nennt nur, was er gesetzt hat.
    expect((await contactEvents(existing)).filter((e) => e.actor === 'system')).toEqual([
      { actor: 'system', payload: { fields: ['street_line', 'postal_code', 'city'] } },
    ]);
    expect((await menuCounts(existing)).menu_items).toBe(TEMPLATE_COUNTS.items);
    expect(await snapshot(tenantB)).toEqual(beforeB);
    expect(await contactEvents(tenantB)).toEqual([]);
  });

  async function transferPhoneOf(tenantId: string) {
    return query<{ transfer_phone: string | null }>(
      tenantId,
      `select transfer_phone from tenants where id = $1`,
    );
  }

  async function existingRestaurant(
    transferPhone: string,
    options: { readonly unset?: boolean; readonly phone?: string } = {},
  ): Promise<string> {
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: restaurantName,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: transferPhone,
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    // Ein Restaurant aus der Zeit vor der Pflicht (wie der Pilot) hat noch keine zweite Nummer.
    if (options.unset === true || options.phone !== undefined) {
      await runAsTenant(migrator, created.tenantId, () =>
        migrator.query(
          `update tenants
              set transfer_phone = case when $2 then null else transfer_phone end,
                  phone = coalesce($3, phone)
            where id = $1`,
          [created.tenantId, options.unset === true, options.phone ?? null],
        ),
      );
    }
    return created.tenantId;
  }

  async function transferEvents(tenantId: string) {
    return query<{ actor: string; payload: Record<string, unknown> }>(
      tenantId,
      `select actor, payload from order_events
        where tenant_id = $1 and type = 'tenant.transfer_phone_changed'`,
    );
  }

  const NOT_TAKEN = 'Durchstellnummer abweichend, nicht übernommen (ändert der Inhaber)';

  // Die zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Hat das Restaurant schon eine, überschreibt der Import sie
  // nie, auch wenn restaurant.csv eine andere nennt; er sagt es, ohne eine Nummer zu nennen.
  it('keeps a different transfer phone of an existing restaurant, says so, and leaves the neighbour alone', async () => {
    const existing = await existingRestaurant('+49 30 23125 931');
    const neighbourBefore = await transferPhoneOf(tenantB);

    const r = await onboard(
      ['--dir', DIR, '--tenant', existing, '--apply'],
      templateFolder(restaurantCsvWithContact(TEST_CONTACT, restaurantName)),
    );
    expect(r.code).toBe(0);
    expect(r.out + r.err).toContain(NOT_TAKEN);
    expect(searchableFor(r.out + r.err, '23125')).not.toContain('23125');
    expect(r.out + r.err).not.toMatch(/\+49\d/);
    expect(await transferPhoneOf(existing)).toEqual([{ transfer_phone: '+493023125931' }]);
    expect(await transferEvents(existing)).toEqual([]);
    expect(await transferPhoneOf(tenantB)).toEqual(neighbourBefore);
  });

  it('says nothing about the transfer phone when restaurant.csv names the stored one', async () => {
    const existing = await existingRestaurant(TEST_TRANSFER_PHONE);

    const r = await onboard(['--dir', DIR, '--tenant', existing, '--apply']);
    expect(r.code).toBe(0);
    expect(r.out + r.err).not.toContain('Durchstellnummer');
    expect(await transferEvents(existing)).toEqual([]);
  });

  it('sets the transfer phone of restaurant.csv on an existing restaurant without one, and only there', async () => {
    const existing = await existingRestaurant('+49 30 23125 933', { unset: true });
    const neighbourBefore = await transferPhoneOf(tenantB);

    const r = await onboard(['--dir', DIR, '--tenant', existing, '--apply']);
    expect(r.code).toBe(0);
    expect(searchableFor(r.out + r.err, '23125')).not.toContain('23125');
    expect(r.out + r.err).not.toContain(NOT_TAKEN);
    expect(await transferPhoneOf(existing)).toEqual([{ transfer_phone: '+493023125919' }]);
    // Gesetzt hat das Betreiber-Werkzeug, wie bei Adresse und Telefon; das Ereignis nennt die Nummer nicht.
    expect(await transferEvents(existing)).toEqual([
      { actor: 'system', payload: { previously_set: false } },
    ]);
    expect(await transferPhoneOf(tenantB)).toEqual(neighbourBefore);
    expect(await transferEvents(tenantB)).toEqual([]);
  });

  it('refuses typed and changes nothing when the transfer phone of restaurant.csv is the stored phone', async () => {
    const existing = await existingRestaurant('+49 30 23125 934', {
      unset: true,
      phone: '030 23125 919',
    });
    const before = await snapshot(existing);

    const r = await onboard(['--dir', DIR, '--tenant', existing, '--apply']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('same_as_main_phone');
    expect(r.err).toContain('Durchstellnummer');
    expect(r.err).not.toContain('Invariante');
    expect(searchableFor(r.out + r.err, '23125')).not.toContain('23125');
    expect(await snapshot(existing)).toEqual(before);
    expect(await transferPhoneOf(existing)).toEqual([{ transfer_phone: null }]);
  });

  it('refuses typed, names the column and changes nothing when the phone of restaurant.csv is the transfer phone', async () => {
    const existing = await existingRestaurant('+49 30 23125 932');
    const before = await snapshot(existing);

    const r = await onboard(
      ['--dir', DIR, '--tenant', existing, '--apply'],
      templateFolder(
        restaurantCsvWithContact({ ...TEST_CONTACT, phone: '030 23125 932' }, restaurantName),
      ),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain('same_as_main_phone');
    expect(r.err).toContain('Telefon');
    expect(r.err).not.toContain('Invariante');
    expect(r.err).not.toContain('unklar');
    expect(searchableFor(r.out + r.err, '23125')).not.toContain('23125');
    expect(await snapshot(existing)).toEqual(before);
  });

  // Der Pilot hat schon eine Karte, aber noch keine zweite Nummer; eine Oberflaeche fuer den Inhaber gibt es noch nicht.
  it('sets the missing transfer phone of a restaurant whose menu is in, and leaves the menu alone', async () => {
    const existing = await existingRestaurant('+49 30 23125 936', { unset: true });
    const first = await onboard(['--dir', DIR, '--tenant', existing, '--apply']);
    expect(first.code).toBe(0);
    await runAsTenant(migrator, existing, () =>
      migrator.query(`update tenants set transfer_phone = null where id = $1`, [existing]),
    );
    const menuBefore = await menuCounts(existing);
    const neighbourBefore = await transferPhoneOf(tenantB);

    const r = await onboard(['--dir', DIR, '--tenant', existing, '--apply']);
    expect(r.err).toContain('menu_not_empty');
    expect(r.out + r.err).toContain('Durchstellnummer gesetzt');
    expect(searchableFor(r.out + r.err, '23125')).not.toContain('23125');
    expect(await transferPhoneOf(existing)).toEqual([{ transfer_phone: '+493023125919' }]);
    expect(await menuCounts(existing)).toEqual(menuBefore);
    expect(await transferPhoneOf(tenantB)).toEqual(neighbourBefore);
  });

  it('keeps a transfer phone the owner saves while the import is running', async () => {
    const existing = await existingRestaurant('+49 30 23125 937', { unset: true });
    const ownerNumber = '+49 30 23125 938';

    // Der Inhaber hat seine Nummer geschrieben, aber noch nicht gespeichert: Seine Transaktion haelt die Zeile.
    const written = deferred<number>();
    const mayCommit = deferred<void>();
    const owner = withTenant(existing, async (tx) => {
      const set = await setTenantTransferPhone(tx, {
        role: 'owner',
        actor: OWNER_ACTOR,
        transfer_phone: ownerNumber,
      });
      const backend = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      written.resolve(backend.rows[0]?.pid ?? 0);
      await mayCommit.promise;
      return set;
    });
    const ownerPid = await Promise.race([
      written.promise,
      owner.then(() =>
        Promise.reject(new Error('owner transaction ended before the import started')),
      ),
    ]);

    let importEnded = false;
    const importing = onboard(['--dir', DIR, '--tenant', existing, '--apply']).finally(() => {
      importEnded = true;
    });
    try {
      for (;;) {
        const blocked = await migrator.query<{ n: number }>(
          `select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`,
          [ownerPid],
        );
        if ((blocked.rows[0]?.n ?? 0) > 0) break;
        if (importEnded) throw new Error('import ended without waiting for the owner');
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      mayCommit.resolve();
    }
    const saved = await owner;
    if (!saved.ok) throw new Error(`setTenantTransferPhone: ${saved.error}`);

    const r = await importing;
    expect(r.code).toBe(0);
    expect(r.out + r.err).toContain(NOT_TAKEN);
    expect(await transferPhoneOf(existing)).toEqual([{ transfer_phone: '+493023125938' }]);
    expect(await transferEvents(existing)).toEqual([
      { actor: OWNER_ACTOR, payload: { previously_set: false } },
    ]);
  });

  it('keeps a phone number the owner saves while the import is running', async () => {
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: restaurantName,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 907',
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    const existing = created.tenantId;
    const ownerPhone = '+49 30 23125 222';

    // Der Inhaber hat sein Telefon geschrieben, aber noch nicht gespeichert: Seine Transaktion hält die Zeile.
    const written = deferred<number>();
    const mayCommit = deferred<void>();
    const owner = withTenant(existing, async (tx) => {
      const set = await setTenantContact(tx, {
        role: 'owner',
        actor: OWNER_ACTOR,
        street_line: null,
        postal_code: null,
        city: null,
        phone: ownerPhone,
      });
      const backend = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      written.resolve(backend.rows[0]?.pid ?? 0);
      await mayCommit.promise;
      return set;
    });
    // Scheitert der Inhaber vor dem Schreiben, endet der Test hier, statt zu warten.
    const ownerPid = await Promise.race([
      written.promise,
      owner.then(() =>
        Promise.reject(new Error('owner transaction ended before the import started')),
      ),
    ]);

    let importEnded = false;
    const importing = onboard(
      ['--dir', DIR, '--tenant', existing, '--apply'],
      templateFolder(restaurantCsvWithContact({ ...TEST_CONTACT, phone: '' }, restaurantName)),
    ).finally(() => {
      importEnded = true;
    });
    try {
      // Erst wenn der Import an der Zeile wartet, die der Inhaber hält, speichert der Inhaber.
      for (;;) {
        const blocked = await migrator.query<{ n: number }>(
          `select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`,
          [ownerPid],
        );
        if ((blocked.rows[0]?.n ?? 0) > 0) break;
        if (importEnded) throw new Error('import ended without waiting for the owner');
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      mayCommit.resolve();
    }
    const saved = await owner;
    if (!saved.ok) throw new Error(`setTenantContact: ${saved.error}`);

    const r = await importing;
    expect(r.code).toBe(0);
    expect(await contactOf(existing)).toEqual([{ ...TEST_CONTACT, phone: ownerPhone }]);
  });

  it('issues the owner invitation later for a restaurant whose menu is in, without importing again', async () => {
    const beforeB = await snapshot(tenantB);
    const first = await onboard(['--dir', DIR, '--apply']);
    expect(first.code).toBe(0);
    const tenantA = tenantIdIn(first.out);
    const menuBefore = await menuCounts(tenantA);
    expect(await openInvitations(tenantA)).toEqual([]);

    const later = await onboard(['--dir', DIR, '--tenant', tenantA, '--invite']);
    expect(later.code).toBe(0);
    expect(later.out).toMatch(/\/einladung#t=/);
    expect(later.writes).toEqual(['createInvitation']);
    expect(await openInvitations(tenantA)).toEqual([{ purpose: 'owner_setup', used_at: null }]);
    expect(await menuCounts(tenantA)).toEqual(menuBefore);
    // Der neue Inhaber gehört nur zu diesem Restaurant; der Nachbar bleibt, wie er war.
    expect(await query(tenantA, `select id from users where tenant_id = $1`)).toHaveLength(1);
    expect(await snapshot(tenantB)).toEqual(beforeB);

    // Die ausgegebene Nutzer-ID ist die des Inhabers genau dieses Restaurants, und seine Einladung hängt an ihr.
    const printedUserId = /Nutzer-ID\s+([0-9a-f-]{36})/.exec(later.out)?.[1];
    if (printedUserId === undefined) throw new Error('no user id on stdout');
    expect(
      await query(tenantA, `select id from users where tenant_id = $1 and role = 'owner'`),
    ).toEqual([{ id: printedUserId }]);
    expect(await query(tenantA, `select user_id from invitations where tenant_id = $1`)).toEqual([
      { user_id: printedUserId },
    ]);
    // Aus Sicht des Nachbarn gibt es diese Person nicht.
    const seenFromB = await withTenant(tenantB, async (tx) => {
      const res = await tx.execute(sql`select id from users where id = ${printedUserId}`);
      return res.rows;
    });
    expect(seenFromB).toEqual([]);

    // Ein zweiter Aufruf stellt keine zweite Einladung aus.
    const again = await onboard(['--dir', DIR, '--tenant', tenantA, '--invite']);
    expect(again.code).toBe(1);
    expect(again.err).toContain('owner_exists');
    expect(again.out).not.toMatch(/\/einladung#t=/);
    expect(await openInvitations(tenantA)).toEqual([{ purpose: 'owner_setup', used_at: null }]);
    expect(await menuCounts(tenantA)).toEqual(menuBefore);
  });

  it('invites nobody into another restaurant than restaurant.csv describes', async () => {
    const beforeB = await snapshot(tenantB);

    const r = await onboard(['--dir', DIR, '--tenant', tenantB, '--invite']);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/passt nicht/);
    expect(r.writes).toEqual([]);
    expect(r.out + r.err).not.toContain(NEIGHBOUR_NAME);
    expect(await snapshot(tenantB)).toEqual(beforeB);
    expect(beforeB.invitations).toEqual([]);
  });

  it('invites nobody into a restaurant whose menu is still empty', async () => {
    const created = await createTenant(
      migrator,
      randomUUID(),
      {
        name: restaurantName,
        timezone: 'Europe/Berlin',
        business_day_cutoff: '04:00',
        transfer_phone: '+49 30 23125 907',
      },
      { now: () => NOW, newId: () => randomUUID() },
    );
    if (!created.ok) throw new Error(`createTenant: ${created.error}`);
    const empty = created.tenantId;

    const r = await onboard(['--dir', DIR, '--tenant', empty, '--invite']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('--apply');
    expect(r.writes).toEqual([]);
    expect(await openInvitations(empty)).toEqual([]);
    expect(await query(empty, `select id from users where tenant_id = $1`)).toEqual([]);
  });
});
