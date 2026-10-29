import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listDeliveryPlaces, readOrderingMenu } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  DeliveryPlacesResponseSchema,
  MenuSearchResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  StreetSearchResponseSchema,
  type DeliveryPlace,
  type OrderingMenu,
  type OrderingMenuItem,
  type OrderPreviewResponse,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { SESSION_COOKIE } from './helpers/auth-fixture.js';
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
const CLOCK = new Date('2026-10-13T10:00:00.000Z');
const EXPECTED_BUSINESS_DATE = '2026-10-13';
const EXPECTED_WEEKDAY = 2; // 0 = Sonntag … 6 = Samstag (opening-hours-rule.ts)
const LOCAL_NOON = '12:00:00';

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
      await countOf(summary.tenantId, sql`select count(*)::text as n from delivery_zone_areas`),
      'Liefergebiet mit mindestens einer PLZ',
    ).toBeGreaterThan(0);
    expect(summary.streetCount).toBeGreaterThan(0);

    // Oeffnungszeiten, die Dienstag 12:00 Ortszeit einschliessen.
    const openNow = await countOf(
      summary.tenantId,
      sql`select count(*)::text as n from opening_hours
           where weekday = ${EXPECTED_WEEKDAY}
             and open_time <= ${LOCAL_NOON}::time and close_time >= ${LOCAL_NOON}::time`,
    );
    expect(openNow, 'ein Oeffnungsfenster am Dienstag, das 12:00 einschliesst').toBeGreaterThan(0);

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
      expect(res.body).not.toContain(annahme.pin);
    } finally {
      await app.close();
    }
  });

  it('ergibt zweimal hintereinander dieselbe Struktur (wiederholbar)', async () => {
    const first = await runSeed(migrator, deps);
    const second = await runSeed(migrator, deps);

    // Gleiche Struktur (IDs und Token duerfen sich unterscheiden, Zaehler und Form nicht).
    expect(second.menuItemCount).toBe(first.menuItemCount);
    expect(second.streetCount).toBe(first.streetCount);
    expect(second.businessDate).toBe(first.businessDate);
    expect(second.orderCountByStatus).toEqual(first.orderCountByStatus);
    expect(second.staff.map((s) => s.role).sort()).toEqual(first.staff.map((s) => s.role).sort());
  });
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
  return place.district === null
    ? { postal_code: place.postal_code }
    : { postal_code: place.postal_code, city_district: place.district };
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
      if (result.quote.order_type !== 'delivery' || !result.quote.delivery.ok) {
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
      if (below.quote.charge?.kind !== 'delivery' || below.quote.delivery?.ok !== true) {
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
      expect(enough.quote.charge?.total_cents).toBe(quantity * cheapest.priceCents + fee);
    }
  });

  it('fuehrt einen Ort mit Ortsteil, angezeigt unter dem Namen des Ortsteils', async () => {
    const withDistrict = (await places()).places.filter((p) => p.district !== null);
    expect(withDistrict.length, 'mindestens ein Ort mit Ortsteil').toBeGreaterThan(0);
    expect(
      withDistrict.some((p) => p.display_name === p.district),
      'ein Ortsteil, dessen Name nur einmal vorkommt',
    ).toBe(true);
  });

  it('unterscheidet einen mehrfach vorkommenden Ortsnamen durch die PLZ', async () => {
    const listed = (await places()).places;
    const byName = new Map<string, Set<string>>();
    for (const place of listed) {
      if (place.district === null) continue;
      if (place.display_name !== `${place.district} (${place.postal_code})`) continue;
      const postals = byName.get(place.district) ?? new Set<string>();
      postals.add(place.postal_code);
      byName.set(place.district, postals);
    }
    expect(
      [...byName.values()].some((postals) => postals.size >= 2),
      'derselbe Ortsname in zwei PLZ, je mit PLZ angezeigt',
    ).toBe(true);
  });

  it('schlaegt zu „Lin" mehrere Strassen vor, eine davon mit eindeutigem Ort samt Ortsteil', async () => {
    const offered = new Map((await places()).places.map((p) => [p.place_id, p]));
    const suggestions = (await searchStreets('Lin')).filter((s) => s.street.startsWith('Lin'));
    expect(suggestions.length, 'mehrere Vorschlaege fuer die Auswahlliste').toBeGreaterThanOrEqual(
      2,
    );

    const withPlace = suggestions.flatMap((s) => {
      const place = s.place_id === null ? undefined : offered.get(s.place_id);
      return place === undefined ? [] : [place];
    });
    expect(withPlace.length, 'mindestens ein Vorschlag mit eindeutigem Ort').toBeGreaterThan(0);
    expect(
      withPlace.some((place) => place.district !== null),
      'ein Vorschlag, dessen Ort einen Ortsteil hat',
    ).toBe(true);
  });

  it('schlaegt zu „Lin" so viele Strassen vor, dass die Vorschlagsliste scrollt', async () => {
    const suggestions = (await searchStreets('Lin')).filter((s) => s.street.startsWith('Lin'));
    expect(suggestions.length, 'mindestens sechs Vorschlaege').toBeGreaterThanOrEqual(6);
  });

  it('schlaegt zu „Lin" auch eine Strasse im Liefergebiet ohne eindeutigen Ort vor', async () => {
    const offeredPostals = new Set((await places()).places.map((p) => p.postal_code));
    const suggestions = (await searchStreets('Lin')).filter((s) => s.street.startsWith('Lin'));
    const withoutPlace = suggestions.filter((s) => s.place_id === null);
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

  it('ergibt zweimal hintereinander dieselben Orte und dieselbe Karte', async () => {
    const shapeOf = async (tenantId: string) =>
      withTenant(tenantId, async (tx) => {
        const listed = await listDeliveryPlaces(tx);
        const ordering = await readOrderingMenu(tx);
        return {
          districtPlaces: listed.places
            .filter((p) => p.district !== null)
            .map((p) => p.display_name)
            .sort(),
          zones: new Set(listed.places.map((p) => p.zone_id)).size,
          items: itemsOf(ordering)
            .map((i) => `${i.item_number ?? ''}|${String(i.available)}|${i.variants.length}`)
            .sort(),
        };
      });

    const first = await shapeOf((await runSeed(migrator, deps)).tenantId);
    const second = await shapeOf((await runSeed(migrator, deps)).tenantId);
    expect(first.districtPlaces.length, 'Orte mit Ortsteil').toBeGreaterThan(0);
    expect(second).toEqual(first);
  });
});
