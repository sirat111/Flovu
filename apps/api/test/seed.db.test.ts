import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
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
