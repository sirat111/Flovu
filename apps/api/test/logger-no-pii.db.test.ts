import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advanceOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  freshToken,
  seedDevice,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedSession,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// ADR 0035 D5 / Regel 8: Der Logger ist eingeschaltet, schreibt aber KEINE Personendaten,
// keine Tokens, keine URLs mit Kennungen und keine IP. Geloggt werden nur Methode, Routen-MUSTER,
// Status, reqId und bei Fehlern Typ/Code — nie der Fehlertext.
//
// `buildApp({ log: { level, stream } })` reicht einen eigenen Stream herein, der die Zeilen sammelt.
// Diese Datei ist ein DB-Test (`.db.test.ts`), weil die gepruefte Auth-Grenze echte Nachschlage-Pfade
// benutzt: `resolveSession` (beim Cookie) und der Login fragen Postgres. So ist der Lauf deterministisch
// (Env + DB garantiert), statt im Unit-Lauf auf eine zufaellig erreichbare DB zu stossen.
//
// Rot heute, weil `BuildAppOptions` die Option `log` nicht kennt und der Logger aus ist (app.ts Zeile
// 33) -> es wird keine einzige Zeile geschrieben, also schlaegt schon „es wird geloggt" fehl.

// Erfundene, erkennbar unechte Werte (keine echten Personendaten).
const ORDER_UUID = '11111111-1111-4111-8111-111111111111';
const SESSION_TOKEN = `erfundenes-sitzungstoken-${'a'.repeat(43)}`;
const DEVICE_TOKEN = `erfundenes-geraetetoken-${'b'.repeat(43)}`;
const PHONE = '+49 30 23125 999';
const NAME = 'Erika Beispiel (erfunden)';
const PIN = '4242';
const FORWARDED_IP = '203.0.113.9';
const USER_AGENT = 'ErfundenerBrowser/1.0';
const ROUTE_PATTERN = '/api/orders/:id/advance';
// PII-beladene Fehlermeldung einer „Abhaengigkeit", die beim 500 geworfen wird.
const CRASH_MESSAGE = `absturz mit ${PHONE} und ${NAME}`;

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function fixedDeps(now: Date): ApiDeps {
  return {
    now: () => now,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
  };
}

// Der Zeitstempel (`time`, Millisekunden) kann jede Ziffernfolge enthalten — etwa die Test-PIN —
// und darf die Suche nach Verbotenem nicht zufaellig treffen. Geprueft wird deshalb ohne ihn.
// Zeitstempel und Antwortdauer sind Zufallsziffern und koennten eine verbotene Ziffernfolge (PIN,
// Rufnummer) zufaellig enthalten; beide Felder werden vor der Pruefung entfernt.
function withoutTime(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.]+,?/, ''))
    .join('\n');
}

