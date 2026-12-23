import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  isOpenAt,
  listDeliveryPlaces,
  previewOrder,
  readOrderingMenu,
  readTodayOrders,
  runDispatchPass,
  type OpeningWindow,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  DeliveryPlacesResponseSchema,
  MenuSearchResponseSchema,
  OrderingMenuSchema,
  isAwaitingPlace,
  OrderPreviewResponseSchema,
  RedeemInvitationResponseSchema,
  StreetSearchResponseSchema,
  type DeliveryPlace,
  type OrderingMenu,
  type OrderingMenuItem,
  type OrderPreviewResponse,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { createModuleRegistry } from '../src/modules.js';
import { SESSION_COOKIE } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';
// ADR 0035 D7: Das Testdaten-Kommando legt wiederholbar ein vorfuehrbares Restaurant an.
// `runSeed` ist der Kern dieses Kommandos (der Kommando-Wrapper, `pnpm seed`, setzt die DB zuvor
// zurueck — `runSeed` selbst NICHT). Die Tests setzen die DB bewusst NICHT zurueck: die DB-Testdateien
// laufen parallel, ein Reset hier loeste Deadlocks in fremden Dateien aus. Jeder Lauf
// legt einen eigenen Tenant an; geprueft wird tenant-bezogen. Alles Erfundene, erkennbar unecht (Rufnummern +49 30 23125 xxx).
//
// FESTGELEGTE SIGNATUR:
//   runSeed(migrator: DbClient, deps: SeedDeps): Promise<SeedSummary>
//   SeedDeps  = { now(): Date; newId(): string; randomBytes(size: number): Buffer }
//     -> Uhr, IDs und Zufall werden hereingereicht (deterministisch testbar).
//   SeedSummary = {
//     tenantId: string;
//     businessDate: string;           // YYYY-MM-DD, Ortszeit des Tenants
//     deviceToken: string;            // Klartext, genau einmal zurueckgegeben (nie geloggt)
//     staff: Array<{ userId: string; displayName: string; role: 'owner' | 'annahme'; pin: string }>;
//     menuItemCount: number;
//     orderCountByStatus: Record<string, number>;
//     streetCount: number;
//   }
//
// Rot heute, weil `apps/api/seed/run-seed.ts` noch nicht existiert (Importfehler) — und weil die
// Anmeldung erst unter `/api/auth/login` antwortet (Praefix aus S1).
import { runSeed, type SeedDeps } from '../seed/run-seed.js';

// Dienstag, 2026-10-13, 12:00 Europe/Berlin (CEST = UTC+2) -> 10:00 UTC. getUTCDay(Ortszeit) = 2 (Di).
// Zwei ganze Seeds brauchen schon ohne Last rund 3,5 Sekunden. Die Standardgrenze von 5 Sekunden wuerde
// unter Last an der Dauer scheitern, nicht am Verhalten.
const TWO_SEEDS_TIMEOUT_MS = 20_000;
const CLOCK = new Date('2026-10-13T10:00:00.000Z');
const EXPECTED_BUSINESS_DATE = '2026-10-13';

const deps: SeedDeps = {
  now: () => CLOCK,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

async function countOf(tenantId: string, query: ReturnType<typeof sql>): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ n: string }>(query);
    return Number(r.rows[0]?.n ?? '0');
  });
}