describe('apps/api request logger (no PII)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('loggt beim Einloesen einer Einladung und an der Drossel weder Token noch PIN', async () => {
    const lines: string[] = [];
    const app = buildApp({
      log: collectingLog(lines),
      deps: fixedDeps(FIXED_NOW),
      throttle: { limit: 1, windowMs: 60_000, maxKeys: 100, globalLimit: 1 },
    });
    const invitationToken = 'einladungs-token-erfunden-nie-im-log';
    const invitationPin = '864213';
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await app.inject({
          method: 'POST',
          url: '/api/invitations/redeem',
          payload: { token: `${invitationToken}-${attempt}`, pin: invitationPin },
        });
      }
    } finally {
      await app.close();
    }
    const log = withoutTime(lines);
    expect(log).toContain('/api/invitations/redeem');
    expect(log).toContain('429');
    expect(log).toContain('throttle.global_cap');
    expect(log).not.toContain(invitationToken);
    expect(searchableFor(log, invitationPin)).not.toContain(invitationPin);
  });

  it('loggt Methode, Routen-Muster und Status, aber nie Token, IP, Rufnummer oder Name', async () => {
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      // Geschuetzte Route mit (erfundenem) Sitzungs-Cookie, PII im Body, IP-/User-Agent-Headern.
      await app.inject({
        method: 'POST',
        url: `/api/orders/${ORDER_UUID}/advance`,
        headers: {
          cookie: `__Host-fluvo_session=${SESSION_TOKEN}`,
          'x-forwarded-for': FORWARDED_IP,
          'user-agent': USER_AGENT,
        },
        payload: { to: 'handed_over', contact_phone: PHONE, contact_name: NAME },
      });
      // Anmeldung mit Geraete-Token und PIN im Body.
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: DEVICE_TOKEN, user_id: ORDER_UUID, pin: PIN },
      });
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);

    // Der Logger ist an und hat etwas geschrieben.
    expect(lines.length).toBeGreaterThan(0);
    // Betriebssicht: Methode, Routen-MUSTER und die beiden Pfade sind da.
    expect(log).toContain(ROUTE_PATTERN);
    expect(log).toContain('/api/auth/login');
    expect(log).toContain('POST');
    expect(log).toContain('401');

    // Nichts Personenbeziehbares, kein Geheimnis, keine Kennung im Pfad:
    for (const forbidden of [
      ORDER_UUID,
      SESSION_TOKEN,
      '__Host-fluvo_session',
      DEVICE_TOKEN,
      PHONE,
      NAME,
      PIN,
      FORWARDED_IP,
      '127.0.0.1',
      'remoteAddress',
      USER_AGENT,
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  it('loggt bei einem 500 nur Fehlertyp/-code, nie die (PII-beladene) Fehlermeldung', async () => {
    const lines: string[] = [];
    // Eine Abhaengigkeit, deren Uhr mit einer PII-beladenen Meldung wirft -> erzwingt 500 in der
    // Auth-Vorpruefung (requireSession ruft now()), bevor irgendetwas anderes passiert.
    const deps = {
      now: (): Date => {
        throw new Error(CRASH_MESSAGE);
      },
      newId: (): string => ORDER_UUID,
      randomBytes: (size: number): Buffer => Buffer.alloc(size),
    };
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      await app.inject({
        method: 'POST',
        url: `/api/orders/${ORDER_UUID}/advance`,
        headers: { cookie: `__Host-fluvo_session=${SESSION_TOKEN}` },
        payload: { to: 'handed_over' },
      });
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(lines.length).toBeGreaterThan(0);
    expect(log).toContain('500');
    // Auffindbar bleibt der Fehler ueber die Programmstellen des Stacks (Funktion, Datei, Zeile) —
    // die enthalten keine Werte. Hier wirft die Uhr aus dieser Testdatei.
    expect(log).toContain('logger-no-pii.db.test.ts');
    // Die Fehlermeldung (mit Rufnummer und Name) steht NICHT im Log.
    expect(log).not.toContain(CRASH_MESSAGE);
    expect(log).not.toContain(PHONE);
    expect(log).not.toContain(NAME);
  });

  // Die neuen Lesewege `/api/auth/people` und `/api/session` loggen Methode, Routen-MUSTER und
  // Status, aber nie Geraete-/Sitzungs-Token, den Cookie-Namen, den Anzeigenamen oder den Restaurantname.
  it('loggt die Anmelde-Lesewege ohne Token, Anzeigename oder Restaurantname', async () => {
    const tenant = await seedTenant(migrator, {
      name: 'Test-Pizzeria Geheim (erfunden)',
      timezone: 'Europe/Berlin',
    });
    const peopleDeviceToken = freshToken();
    const peopleDeviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(peopleDeviceToken),
    });
    const sessionDeviceToken = freshToken();
    const sessionDeviceId = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(sessionDeviceToken),
    });
    const userId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Geheime Person (erfunden)',
    });
    const sessionToken = freshToken();
    await seedSession(migrator, tenant.id, {
      userId,
      deviceId: sessionDeviceId,
      tokenHash: sha256Hex(sessionToken),
      createdAt: FIXED_NOW,
      expiresAt: new Date(FIXED_NOW.getTime() + DAY_MS),
    });

    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    try {
      const people = await app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: peopleDeviceToken },
      });
      expect(people.statusCode).toBe(200);
      const session = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: `__Host-fluvo_session=${sessionToken}` },
      });
      expect(session.statusCode).toBe(200);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(lines.length).toBeGreaterThan(0);
    // Betriebssicht: die beiden Routen-Muster und ein 200 sind da.
    expect(log).toContain('/api/auth/people');
    expect(log).toContain('/api/session');
    expect(log).toContain('200');
    // Nichts Personenbeziehbares, kein Geheimnis:
    for (const forbidden of [
      peopleDeviceToken,
      sessionDeviceToken,
      sessionToken,
      '__Host-fluvo_session',
      'Geheime Person (erfunden)',
      'Test-Pizzeria Geheim (erfunden)',
      peopleDeviceId,
      sessionDeviceId,
      userId,
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Die Uebersicht-Lesewege `GET /api/orders` und `GET /api/orders/:id` loggen Methode, Routen-MUSTER
  // und Status, aber nie Personendaten der Bestellung (Name, Rufnummer, Adresse, Bestellnotiz,
  // Grund-Freitext) und nie die Bestell-ID im Pfad (Regel 8).
  it('loggt die Uebersicht-Lesewege ohne Personendaten und ohne Bestell-ID im Pfad', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
      {
        priceCents: 795,
      },
    );
    const zoneId = await seedDeliveryZone(migrator, session.tenantId, {
      name: 'Testviertel-Nord (erfunden)',
      deliveryFeeCents: 200,
      minOrderCents: 0,
    });
    // Kein Hex-Zeichen in PLZ und Hausnummer: Sie koennen nicht zufaellig in einer ID im Log stecken.
    const ADDRESS_POSTAL_CODE = '99Z01';
    const ADDRESS_HOUSE = '7Z';
    const ADDRESS_DISTRICT = 'Geheimviertel-Nord (erfunden)';
    await seedDeliveryZonePostalCode(migrator, session.tenantId, zoneId, ADDRESS_POSTAL_CODE);
    await seedOpeningHours(migrator, session.tenantId, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });

    const ADDRESS_STREET = 'Geheimstraße (erfunden)';
    const ORDER_NOTE = 'Klingel kaputt, bei Nachbarin klingeln (erfunden)';
    const REASON_NOTE = 'Kunde war nicht zu erreichen (erfunden)';
    const deps = fixedDeps(FIXED_NOW);

    const created = await withTenant<CreateOrderResult>(session.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'voice',
          actor: session.actor,
          idempotency_key: `log-${randomUUID()}`,
          contact_name: NAME,
          contact_phone: PHONE,
          note: ORDER_NOTE,
          delivery_address: {
            street: ADDRESS_STREET,
            house_number: ADDRESS_HOUSE,
            postal_code: ADDRESS_POSTAL_CODE,
            city_district: ADDRESS_DISTRICT,
          },
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup order failed: ${created.error}`);

    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      const list = await app.inject({
        method: 'GET',
        url: '/api/orders?view=open',
        headers: { cookie: session.cookie },
      });
      expect(list.statusCode).toBe(200);
      const detail = await app.inject({
        method: 'GET',
        url: `/api/orders/${created.order_id}`,
        headers: { cookie: session.cookie },
      });
      expect(detail.statusCode).toBe(200);
      // Einen Grund-Freitext an genau dieser Bestellung ablegen (ended_unpaid) und erneut lesen.
      await withTenant(session.tenantId, (tx) =>
        advanceOrder(
          tx,
          {
            order_id: created.order_id,
            role: 'annahme',
            actor: session.actor,
            to: 'ended_unpaid',
            reason: 'sonstiges',
            note: REASON_NOTE,
          },
          deps,
        ),
      );
      const done = await app.inject({
        method: 'GET',
        url: '/api/orders?view=done',
        headers: { cookie: session.cookie },
      });
      expect(done.statusCode).toBe(200);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(lines.length).toBeGreaterThan(0);
    // Betriebssicht: Listen- und Detail-Muster und ein 200 sind da; das Detail-Muster traegt `:id`,
    // nie die konkrete Bestell-ID.
    expect(log).toContain('/api/orders');
    expect(log).toContain('/api/orders/:id');
    expect(log).toContain('200');
    for (const forbidden of [
      created.order_id,
      NAME,
      PHONE,
      ADDRESS_STREET,
      ADDRESS_HOUSE,
      ADDRESS_POSTAL_CODE,
      ADDRESS_DISTRICT,
      ORDER_NOTE,
      REASON_NOTE,
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Der Quittier-Befehl loggt Methode, Routen-MUSTER und Status, aber nie die Bestell-ID im Pfad, das
  // Sitzungs-Token oder Personendaten der quittierten Bestellung (Regel 8).
  it('loggt das Quittieren ohne Personendaten, Token und ohne Bestell-ID im Pfad', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
    );
    const deps = fixedDeps(FIXED_NOW);
    const created = await withTenant<CreateOrderResult>(session.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `log-ack-${randomUUID()}`,
          contact_name: NAME,
          contact_phone: PHONE,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup order failed: ${created.error}`);

    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/orders/${created.order_id}/acknowledge`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(lines.length).toBeGreaterThan(0);
    expect(log).toContain('/api/orders/:id/acknowledge');
    expect(log).toContain('200');
    for (const forbidden of [
      created.order_id,
      session.sessionToken,
      '__Host-fluvo_session',
      session.userId,
      NAME,
      PHONE,
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Decision D: ein inkonsistenter Beleg kippt die Liste nicht; er wird personenfrei protokolliert
  // (nur Bestell-ID + Problemart), nie mit Name/Adresse. Die intakten Bestellungen bleiben vollständig.
  it('loggt einen inkonsistenten Beleg ohne Personendaten (nur ID und Problemart)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
    );
    const deps = fixedDeps(FIXED_NOW);
    const intact = await withTenant<CreateOrderResult>(session.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: session.actor,
          idempotency_key: `log-intact-${randomUUID()}`,
          contact_name: 'Intakt (erfunden)',
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!intact.ok) throw new Error(`setup intact failed: ${intact.error}`);
    // Inkonsistenter Beleg mit Personendaten in der Kundenzeile: Lieferung ohne PLZ.
    const brokenId = randomUUID();
    const BROKEN_NAME = 'Kaputt Kunde (erfunden)';
    const BROKEN_STREET = 'Bruchstraße (erfunden)';
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'delivery', 'received', '2026-10-06'::date, 'manual', 795, 795)`,
        [brokenId, session.tenantId, brokenId],
      );
      // Ohne PLZ (nur street gesetzt) → delivery_without_address; Name/Straße liegen vor.
      await migrator.query(
        `insert into order_customer_details
           (order_id, tenant_id, contact_name, delivery_street)
         values ($1, $2, $3, $4)`,
        [brokenId, session.tenantId, BROKEN_NAME, BROKEN_STREET],
      );
    });

    const lines: string[] = [];
    const app = buildApp({ deps, log: collectingLog(lines) });
    let body: unknown;
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=open',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(200);
      body = res.json();
    } finally {
      await app.close();
    }

    // Intakt vollständig in orders, der kaputte Beleg nur markiert in incomplete.
    const orders = (body as { orders: { id: string }[] }).orders;
    const incomplete = (body as { incomplete: { id: string; problem: string }[] }).incomplete;
    expect(orders.map((o) => o.id)).toContain(intact.order_id);
    expect(incomplete.map((i) => i.id)).toContain(brokenId);
    expect(incomplete.find((i) => i.id === brokenId)?.problem).toBe('delivery_without_address');

    const log = withoutTime(lines);
    expect(lines.length).toBeGreaterThan(0);
    // Die Problemart wird protokolliert ...
    expect(log).toContain('delivery_without_address');
    // ... aber keine Personendaten des kaputten Belegs.
    for (const forbidden of [BROKEN_NAME, BROKEN_STREET]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Die Suche nach dem Ende der Rufnummer (`POST /api/orders/search`) und ihr 400er loggen Methode,
  // Routen-MUSTER und Status, aber nie den Suchbegriff, den Body, die Rufnummer oder den Namen einer
  // getroffenen Bestellung (Regel 8, Q10). Neben dem Zeitstempel kann auch die Antwortdauer jede
  // Ziffernfolge enthalten; beide werden vor der Suche entfernt.
  it('loggt die Rufnummern-Suche und ihren 400er ohne Suchbegriff, Body oder Personendaten', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const SEARCH_PHONE = '+49 30 23125 074';
    const SEARCH_NAME = 'Suchkunde Beispiel (erfunden)';
    const orderId = randomUUID();
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', 'received', '2026-10-06'::date, 'manual', 795, 795,
                 '2026-10-06T09:00:00.000Z'::timestamptz)`,
        [orderId, session.tenantId, orderId],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone)
         values ($1, $2, $3, $4)`,
        [orderId, session.tenantId, SEARCH_NAME, SEARCH_PHONE],
      );
    });

    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    try {
      const found = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: session.cookie },
        payload: { phone_suffix: '074' },
      });
      expect(found.statusCode).toBe(200);
      expect(found.json()).toEqual({ order_ids: [orderId], truncated: false });
      // 400er: strict-Body mit Fremdfeld, das den Namen traegt.
      const rejected = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: session.cookie },
        payload: { phone_suffix: '074', contact_name: SEARCH_NAME },
      });
      expect(rejected.statusCode).toBe(400);
    } finally {
      await app.close();
    }

    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    expect(lines.length).toBeGreaterThan(0);
    expect(log).toContain('/api/orders/search');
    expect(log).toContain('200');
    expect(log).toContain('400');
    for (const forbidden of [
      '074',
      'phone_suffix',
      'contact_name',
      SEARCH_NAME,
      SEARCH_PHONE,
      orderId,
      session.sessionToken,
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Ein Suffix in der Query wird nicht gelesen (400 wegen fehlendem Body-Feld) und landet trotzdem in
  // keiner Logzeile: der Logger schreibt das Routen-Muster, nie die URL.
  it('loggt eine Suche mit dem Suffix in der Query ohne den Suffix', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/search?phone_suffix=074',
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    } finally {
      await app.close();
    }
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    expect(log).toContain('/api/orders/search');
    expect(log).toContain('400');
    for (const forbidden of ['074', 'phone_suffix', session.sessionToken]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Die Tagesliste protokolliert einen inkonsistenten Beleg wie die Uebersicht: nur ID und Problemart.
  it('loggt einen inkonsistenten Beleg der Tagesliste nur mit ID und Problemart', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const DAY_PHONE = '+49 30 23125 088';
    const DAY_NAME = 'Tageskunde Beispiel (erfunden)';
    const brokenId = randomUUID();
    const invalidId = randomUUID();
    await runAsTenant(migrator, session.tenantId, async () => {
      // Endzustand ohne Endereignis.
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, 'T-1', 'pickup', 'cancelled', '2026-10-06'::date, 'manual', 795, 795,
                 '2026-10-06T09:00:00.000Z'::timestamptz)`,
        [brokenId, session.tenantId],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone)
         values ($1, $2, $3, $4)`,
        [brokenId, session.tenantId, DAY_NAME, DAY_PHONE],
      );
      // Leerer Name: verletzt die Listenform und wird als invalid_list_row mit Ursache protokolliert.
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, 'T-2', 'pickup', 'received', '2026-10-06'::date, 'manual', 795, 795,
                 '2026-10-06T09:10:00.000Z'::timestamptz)`,
        [invalidId, session.tenantId],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone)
         values ($1, $2, '', $3)`,
        [invalidId, session.tenantId, DAY_PHONE],
      );
    });

    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=day',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    const warning = lines.find(
      (line) => line.includes('incomplete order skipped') && line.includes(brokenId),
    );
    expect(warning).toBeDefined();
    expect(warning).toContain('end_state_without_event');
    const invalidWarning = lines.find(
      (line) => line.includes('incomplete order skipped') && line.includes(invalidId),
    );
    expect(invalidWarning).toContain('invalid_list_row');
    expect(invalidWarning).toContain('"path":"contact_name"');
    expect(invalidWarning).toContain('"code":"too_small"');
    // Nur Pfad und Code: keine Zod-Meldung, kein Eingabewert.
    expect(invalidWarning).not.toContain('"message"');
    expect(invalidWarning).not.toContain('"input"');
    // Zeitstempel und Antwortdauer koennen jede Ziffernfolge enthalten; sie werden vor der Suche entfernt.
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    // Der Feldpfad `contact_name` darf als Ursache im Log stehen, der Wert nie.
    for (const forbidden of [DAY_NAME, DAY_PHONE, '23125', session.sessionToken]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Die offene Uebersicht protokolliert eine formwidrige Zeile wie die Tagesliste: ID, Problemart und
  // die Ursache als Feldpfad und Zod-Code, nie den Wert.
  it('loggt eine formwidrige Zeile der offenen Uebersicht mit Feldpfad und Code, ohne Werte', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const OPEN_PHONE = '+49 30 23125 089';
    const invalidId = randomUUID();
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, 'U-1', 'pickup', 'received', '2026-10-06'::date, 'manual', 795, 795,
                 '2026-10-06T09:10:00.000Z'::timestamptz)`,
        [invalidId, session.tenantId],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone)
         values ($1, $2, '', $3)`,
        [invalidId, session.tenantId, OPEN_PHONE],
      );
    });

    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=open',
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    const invalidWarning = lines.find(
      (line) => line.includes('incomplete order skipped') && line.includes(invalidId),
    );
    expect(invalidWarning).toContain('invalid_list_row');
    expect(invalidWarning).toContain('"path":"contact_name"');
    expect(invalidWarning).toContain('"code":"too_small"');
    expect(invalidWarning).not.toContain('"message"');
    expect(invalidWarning).not.toContain('"input"');
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    for (const forbidden of [OPEN_PHONE, '23125', session.sessionToken]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Der Verlauf liest Ereignisse mit Akteur-ID und Payload; ins Log gelangt davon nichts, auch nicht
  // Name, Rufnummer oder Storno-Notiz der Bestellung.
  it('loggt den Abruf des Verlaufs ohne Namen, Rufnummer, Notiz und Akteur-ID', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const HISTORY_PHONE = '+49 30 23125 066';
    const HISTORY_NAME = 'Verlaufskunde Beispiel (erfunden)';
    const HISTORY_NOTE = 'Kunde war sauer (erfunden)';
    const orderId = randomUUID();
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, 'V-1', 'pickup', 'cancelled', '2026-10-06'::date, 'voice', 795, 795,
                 '2026-10-06T09:00:00.000Z'::timestamptz)`,
        [orderId, session.tenantId],
      );
      await migrator.query(
        `insert into order_customer_details
           (order_id, tenant_id, contact_name, contact_phone, end_reason_note)
         values ($1, $2, $3, $4, $5)`,
        [orderId, session.tenantId, HISTORY_NAME, HISTORY_PHONE, HISTORY_NOTE],
      );
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
         values ($1, 1, $2, 'order.created', '{"channel":"voice"}'::jsonb, 'voice',
                 '2026-10-06T09:00:00.000Z'::timestamptz),
                ($1, 2, $2, 'order.cancelled',
                 '{"from":"received","to":"cancelled","reason_code":"sonstiges"}'::jsonb, $3,
                 '2026-10-06T09:05:00.000Z'::timestamptz)`,
        [session.tenantId, orderId, session.actor],
      );
    });

    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}/history`,
        headers: { cookie: session.cookie },
      });
      expect(res.statusCode).toBe(200);
      // Positivkontrolle: der Verlauf wurde wirklich gelesen.
      expect(res.json()).toMatchObject({
        entries: [{ type: 'order.created' }, { type: 'order.cancelled', reason_code: 'sonstiges' }],
      });
    } finally {
      await app.close();
    }
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    expect(log).toContain('/api/orders/:id/history');
    expect(log).toContain('200');
    for (const forbidden of [
      HISTORY_NAME,
      HISTORY_PHONE,
      '23125',
      HISTORY_NOTE,
      session.userId,
      session.actor,
      session.sessionToken,
      'reason_code',
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Eine gebremste Suche (429) protokolliert weder den Begriff noch das Sitzungs-Token oder dessen Hash.
  it('loggt eine gebremste Suche ohne Suffix, Token und Token-Hash', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const SUFFIX = '60742';
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      // Je Sitzung nur eine Suche: die zweite ist gebremst. Der globale Deckel greift nicht.
      searchThrottle: { limit: 1, windowMs: 60_000, maxKeys: 1_000, globalLimit: 1_000_000 },
      log: collectingLog(lines),
    });
    try {
      const first = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: session.cookie },
        payload: { phone_suffix: SUFFIX },
      });
      expect(first.statusCode).toBe(200);
      const limited = await app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie: session.cookie },
        payload: { phone_suffix: SUFFIX },
      });
      expect(limited.statusCode).toBe(429);
    } finally {
      await app.close();
    }
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    expect(log).toContain('/api/orders/search');
    expect(log).toContain('429');
    for (const forbidden of [
      SUFFIX,
      'phone_suffix',
      session.sessionToken,
      sha256Hex(session.sessionToken),
      session.userId,
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Die Suche nach einem gemerkten Kunden (`POST /api/customers/search`, ADR 0066 Abschnitt 3a) antwortet mit Name
  // und Adresse. Weder Rufnummer, Schluessel, Name, Adresse noch Kennung des Treffers stehen im Log; die 400er nennen
  // nur Feldpfad und Code, auch wenn die Rufnummer in der Query oder der Name in einem Fremdfeld steht. Gebremst
  // wird ebenso ohne Werte protokolliert.
  it('loggt die Kundensuche, ihre 400er und 429 ohne Rufnummer, Schluessel, Name oder Adresse', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const CUSTOMER_PHONE = '+49 30 23125 043';
    const CUSTOMER_PHONE_NATIONAL = '030 23125 043';
    const CUSTOMER_KEY = '493023125043';
    const CUSTOMER_NAME = 'Merkkunde Beispiel (erfunden)';
    const CUSTOMER_STREET = 'Merkgeheimweg (erfunden)';
    const CUSTOMER_HOUSE = '43Z';
    const CUSTOMER_POSTAL = '99Z43';
    const CUSTOMER_DISTRICT = 'Merkviertel (erfunden)';
    const customerId = randomUUID();
    await runAsTenant(migrator, session.tenantId, async () => {
      await migrator.query(
        `insert into customers
           (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
            city_district, consent_logged_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          customerId,
          session.tenantId,
          CUSTOMER_PHONE,
          CUSTOMER_KEY,
          CUSTOMER_NAME,
          CUSTOMER_STREET,
          CUSTOMER_HOUSE,
          CUSTOMER_POSTAL,
          CUSTOMER_DISTRICT,
          FIXED_NOW,
        ],
      );
    });

    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      // Vier Anfragen gehen durch, die fuenfte ist gebremst. Der globale Deckel greift nicht.
      customerSearchThrottle: { limit: 4, windowMs: 60_000, maxKeys: 1_000, globalLimit: 1_000 },
      log: collectingLog(lines),
    });
    const rejectedBodies: string[] = [];
    try {
      const found = await app.inject({
        method: 'POST',
        url: '/api/customers/search',
        headers: { cookie: session.cookie },
        payload: { phone: CUSTOMER_PHONE_NATIONAL },
      });
      expect(found.statusCode).toBe(200);
      expect(found.json()).toMatchObject({ customer: { id: customerId, name: CUSTOMER_NAME } });

      const foreignField = await app.inject({
        method: 'POST',
        url: '/api/customers/search',
        headers: { cookie: session.cookie },
        payload: { phone: CUSTOMER_PHONE, contact_name: CUSTOMER_NAME },
      });
      expect(foreignField.statusCode).toBe(400);
      const viaQuery = await app.inject({
        method: 'POST',
        url: `/api/customers/search?phone=${encodeURIComponent(CUSTOMER_PHONE)}`,
        headers: { cookie: session.cookie },
        payload: {},
      });
      expect(viaQuery.statusCode).toBe(400);
      const tooLong = await app.inject({
        method: 'POST',
        url: '/api/customers/search',
        headers: { cookie: session.cookie },
        payload: { phone: `${CUSTOMER_PHONE}${' 0'.repeat(25)}` },
      });
      expect(tooLong.statusCode).toBe(400);
      const limited = await app.inject({
        method: 'POST',
        url: '/api/customers/search',
        headers: { cookie: session.cookie },
        payload: { phone: CUSTOMER_PHONE },
      });
      expect(limited.statusCode).toBe(429);
      rejectedBodies.push(foreignField.body, viaQuery.body, tooLong.body, limited.body);
    } finally {
      await app.close();
    }

    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    expect(log).toContain('/api/customers/search');
    expect(log).toContain('200');
    expect(log).toContain('400');
    expect(log).toContain('429');
    const values = [
      CUSTOMER_PHONE,
      CUSTOMER_PHONE_NATIONAL,
      encodeURIComponent(CUSTOMER_PHONE),
      CUSTOMER_KEY,
      '23125 043',
      CUSTOMER_NAME,
      CUSTOMER_STREET,
      CUSTOMER_HOUSE,
      CUSTOMER_POSTAL,
      CUSTOMER_DISTRICT,
    ];
    for (const forbidden of [
      ...values,
      customerId,
      'phone_display',
      'contact_name',
      session.sessionToken,
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
    for (const body of rejectedBodies) {
      for (const forbidden of values) {
        expect(body, `Antwort enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    }
  });

  // Die Vorschau traegt PLZ und Ortsteil im Body. Beide stehen weder im Log noch in einer 400-Antwort;
  // ebenso nie eine mitgeschickte Strasse.
  it('loggt die Vorschau und ihren 400er ohne PLZ, Ortsteil oder Strasse', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const PREVIEW_POSTAL = '98765';
    const PREVIEW_DISTRICT = 'Geheimviertel Vorschau (erfunden)';
    const PREVIEW_STREET = 'Geheimstraße Vorschau (erfunden)';
    const items = [{ item_id: randomUUID(), variant_id: randomUUID(), quantity: 1 }];

    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    let rejectedBody = '';
    try {
      const quoted = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: session.cookie },
        payload: {
          order_type: 'delivery',
          items,
          delivery_address: { postal_code: PREVIEW_POSTAL, city_district: PREVIEW_DISTRICT },
        },
      });
      expect(quoted.statusCode).toBe(200);
      const rejected = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: session.cookie },
        payload: {
          order_type: 'delivery',
          items,
          delivery_address: {
            postal_code: PREVIEW_POSTAL,
            city_district: PREVIEW_DISTRICT,
            street: PREVIEW_STREET,
          },
        },
      });
      expect(rejected.statusCode).toBe(400);
      rejectedBody = rejected.body;
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain('/api/orders/preview');
    expect(log).toContain('"statusCode":200');
    expect(log).toContain('"statusCode":400');
    for (const forbidden of [
      PREVIEW_POSTAL,
      PREVIEW_DISTRICT,
      PREVIEW_STREET,
      'delivery_address',
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
    for (const forbidden of [PREVIEW_POSTAL, PREVIEW_DISTRICT, PREVIEW_STREET]) {
      expect(rejectedBody, `400-Antwort enthaelt Verbotenes: ${forbidden}`).not.toContain(
        forbidden,
      );
    }
  });

  // Ohne Ort traegt der Body keine Adresse. Die Antwort ist eine eigene Form; sie landet nicht im Log,
  // auch nicht als Warenwert.
  it('loggt die Vorschau einer Lieferung ohne Ort ohne Inhalt der Antwort', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const items = [{ item_id: randomUUID(), variant_id: randomUUID(), quantity: 1 }];
    const lines: string[] = [];
    const app = buildApp({ deps: fixedDeps(FIXED_NOW), log: collectingLog(lines) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: session.cookie },
        payload: { order_type: 'delivery', items },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    const log = withoutTime(lines);
    expect(log).toContain('/api/orders/preview');
    expect(log).toContain('"statusCode":200');
    for (const forbidden of ['delivery_address', 'awaiting_place', 'subtotal_cents', 'goods']) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Die gebremste Vorschau loggt ihre Warnzeile nur mit Tenant und Ereignis — nie PLZ, Ortsteil,
  // Geraet oder Sitzung.
  it('loggt eine gebremste Vorschau ohne PLZ, Ortsteil, Geraet oder Token', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const PREVIEW_POSTAL = '98764';
    const PREVIEW_DISTRICT = 'Geheimviertel Drossel (erfunden)';
    const payload = {
      order_type: 'delivery',
      items: [{ item_id: randomUUID(), variant_id: randomUUID(), quantity: 1 }],
      delivery_address: { postal_code: PREVIEW_POSTAL, city_district: PREVIEW_DISTRICT },
    };
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      log: collectingLog(lines),
      previewThrottle: { limit: 1, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 },
    });
    try {
      const inject = () =>
        app.inject({
          method: 'POST',
          url: '/api/orders/preview',
          headers: { cookie: session.cookie },
          payload,
        });
      expect((await inject()).statusCode).toBe(200);
      const limited = await inject();
      expect(limited.statusCode).toBe(429);
      expect(searchableFor(limited.body, PREVIEW_POSTAL)).not.toContain(PREVIEW_POSTAL);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain('"statusCode":429');
    expect(log).toContain('throttle.preview.key_limited');
    for (const forbidden of [
      PREVIEW_POSTAL,
      PREVIEW_DISTRICT,
      'delivery_address',
      session.deviceId,
      session.sessionToken,
      sha256Hex(session.sessionToken),
    ]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  // Die Artikelsuche traegt den Begriff im Body (ADR 0038). Er steht weder im Log noch in einer 400-
  // oder 429-Antwort.
  it('loggt die Artikelsuche, ihren 400er und 429er ohne den Suchbegriff', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const QUERY = 'Geheimpizza';
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      log: collectingLog(lines),
      menuSearchThrottle: { limit: 2, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 },
    });
    const bodies: string[] = [];
    try {
      const inject = (payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/api/menu/search',
          headers: { cookie: session.cookie },
          payload,
        });
      const found = await inject({ query: QUERY });
      expect(found.statusCode).toBe(200);
      const rejected = await inject({ query: QUERY, contact_name: NAME });
      expect(rejected.statusCode).toBe(400);
      const limited = await inject({ query: QUERY });
      expect(limited.statusCode).toBe(429);
      bodies.push(rejected.body, limited.body);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain('/api/menu/search');
    expect(log).toContain('"statusCode":200');
    expect(log).toContain('"statusCode":400');
    expect(log).toContain('"statusCode":429');
    for (const forbidden of [QUERY, 'query', NAME, session.sessionToken, session.deviceId]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
    for (const body of bodies) {
      expect(body).not.toContain(QUERY);
      expect(body).not.toContain(NAME);
    }
  });

  // Der Strassen-Praefix ist Teil einer Kundenadresse (ADR 0038). Er steht weder im Log noch in einer
  // 400- oder 429-Antwort.
  it('loggt die Strassensuche, ihren 400er und 429er ohne den Praefix', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    const PREFIX = 'Geheimgasse (erfunden)';
    const lines: string[] = [];
    const app = buildApp({
      deps: fixedDeps(FIXED_NOW),
      log: collectingLog(lines),
      streetSearchThrottle: { limit: 2, windowMs: 60_000, maxKeys: 100, globalLimit: 1_000 },
    });
    const bodies: string[] = [];
    try {
      const inject = (payload: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: '/api/streets/search',
          headers: { cookie: session.cookie },
          payload,
        });
      expect((await inject({ prefix: PREFIX })).statusCode).toBe(200);
      const rejected = await inject({ prefix: PREFIX, contact_name: NAME });
      expect(rejected.statusCode).toBe(400);
      const limited = await inject({ prefix: PREFIX });
      expect(limited.statusCode).toBe(429);
      bodies.push(rejected.body, limited.body);
    } finally {
      await app.close();
    }

    const log = withoutTime(lines);
    expect(log).toContain('/api/streets/search');
    expect(log).toContain('"statusCode":200');
    expect(log).toContain('"statusCode":400');
    expect(log).toContain('"statusCode":429');
    for (const forbidden of [PREFIX, 'prefix', NAME, session.sessionToken, session.deviceId]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
    for (const body of bodies) {
      expect(body).not.toContain(PREFIX);
      expect(body).not.toContain(NAME);
    }
  });
});