describe('runSeed (Testdaten-Kommando)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('legt ein vollstaendiges, vorfuehrbares Restaurant auf dem heutigen Geschaeftstag an', async () => {
    const summary = await runSeed(migrator, deps);

    // Tenant mit erkennbar erfundenem Namen.
    const tenantName = await withTenant(summary.tenantId, async (tx) => {
      const r = await tx.execute<{ name: string }>(
        sql`select name from tenants where id = ${summary.tenantId}`,
      );
      return r.rows[0]?.name ?? '';
    });
    expect(tenantName).toMatch(/erfunden/i);

    // Karte: Nummern, mindestens ein Artikel mit Groessen (>= 2 Varianten), mindestens ein Extra mit Aufpreis.
    expect(summary.menuItemCount).toBeGreaterThan(0);
    expect(await countOf(summary.tenantId, sql`select count(*)::text as n from menu_items`)).toBe(
      summary.menuItemCount,
    );
    expect(
      await countOf(
        summary.tenantId,
        sql`select count(*)::text as n from menu_items where item_number is not null`,
      ),
    ).toBeGreaterThan(0);
    const itemsWithSizes = await countOf(
      summary.tenantId,
      sql`select count(*)::text as n from (
             select item_id from menu_item_variants group by item_id having count(*) >= 2
           ) as mehrgroessig`,
    );
    expect(itemsWithSizes, 'mindestens ein Artikel mit >= 2 Groessen').toBeGreaterThan(0);
    expect(
      await countOf(
        summary.tenantId,
        sql`select count(*)::text as n from menu_option_variant_prices where surcharge_cents > 0`,
      ),
      'mindestens ein Extra mit Aufpreis',
    ).toBeGreaterThan(0);

    // Liefergebiet mit Strassen.
    expect(
      await countOf(
        summary.tenantId,
        sql`select count(*)::text as n from delivery_zones where postal_code is not null`,
      ),
      'Liefergebiet mit mindestens einer PLZ',
    ).toBeGreaterThan(0);
    expect(summary.streetCount).toBeGreaterThan(0);

    // Zur Uhrzeit des Testlaufs (Dienstag 12:00 Ortszeit) geoeffnet, geprueft mit der Regel des Kerns:
    // ein Fenster, das um Mitternacht endet, kann eine reine Zeitspalten-Abfrage nicht richtig lesen.
    const windows = await withTenant(summary.tenantId, async (tx) => {
      const r = await tx.execute<{ weekday: number; open_time: string; close_time: string }>(
        sql`select weekday, open_time::text as open_time, close_time::text as close_time
              from opening_hours`,
      );
      return r.rows.map((row) => ({
        weekday: Number(row.weekday),
        open_time: row.open_time,
        close_time: row.close_time,
      }));
    });
    expect(
      isOpenAt(CLOCK, 'Europe/Berlin', windows, []),
      'zur Uhrzeit des Testlaufs geoeffnet',
    ).toBe(true);

    // Personen: genau ein Inhaber und mindestens eine Annahme-Person, jede mit PIN.
    const owners = summary.staff.filter((s) => s.role === 'owner');
    const annahme = summary.staff.filter((s) => s.role === 'annahme');
    expect(owners).toHaveLength(1);
    expect(annahme.length).toBeGreaterThanOrEqual(1);
    for (const person of summary.staff) expect(person.pin).toMatch(/^\d{4,}$/);

    // Bestellungen in mindestens zwei Zustaenden, alle am heutigen Geschaeftstag.
    expect(summary.businessDate).toBe(EXPECTED_BUSINESS_DATE);
    const statuses = Object.keys(summary.orderCountByStatus);
    expect(statuses.length).toBeGreaterThanOrEqual(2);
    const businessDates = await withTenant(summary.tenantId, async (tx) => {
      const r = await tx.execute<{ d: string }>(
        sql`select distinct business_date::text as d from orders`,
      );
      return r.rows.map((row) => row.d);
    });
    expect(businessDates).toEqual([EXPECTED_BUSINESS_DATE]);
  });

  it('legt eine KI-Bestellung, Endzustaende inkl. ended_unpaid und eine Lieferung mit Adresse und Zone an', async () => {
    const summary = await runSeed(migrator, deps);

    // Mindestens eine KI-Bestellung (Kanal voice) — die Uebersicht zeigt „KI" vs. „Von Hand".
    const voiceOrders = await countOf(
      summary.tenantId,
      sql`select count(*)::text as n from orders where channel = 'voice'`,
    );
    expect(voiceOrders, 'mindestens eine KI-Bestellung (channel voice)').toBeGreaterThan(0);

    // Endzustaende inkl. ended_unpaid, damit „Erledigt heute" alle Grundfaelle zeigt.
    const statuses = Object.keys(summary.orderCountByStatus);
    expect(statuses).toContain('ended_unpaid');
    const endStates = statuses.filter((s) => s !== 'received');
    expect(endStates.length, 'mindestens zwei verschiedene Endzustaende').toBeGreaterThanOrEqual(2);

    // Mindestens eine Lieferung mit eingefrorener Adresse und zugeordneter Zone.
    const deliveryWithAddress = await countOf(
      summary.tenantId,
      sql`select count(*)::text as n
            from orders o
            join order_customer_details d on d.order_id = o.id
           where o.order_type = 'delivery'
             and o.delivery_zone_id is not null
             and d.delivery_street is not null`,
    );
    expect(deliveryWithAddress, 'mindestens eine Lieferung mit Adresse und Zone').toBeGreaterThan(
      0,
    );
  });

  // Eine Lieferung mit PLZ ist regulaer, auch ohne Strasse und Hausnummer (Q62). Damit der vorgefuehrte
  // Fall „kann nicht angezeigt werden“ kaputt bleibt, fehlt bei ihm auch die PLZ.
  it('laesst die unvollstaendige Lieferung auch ohne PLZ und damit unter den nicht anzeigbaren', async () => {
    const summary = await runSeed(migrator, deps);

    const rows = await withTenant(summary.tenantId, async (tx) => {
      const r = await tx.execute<{
        order_id: string;
        delivery_street: string | null;
        delivery_house_number: string | null;
        delivery_postal_code: string | null;
      }>(
        sql`select order_id, delivery_street, delivery_house_number, delivery_postal_code
              from order_customer_details
             where contact_name = 'Lieferung Unvollständig (erfunden)'`,
      );
      return r.rows;
    });
    expect(rows).toHaveLength(1);
    const [broken] = rows;
    expect(broken?.delivery_street).toBeNull();
    expect(broken?.delivery_house_number).toBeNull();
    expect(broken?.delivery_postal_code).toBeNull();

    const page = await withTenant(summary.tenantId, (tx) => readTodayOrders(tx, 'open', CLOCK));
    expect(page.incomplete.map((i) => i.id)).toContain(broken?.order_id);
    expect(page.orders.map((o) => o.id)).not.toContain(broken?.order_id);
  });

  // Ueber das echte `createOrder`, ohne nachtraegliches Entfernen: Vorgefuehrt wird, was der Eingang
  // wirklich anlegt (ADR 0040, Nachtrag 2026-11-04).
  it('legt eine Lieferung ohne Strasse und Hausnummer als regulaere Bestellung an', async () => {
    const summary = await runSeed(migrator, deps);

    const rows = await withTenant(summary.tenantId, async (tx) => {
      const r = await tx.execute<{
        order_id: string;
        delivery_street: string | null;
        delivery_house_number: string | null;
        delivery_postal_code: string | null;
        channel: string;
        delivery_zone_id: string | null;
        delivery_fee_cents: number | null;
      }>(
        sql`select d.order_id, d.delivery_street, d.delivery_house_number, d.delivery_postal_code,
                   o.channel, o.delivery_zone_id, o.delivery_fee_cents
              from order_customer_details d
              join orders o on o.id = d.order_id
             where d.contact_name = 'Lieferung ohne Straße (erfunden)'`,
      );
      return r.rows;
    });
    expect(rows).toHaveLength(1);
    const [gap] = rows;
    expect(gap?.delivery_street).toBeNull();
    expect(gap?.delivery_house_number).toBeNull();
    expect(gap?.delivery_postal_code).toMatch(UNREAL_POSTAL_CODE);
    expect(gap?.channel).toBe('manual');
    expect(gap?.delivery_zone_id).not.toBeNull();
    expect(gap?.delivery_fee_cents).not.toBeNull();

    const page = await withTenant(summary.tenantId, (tx) => readTodayOrders(tx, 'open', CLOCK));
    expect(page.incomplete.map((i) => i.id)).not.toContain(gap?.order_id);
    expect(page.orders.find((o) => o.id === gap?.order_id)).toMatchObject({
      delivery_address: { street: null, house_number: null },
      delivery_address_pending: true,
    });

    const actors = await withTenant(summary.tenantId, async (tx) => {
      const r = await tx.execute<{ actor: string }>(
        sql`select actor from order_events where order_id = ${gap?.order_id ?? null}`,
      );
      return r.rows.map((row) => row.actor);
    });
    expect(actors).toHaveLength(1);
    expect(actors[0]).toMatch(/^user:/);
  });

  it('hat genau eine offene Lieferung ohne Strasse und genau eine nicht anzeigbare Bestellung', async () => {
    const summary = await runSeed(migrator, deps);

    const page = await withTenant(summary.tenantId, (tx) => readTodayOrders(tx, 'open', CLOCK));
    const pending = page.orders.filter((o) => o.delivery_address_pending);
    expect(pending.map((o) => o.contact_name)).toEqual(['Lieferung ohne Straße (erfunden)']);
    expect(page.incomplete).toHaveLength(1);
  });

  it('legt Hand-Bestellungen quittiert an und laesst mindestens eine KI-Bestellung unquittiert', async () => {
    const summary = await runSeed(migrator, deps);

    // Wie der Eingang: von Hand angelegt ist quittiert; die KI-Bestellung wartet aufs Quittieren (K3).
    const manualTotal = await countOf(
      summary.tenantId,
      sql`select count(*)::text as n from orders where channel = 'manual'`,
    );
    const manualUnacknowledged = await countOf(
      summary.tenantId,
      sql`select count(*)::text as n from orders where channel = 'manual' and not acknowledged`,
    );
    expect(manualTotal, 'mindestens eine Hand-Bestellung').toBeGreaterThan(0);
    expect(manualUnacknowledged, 'keine unquittierte Hand-Bestellung').toBe(0);

    const voiceUnacknowledged = await countOf(
      summary.tenantId,
      sql`select count(*)::text as n from orders where channel = 'voice' and not acknowledged`,
    );
    expect(voiceUnacknowledged, 'mindestens eine unquittierte KI-Bestellung').toBeGreaterThan(0);
  });

  it('erlaubt die Anmeldung mit dem Geraete-Token und der PIN aus der Zusammenfassung', async () => {
    const summary = await runSeed(migrator, deps);
    const annahme = summary.staff.find((s) => s.role === 'annahme');
    expect(annahme).toBeDefined();
    if (annahme === undefined) throw new Error('keine Annahme-Person in der Zusammenfassung');

    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: summary.deviceToken, user_id: annahme.userId, pin: annahme.pin },
      });
      expect(res.statusCode).toBe(200);
      const json: unknown = res.json();
      // ADR 0036 D1: die Login-Antwort traegt kein shift_id mehr.
      expect(json).toMatchObject({ role: 'annahme' });
      // Weder Geraete-Token noch PIN tauchen in der Antwort auf.
      expect(res.body).not.toContain(summary.deviceToken);
      expect(searchableFor(res.body, annahme.pin)).not.toContain(annahme.pin);
    } finally {
      await app.close();
    }
  });

  // ADR 0027 N1: genau ein Inhaber. Der Link gehoert deshalb zum Inhaber der Testdaten (`owner_reset`), es
  // entsteht keine zweite Inhaber-Person.
  it('stellt einen einmaligen Einrichtungs-Link fuer den einen Inhaber aus', async () => {
    const summary = await runSeed(migrator, deps);
    const owner = summary.staff.find((s) => s.role === 'owner');
    if (owner === undefined) throw new Error('kein Inhaber in der Zusammenfassung');

    const match = /^\/einladung#t=(.+)$/.exec(summary.invitationLink);
    const token = match?.[1];
    if (token === undefined) throw new Error('Link ohne Token im Fragment');

    const app = buildApp({ deps });
    try {
      const redeemed = await app.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        payload: { token, pin: '8642' },
      });
      expect(redeemed.statusCode).toBe(200);
      const device = RedeemInvitationResponseSchema.parse(redeemed.json());
      expect(device.user_id).toBe(owner.userId);

      const again = await app.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        payload: { token, pin: '8642' },
      });
      expect(again.statusCode).toBe(409);

      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: device.device_token, user_id: owner.userId, pin: '8642' },
      });
      expect(login.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    expect(
      await countOf(
        summary.tenantId,
        sql`select count(*)::text as n from users where role = 'owner'`,
      ),
    ).toBe(1);
  });

  it(
    'ergibt zweimal hintereinander dieselbe Struktur (wiederholbar)',
    async () => {
      const first = await runSeed(migrator, deps);
      const second = await runSeed(migrator, deps);

      // Gleiche Struktur (IDs und Token duerfen sich unterscheiden, Zaehler und Form nicht).
      expect(second.menuItemCount).toBe(first.menuItemCount);
      expect(second.streetCount).toBe(first.streetCount);
      expect(second.businessDate).toBe(first.businessDate);
      expect(second.orderCountByStatus).toEqual(first.orderCountByStatus);
      expect(second.staff.map((s) => s.role).sort()).toEqual(first.staff.map((s) => s.role).sort());
    },
    TWO_SEEDS_TIMEOUT_MS,
  );
});

// Die Testdaten muessen jede Vorfuehrung der Seite „Bestellung von Hand" tragen. Geprueft wird ueber
// die Lesewege, die das Tablet nutzt — angemeldet mit Geraet und PIN aus der Zusammenfassung, so wie
// bei der Vorfuehrung. Keine festen PLZ, Namen oder Preise: der Test fragt, was die Lesewege zeigen.

function sessionCookieOf(setCookie: string | string[] | undefined): string {
  const all = Array.isArray(setCookie) ? setCookie : setCookie === undefined ? [] : [setCookie];
  for (const cookie of all) {
    const pair = cookie.split(';')[0];
    if (pair?.startsWith(`${SESSION_COOKIE}=`)) return pair;
  }
  throw new Error('Anmeldung lieferte keine Sitzung');
}

function itemsOf(menu: OrderingMenu): OrderingMenuItem[] {
  return menu.categories.flatMap((category) => category.items);
}

function firstVariantId(item: OrderingMenuItem): string {
  const variant = item.variants[0];
  if (variant === undefined) throw new Error('Artikel ohne Groesse auf der Karte');
  return variant.id;
}

// Der guenstigste bestellbare Artikel ohne Extras — damit laesst sich jeder Mindestwert unterschreiten.
function cheapestAvailable(menu: OrderingMenu): {
  readonly item: OrderingMenuItem;
  readonly variantId: string;
  readonly priceCents: number;
} {
  let best: { item: OrderingMenuItem; variantId: string; priceCents: number } | undefined;
  for (const item of itemsOf(menu).filter((i) => i.available)) {
    for (const variant of item.variants) {
      if (best === undefined || variant.price_cents < best.priceCents) {
        best = { item, variantId: variant.id, priceCents: variant.price_cents };
      }
    }
  }
  if (best === undefined) throw new Error('kein bestellbarer Artikel auf der Karte');
  return best;
}

function addressOf(place: DeliveryPlace): { postal_code: string; city_district?: string } {
  // Wie die Annahme: PLZ der Zone, Zonenname als Ortsteil (ADR 0053).
  return { postal_code: place.postal_code, city_district: place.name };
}

// Je Zone ein Ort, ueber den die Vorschau die Zone aufloest.
function onePlacePerZone(list: readonly DeliveryPlace[]): DeliveryPlace[] {
  const byZone = new Map<string, DeliveryPlace>();
  for (const place of list) if (!byZone.has(place.zone_id)) byZone.set(place.zone_id, place);
  return [...byZone.values()];
}

describe('runSeed (Testdaten fuer die Bestellung von Hand)', () => {
  let migrator: DbClient;
  // Optional, damit ein Fehler in `beforeAll` nicht vom Aufraeumen verdeckt wird.
  let app: ReturnType<typeof buildApp> | undefined;
  let cookie: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    const summary = await runSeed(migrator, deps);
    const counter = summary.staff.find((s) => s.role === 'annahme');
    if (counter === undefined) throw new Error('keine Annahme-Person in der Zusammenfassung');
    const started = buildApp({ deps });
    app = started;
    const login = await started.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { device_token: summary.deviceToken, user_id: counter.userId, pin: counter.pin },
    });
    expect(login.statusCode).toBe(200);
    cookie = sessionCookieOf(login.headers['set-cookie']);
  });

  afterAll(async () => {
    await app?.close();
    await closeQuietly(migrator);
  });

  function server(): ReturnType<typeof buildApp> {
    if (app === undefined) throw new Error('Server nicht gestartet');
    return app;
  }

  async function menu(): Promise<OrderingMenu> {
    const res = await server().inject({ method: 'GET', url: '/api/menu', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    return OrderingMenuSchema.parse(res.json());
  }

  async function searchMenu(query: string) {
    const res = await server().inject({
      method: 'POST',
      url: '/api/menu/search',
      headers: { cookie },
      payload: { query },
    });
    expect(res.statusCode).toBe(200);
    return MenuSearchResponseSchema.parse(res.json()).suggestions;
  }

  async function places() {
    const res = await server().inject({
      method: 'GET',
      url: '/api/delivery-places',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return DeliveryPlacesResponseSchema.parse(res.json());
  }

  async function searchStreets(prefix: string) {
    const res = await server().inject({
      method: 'POST',
      url: '/api/streets/search',
      headers: { cookie },
      payload: { prefix },
    });
    expect(res.statusCode).toBe(200);
    return StreetSearchResponseSchema.parse(res.json()).suggestions;
  }

  async function preview(draft: OrderQuoteDraft): Promise<OrderPreviewResponse> {
    const res = await server().inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { cookie },
      payload: draft,
    });
    expect(res.statusCode).toBe(200);
    return OrderPreviewResponseSchema.parse(res.json());
  }

  it('liefert Karte und Orte ohne Pflege-Hinweise', async () => {
    expect((await menu()).incomplete).toEqual([]);
    const listed = await places();
    expect(listed.incomplete).toEqual([]);
    expect(listed.places.length).toBeGreaterThan(0);
  });

  it('bietet mehrere Lieferzonen mit verschiedener Gebuehr und verschiedenem Mindestwert an', async () => {
    const zones = onePlacePerZone((await places()).places);
    expect(zones.length, 'mindestens zwei Lieferzonen mit waehlbarem Ort').toBeGreaterThanOrEqual(
      2,
    );

    const cheapest = cheapestAvailable(await menu());
    const fees = new Set<number>();
    const minimums = new Set<number>();
    for (const place of zones) {
      const result = await preview({
        order_type: 'delivery',
        items: [{ item_id: cheapest.item.id, variant_id: cheapest.variantId, quantity: 1 }],
        delivery_address: addressOf(place),
      });
      if (
        !result.quote.open ||
        result.quote.order_type !== 'delivery' ||
        isAwaitingPlace(result.quote.delivery) ||
        !result.quote.delivery.ok
      ) {
        throw new Error('Vorschau loest den angebotenen Ort nicht zu seiner Zone auf');
      }
      expect(result.quote.delivery.terms.zone_id).toBe(place.zone_id);
      fees.add(result.quote.delivery.terms.delivery_fee_cents);
      minimums.add(result.quote.delivery.terms.min_order_cents);
    }
    expect(fees.size, 'verschiedene Liefergebuehren').toBeGreaterThanOrEqual(2);
    expect(minimums.size, 'verschiedene Mindestbestellwerte').toBeGreaterThanOrEqual(2);
  });

  it('meldet in jeder Zone unter dem Mindestwert den Fehlbetrag und nimmt ab dem Mindestwert an', async () => {
    const zones = onePlacePerZone((await places()).places);
    expect(zones.length, 'mindestens zwei Lieferzonen mit waehlbarem Ort').toBeGreaterThanOrEqual(
      2,
    );
    const cheapest = cheapestAvailable(await menu());

    for (const place of zones) {
      const below = await preview({
        order_type: 'delivery',
        items: [{ item_id: cheapest.item.id, variant_id: cheapest.variantId, quantity: 1 }],
        delivery_address: addressOf(place),
      });
      expect(below.verdict).toEqual({ ok: false, error: 'below_minimum_order' });
      if (
        below.quote.order_type !== 'delivery' ||
        below.quote.charge === null ||
        isAwaitingPlace(below.quote.delivery) ||
        !below.quote.delivery.ok
      ) {
        throw new Error('Vorschau unter dem Mindestwert ohne Lieferbetrag');
      }
      const { min_order_cents: minimum, delivery_fee_cents: fee } = below.quote.delivery.terms;
      expect(below.quote.charge.minimum_order_shortfall_cents).toBe(minimum - cheapest.priceCents);

      const quantity = Math.ceil(minimum / cheapest.priceCents);
      const enough = await preview({
        order_type: 'delivery',
        items: [{ item_id: cheapest.item.id, variant_id: cheapest.variantId, quantity }],
        delivery_address: addressOf(place),
      });
      expect(enough.verdict).toEqual({ ok: true });
      expect(enough.quote.charge?.computed_total_cents).toBe(quantity * cheapest.priceCents + fee);
    }
  });

  it('fuehrt jede Zone unter ihrem Namen, eindeutig', async () => {
    const names = (await places()).places.map((p) => p.name);
    expect(names.length, 'mindestens eine Zone').toBeGreaterThan(0);
    expect(new Set(names).size, 'jeder Name nur einmal').toBe(names.length);
  });

  it('fuehrt zwei Zonen auf derselben PLZ, die ihr Name unterscheidet, und eine Zone allein auf ihrer PLZ', async () => {
    const listed = (await places()).places;
    const byPostal = new Map<string, Set<string>>();
    for (const place of listed) {
      const names = byPostal.get(place.postal_code) ?? new Set<string>();
      names.add(place.name);
      byPostal.set(place.postal_code, names);
    }
    expect(
      [...byPostal.values()].some((names) => names.size >= 2),
      'eine PLZ mit zwei Zonen verschiedenen Namens',
    ).toBe(true);
    expect(
      [...byPostal.values()].some((names) => names.size === 1),
      'eine Zone allein auf ihrer PLZ',
    ).toBe(true);
  });

  it('schlaegt zu „Lin" mehrere Strassen vor, eine davon mit eindeutiger Zone auf der geteilten PLZ', async () => {
    const listed = (await places()).places;
    const offered = new Map(listed.map((p) => [p.zone_id, p]));
    const suggestions = (await searchStreets('Lin')).filter((s) => s.street.startsWith('Lin'));
    expect(suggestions.length, 'mehrere Vorschlaege fuer die Auswahlliste').toBeGreaterThanOrEqual(
      2,
    );

    const withPlace = suggestions.flatMap((s) => {
      const place = s.zone_id === null ? undefined : offered.get(s.zone_id);
      return place === undefined ? [] : [place];
    });
    expect(withPlace.length, 'mindestens ein Vorschlag mit eindeutigem Ort').toBeGreaterThan(0);
    const shared = (postal: string) => listed.filter((p) => p.postal_code === postal).length > 1;
    expect(
      withPlace.some((place) => shared(place.postal_code)),
      'ein Vorschlag, dessen Zone sich die PLZ mit einer anderen teilt',
    ).toBe(true);
  });

  it('schlaegt zu „Lin" so viele Strassen vor, dass die Vorschlagsliste scrollt', async () => {
    const suggestions = (await searchStreets('Lin')).filter((s) => s.street.startsWith('Lin'));
    expect(suggestions.length, 'mindestens sechs Vorschlaege').toBeGreaterThanOrEqual(6);
  });

  it('schlaegt zu „Lin" auch eine Strasse im Liefergebiet ohne eindeutigen Ort vor', async () => {
    const offeredPostals = new Set((await places()).places.map((p) => p.postal_code));
    const suggestions = (await searchStreets('Lin')).filter((s) => s.street.startsWith('Lin'));
    const withoutPlace = suggestions.filter((s) => s.zone_id === null);
    expect(
      withoutPlace.length,
      'ein Vorschlag, bei dem die Annahme den Ort waehlt',
    ).toBeGreaterThan(0);
    expect(
      withoutPlace.some((s) => offeredPostals.has(s.postal_code)),
      'in einer PLZ, in die geliefert wird',
    ).toBe(true);
  });

  it('findet unter „23" einen bestellbaren Artikel mit Groessen und Aufpreisen je Groesse', async () => {
    const hit = (await searchMenu('23')).find((s) => s.item_number === '23');
    expect(hit, 'Artikel mit Nummer 23').toBeDefined();
    expect(hit?.available).toBe(true);

    const item = itemsOf(await menu()).find((i) => i.id === hit?.item_id);
    if (item === undefined) throw new Error('Artikel 23 fehlt auf der Karte');
    expect(item.variants.length, 'mindestens zwei Groessen').toBeGreaterThanOrEqual(2);
    const sizes = item.variants.map((v) => v.id);
    const pricedPerSize = item.options.filter((option) => {
      const covered = new Set(option.surcharges.map((s) => s.variant_id));
      const amounts = new Set(option.surcharges.map((s) => s.surcharge_cents));
      return sizes.every((id) => covered.has(id)) && amounts.size >= 2;
    });
    expect(pricedPerSize.length, 'ein Extra mit verschiedenem Aufpreis je Groesse').toBeGreaterThan(
      0,
    );
  });

  it('zeigt einen Artikel „aus" auf Karte und in der Suche, die Vorschau lehnt ihn ab', async () => {
    const soldOut = itemsOf(await menu()).find((i) => !i.available);
    if (soldOut === undefined) throw new Error('kein Artikel „aus" auf der Karte');
    if (soldOut.item_number === null) throw new Error('Artikel „aus" ohne Nummer');

    const hit = (await searchMenu(soldOut.item_number)).find((s) => s.item_id === soldOut.id);
    expect(hit?.available).toBe(false);

    const result = await preview({
      order_type: 'pickup',
      items: [{ item_id: soldOut.id, variant_id: firstVariantId(soldOut), quantity: 1 }],
    });
    expect(result.verdict).toEqual({ ok: false, error: 'item_unavailable' });
  });

  it('erwartet beim Mitnehmen einen Namen, damit der Hinweis vorfuehrbar ist', async () => {
    const cheapest = cheapestAvailable(await menu());
    const result = await preview({
      order_type: 'takeaway',
      items: [{ item_id: cheapest.item.id, variant_id: cheapest.variantId, quantity: 1 }],
    });
    expect(result.verdict).toEqual({ ok: true });
    expect(result.contact_name_expected).toBe(true);
  });

  it(
    'ergibt zweimal hintereinander dieselben Orte und dieselbe Karte',
    async () => {
      const shapeOf = async (tenantId: string) =>
        withTenant(tenantId, async (tx) => {
          const listed = await listDeliveryPlaces(tx);
          const ordering = await readOrderingMenu(tx);
          return {
            zoneNames: listed.places.map((p) => p.name).sort(),
            zones: new Set(listed.places.map((p) => p.zone_id)).size,
            items: itemsOf(ordering)
              .map((i) => `${i.item_number ?? ''}|${String(i.available)}|${i.variants.length}`)
              .sort(),
          };
        });

      const first = await shapeOf((await runSeed(migrator, deps)).tenantId);
      const second = await shapeOf((await runSeed(migrator, deps)).tenantId);
      expect(first.zoneNames.length, 'Zonen').toBeGreaterThan(0);
      expect(second).toEqual(first);
    },
    TWO_SEEDS_TIMEOUT_MS,
  );
});

// Vorfuehrung und Ende-zu-Ende-Lauf duerfen nicht von der Uhrzeit abhaengen: das Testrestaurant ist an
// jedem Tag rund um die Uhr offen, auch kurz vor und kurz nach Mitternacht. Geprueft wird mit der
// Oeffnungsregel des Kerns und hereingereichter Uhr, nicht mit eigener Zeitlogik.
// Liefer-PLZ sind erkennbar unecht (Bereich 999xx), keine echte PLZ eines Ortes.

const UNREAL_POSTAL_CODE = /^999\d{2}$/;
const MINUTE_MS = 60 * 1000;

// Mo 2026-11-02 bis So 2026-11-08 in Europe/Berlin (MEZ = UTC+1): Ortszeit = UTC + 1 h.
const WINTER_WEEK_START_UTC = Date.parse('2026-11-01T23:00:00.000Z');
// Woche um das Ende der Sommerzeit (So 2026-10-25, 03:00 MESZ -> 02:00 MEZ).
const DST_WEEK_START_UTC = Date.parse('2026-10-20T00:00:00.000Z');

function localWeekday(at: Date): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', weekday: 'short' }).format(
    at,
  );
}

function localTime(at: Date): string {
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(at);
}

describe('runSeed (Oeffnungszeiten und Liefer-PLZ)', () => {
  let migrator: DbClient;
  let tenantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantId = (await runSeed(migrator, deps)).tenantId;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function openingWindows(): Promise<readonly OpeningWindow[]> {
    return withTenant(tenantId, async (tx) => {
      const r = await tx.execute<{ weekday: number; open_time: string; close_time: string }>(
        sql`select weekday, open_time::text as open_time, close_time::text as close_time
              from opening_hours`,
      );
      return r.rows.map((row) => ({
        weekday: Number(row.weekday),
        open_time: row.open_time,
        close_time: row.close_time,
      }));
    });
  }

  it('ist an jedem Wochentag um 23:59:30 und um 00:00:30 Ortszeit offen', async () => {
    const windows = await openingWindows();
    const closed: string[] = [];
    const weekdays = new Set<string>();
    for (let day = 0; day < 7; day += 1) {
      const localMidnight = WINTER_WEEK_START_UTC + day * 24 * 60 * MINUTE_MS;
      for (const at of [new Date(localMidnight - 30 * 1000), new Date(localMidnight + 30 * 1000)]) {
        weekdays.add(localWeekday(at));
        if (!isOpenAt(at, 'Europe/Berlin', windows, [])) {
          closed.push(`${localWeekday(at)} ${localTime(at)}`);
        }
      }
    }
    expect(weekdays.size, 'alle sieben Wochentage geprueft').toBe(7);
    expect(closed, 'Zeitpunkte, zu denen das Testrestaurant geschlossen ist').toEqual([]);
  });

  it('ist eine ganze Woche lang zu jeder Minute offen, auch beim Ende der Sommerzeit', async () => {
    const windows = await openingWindows();
    const closed: string[] = [];
    for (let minute = 0; minute < 8 * 24 * 60; minute += 1) {
      const at = new Date(DST_WEEK_START_UTC + minute * MINUTE_MS);
      if (!isOpenAt(at, 'Europe/Berlin', windows, [])) {
        closed.push(`${localWeekday(at)} ${localTime(at)}`);
      }
    }
    expect(closed.slice(0, 10), 'erste geschlossene Zeitpunkte').toEqual([]);
  });

  it('liefert nur in erkennbar unechte PLZ (999xx)', async () => {
    const areaPostals = await withTenant(tenantId, async (tx) => {
      const r = await tx.execute<{ postal_code: string }>(
        sql`select distinct postal_code from delivery_zones order by postal_code`,
      );
      return r.rows.map((row) => row.postal_code);
    });
    expect(areaPostals.length).toBeGreaterThan(0);
    expect(areaPostals.filter((p) => !UNREAL_POSTAL_CODE.test(p))).toEqual([]);

    const listed = await withTenant(tenantId, (tx) => listDeliveryPlaces(tx));
    expect(
      listed.places.map((p) => p.postal_code).filter((p) => !UNREAL_POSTAL_CODE.test(p)),
    ).toEqual([]);
  });

  it('legt Lieferbestellungen nur mit Adressen in unechten PLZ (999xx) an', async () => {
    const orderPostals = await withTenant(tenantId, async (tx) => {
      const r = await tx.execute<{ postal_code: string }>(
        sql`select distinct d.delivery_postal_code as postal_code
              from orders o
              join order_customer_details d on d.order_id = o.id
             where o.order_type = 'delivery' and d.delivery_postal_code is not null`,
      );
      return r.rows.map((row) => row.postal_code);
    });
    expect(orderPostals.length, 'mindestens eine Lieferung mit PLZ').toBeGreaterThan(0);
    expect(orderPostals.filter((p) => !UNREAL_POSTAL_CODE.test(p))).toEqual([]);
  });
});

// Testdaten mit Drucker fuer die Vorfuehrung des Nachdrucks: ein angemeldeter Drucker, aber kein wartender
// Druckauftrag, sonst lehnte der Server den ersten Nachdruck als „wartet schon“ ab.
describe('runSeed — printer for the demonstration', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const activePrinters = sql`select count(*)::text as n from devices where kind = 'printer' and revoked_at is null`;

  it('registers no printer unless asked', async () => {
    const summary = await runSeed(migrator, deps);
    expect(await countOf(summary.tenantId, activePrinters)).toBe(0);
  });

  it('registers one active printer and leaves no print job waiting once the server dispatches', async () => {
    const summary = await runSeed(migrator, deps, { printer: true });
    expect(await countOf(summary.tenantId, activePrinters)).toBe(1);

    // Was der Server nach dem Start als Erstes tut: wartende Ereignisse an die Module weitergeben.
    // Die Anmeldung des Druckers ist selbst ein Ereignis; darum zaehlt nur, dass daraus kein Druckauftrag wird.
    const pass = await runDispatchPass(createModuleRegistry(), {
      now: () => CLOCK,
      listTenants: () => Promise.resolve([summary.tenantId]),
    });
    expect(pass.errored).toBe(0);
    expect(await countOf(summary.tenantId, sql`select count(*)::text as n from print_jobs`)).toBe(
      0,
    );
    expect(Object.keys(summary.orderCountByStatus).length).toBeGreaterThanOrEqual(2);
  });
});

// Testdaten „gerade geschlossen“ fuer Vorfuehrung und Ende-zu-Ende-Tests (`pnpm seed:closed`, ADR 0040,
// Nachtrag 2026-11-03): Die Bestellungen des Tages sind angelegt, ab jetzt hat das Restaurant zu und oeffnet
// bald wieder, spaet am Abend erst am naechsten Tag. Zur selben Uhr wie die Pruefung.
describe('runSeed — closed for the demonstration', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seededClosedAt(at: Date) {
    const summary = await runSeed(migrator, { ...deps, now: () => at }, { closedNow: true });
    const item = cheapestAvailable(
      await withTenant(summary.tenantId, (tx) => readOrderingMenu(tx)),
    );
    const preview = await withTenant(summary.tenantId, (tx) =>
      previewOrder(
        tx,
        {
          order_type: 'takeaway',
          items: [{ item_id: item.item.id, variant_id: item.variantId, quantity: 1 }],
        },
        at,
      ),
    );
    return { summary, preview };
  }

  it('is closed now, still has its orders of the day and opens two hours from now', async () => {
    const { summary, preview } = await seededClosedAt(CLOCK);
    expect(preview.verdict).toEqual({ ok: false, error: 'closed' });
    expect(preview.quote).toMatchObject({ open: false, reopens_at: '2026-10-13T12:00:00.000Z' });
    expect(Object.keys(summary.orderCountByStatus).length).toBeGreaterThanOrEqual(2);
  });

  it('opens the next morning when it is late in the evening', async () => {
    const { preview } = await seededClosedAt(new Date('2026-10-13T20:30:00.000Z'));
    expect(preview.verdict).toEqual({ ok: false, error: 'closed' });
    expect(preview.quote).toMatchObject({ open: false, reopens_at: '2026-10-14T09:00:00.000Z' });
  });
});
