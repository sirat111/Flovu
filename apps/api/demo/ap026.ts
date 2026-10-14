import { createOrder, hashPin } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { assertLocalTestDatabase } from '../../../packages/db/test/helpers/assert-local-db.js';
import { connectOrFail, newMigratorClient } from '../../../packages/db/test/helpers/db-clients.js';
import { applyMigrations } from '../../../packages/db/test/helpers/migrate.js';
import { seedTenant } from '../../../packages/db/test/helpers/seed.js';
import { seedUser } from '../../../packages/db/test/helpers/seed-auth.js';
import { seedMenuTree, seedOrderableItem } from '../../../packages/db/test/helpers/seed-order.js';

// Vorführung zu AP-026 (HTTP-Grenze, Anmeldung und Rollen). Läuft OHNE Netz über `app.inject()` — wie
// die Routen-Tests — gegen die lokale Postgres aus `.env`. Jeder Schritt zeigt eine Zeile in Alltags-
// sprache und den HTTP-Status; ein unerwarteter Status bricht sofort mit Exit-Code 1 ab.
//
//  1) Einladung (Betreiber-Schlüssel) → Inhaber löst ein (Handy, Code) → meldet sich an →
//     registriert das Tresen-Tablet als Inhaber → Token genau einmal sichtbar (ADR 0026 T6: der
//     Betreiber-Schlüssel öffnet `POST /devices` seit AP-027 nicht mehr)
//  2) ohne Anmeldung bestellen → 401
//  3) falscher PIN → 401; fünf Fehlversuche → 423 gesperrt; Sperre läuft per Zeitsprung ab
//  4) Annahme-Person meldet sich an → 200, Cookie, Schicht eröffnet
//  5) Bestellung (Abholung) → 201, Ereignis trägt den Akteur der Sitzung
//  6) Bestellung mit `role: 'owner'` im Body → 400, nichts angelegt
//  7) Kassieren → 200 (`handed_over`); Storno aus Endzustand als Annahme → 403
//  8) Sitzung von Tenant A greift auf Bestellung von Tenant B zu → 404
//  9) Inhaber meldet sich am selben Gerät an (ersetzt die Sitzung) → Storno als Inhaber → 200
// 10) Abmelden → 204; altes Cookie → 401
//
// Die Uhr wird hereingereicht (Dienstag 2026-10-13, 12:00 Europe/Berlin) — keine echte Wartezeit.
// Nur erfundene Daten; in der Ausgabe stehen nur IDs (gekürzt), nie PIN oder vollständige Token.
// Die Demo liegt bei der API (Kompositionswurzel) und nutzt die DB-Test-Helfer wie die Routen-Tests.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

const OK = '✓';
const FAIL = '✗';

// Dienstag 2026-10-13, 12:00 Europe/Berlin (CEST).
let clock = new Date('2026-10-13T10:00:00.000Z');
const deps = {
  now: (): Date => clock,
  newId: (): string => randomUUID(),
  randomBytes: (size: number): Buffer => randomBytes(size),
};

const PIN_ANNAHME = '2580';
const PIN_OWNER = '1357';
const PIN_WRONG = '0000';
const LOCK_ATTEMPTS = 5;
const LOCK_DURATION_MS = 5 * 60 * 1000;
const PRICE_CENTS = 850;
const OPERATOR_KEY_ENV = 'FLUVO_OPERATOR_KEY';
const OPERATOR_KEY_MIN_LENGTH = 32;
const DEMO_OPERATOR_KEY = 'demo-betreiber-schluessel-erfunden-ap026-nur-lokal';
const SESSION_COOKIE = 'fluvo_session';

const RESET_TABLES = [
  'invitations',
  'auth_attempts',
  'auth_sessions',
  'devices',
  'users',
  'cash_settlement_confirmations',
  'cash_settlements',
  'order_collections',
  'staff_shifts',
  'business_day_closings',
  'order_revisions',
  'menu_option_variant_prices',
  'menu_options',
  'closures',
  'opening_hours',
  'delivery_zone_areas',
  'delivery_zones',
  'order_customer_details',
  'order_items',
  'order_counters',
  'orders',
  'menu_item_variants',
  'menu_items',
  'menu_categories',
  'menus',
  'event_dispatch',
  'order_events',
  'tenants',
];

type Migrator = Awaited<ReturnType<typeof connectOrFail>>;
type App = ReturnType<typeof buildApp>;
type Injected = Awaited<ReturnType<App['inject']>>;

class UnexpectedStatus extends Error {}

async function resetAndMigrate(migrator: Migrator): Promise<void> {
  const tables = RESET_TABLES.map((t) => `"${t}"`).join(', ');
  await migrator.query(`drop table if exists ${tables} cascade`);
  await migrator.query(`drop schema if exists drizzle cascade`);
  await applyMigrations(migrator);
}

function short(id: string): string {
  return `${id.slice(0, 8)}…`;
}

// Liest ein String-Feld aus einem unbekannten JSON-Body — ohne Cast, per Eingrenzung.
function stringField(body: unknown, key: string): string | undefined {
  if (typeof body !== 'object' || body === null || !(key in body)) return undefined;
  const value: unknown = Reflect.get(body, key);
  return typeof value === 'string' ? value : undefined;
}

function requireField(body: unknown, key: string): string {
  const value = stringField(body, key);
  if (value === undefined) throw new Error(`Antwort ohne Feld "${key}"`);
  return value;
}

// Holt `fluvo_session=<token>` aus dem Set-Cookie-Header — der fertige Cookie-Wert für den nächsten Request.
function sessionCookieOf(res: Injected): string {
  const raw = res.headers['set-cookie'];
  const lines = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const line = lines.find((l) => l.startsWith(`${SESSION_COOKIE}=`));
  const pair = line?.split(';')[0];
  if (pair === undefined || pair === `${SESSION_COOKIE}=`) throw new Error('kein Sitzungs-Cookie');
  return pair;
}

// Ein Schritt: Erklärung, Request, Status-Vergleich. Abweichung → Kreuz und Abbruch (Exit 1).
async function expectStatus(
  label: string,
  expected: number,
  request: () => Promise<Injected>,
): Promise<Injected> {
  const res = await request();
  const ok = res.statusCode === expected;
  print(
    `   ${ok ? OK : FAIL} ${label} → HTTP ${res.statusCode}${ok ? '' : ` (erwartet ${expected})`}`,
  );
  if (!ok) throw new UnexpectedStatus(`Schritt „${label}" lieferte ${res.statusCode}`);
  return res;
}

function check(ok: boolean, label: string): void {
  print(`   ${ok ? OK : FAIL} ${label}`);
  if (!ok) throw new UnexpectedStatus(`Prüfung „${label}" fehlgeschlagen`);
}

function heading(step: number, title: string, explanation: string): void {
  print(`\n${'-'.repeat(78)}\n${step}) ${title}\n   ${explanation}`);
}

interface Restaurant {
  readonly id: string;
  readonly itemId: string;
  readonly variantId: string;
}

async function seedRestaurant(migrator: Migrator, name: string): Promise<Restaurant> {
  const tenant = await seedTenant(migrator, { name });
  const tree = await seedMenuTree(migrator, tenant.id);
  const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Margherita (erfunden)',
    variantName: 'normal',
    priceCents: PRICE_CENTS,
  });
  return { id: tenant.id, itemId: item.itemId, variantId: item.variantId };
}

function pickupBody(r: Restaurant): Record<string, unknown> {
  return {
    order_type: 'pickup',
    idempotency_key: `demo-${randomUUID()}`,
    items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
    contact_name: 'Abholer (erfunden)',
  };
}

async function orderCount(tenantId: string): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ n: string }>(sql`select count(*)::text as n from orders`);
    return Number(r.rows[0]?.n ?? '0');
  });
}

async function orderStatus(tenantId: string, orderId: string): Promise<string> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ status: string }>(
      sql`select status from orders where id = ${orderId}`,
    );
    return r.rows[0]?.status ?? '—';
  });
}

async function eventActors(
  tenantId: string,
  orderId: string,
): Promise<ReadonlyArray<{ type: string; actor: string }>> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ type: string; actor: string }>(
      sql`select type, actor from order_events where order_id = ${orderId} order by seq`,
    );
    return r.rows;
  });
}

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = await connectOrFail(newMigratorClient());
  const app = buildApp({ deps });
  try {
    print('fluvo — Vorführung AP-026: HTTP-Grenze, Anmeldung und Rollen');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print(
      '\nTabellen frisch angelegt (dazu: users, devices, auth_sessions, auth_attempts, invitations).',
    );

    const operatorKey = process.env[OPERATOR_KEY_ENV];
    if (operatorKey === undefined || operatorKey.length < OPERATOR_KEY_MIN_LENGTH) {
      process.env[OPERATOR_KEY_ENV] = DEMO_OPERATOR_KEY;
      print(
        `Hinweis: ${OPERATOR_KEY_ENV} war nicht (ausreichend lang) gesetzt — die Demo setzt einen ` +
          'erfundenen Schlüssel nur für diesen Lauf.',
      );
    }
    const presentedKey = process.env[OPERATOR_KEY_ENV] ?? '';

    // Restaurant A mit Karte und einer Annahme-Person (PIN nur als Hash), Restaurant B als Nachbar.
    // Der Inhaber entsteht erst in Schritt 1 über die Einladung (AP-027).
    const a = await seedRestaurant(migrator, 'Pizzeria Demo A (erfunden)');
    const b = await seedRestaurant(migrator, 'Pizzeria Demo B (erfunden)');
    const annahmeId = await seedUser(migrator, a.id, {
      role: 'annahme',
      displayName: 'Annahme (erfunden)',
      pinHash: await hashPin(PIN_ANNAHME, deps),
    });
    print(
      `Restaurant A ${short(a.id)} mit Annahme-Person ${short(annahmeId)}; Restaurant B ${short(b.id)}.`,
    );

    // ------------------------------------------------------------------ 1) Inhaber-Zugang, Gerät
    heading(
      1,
      'Inhaber-Zugang einrichten und Tresen-Tablet registrieren',
      'Der Betreiber-Schlüssel stellt nur noch die erste Einladung aus (AP-027). Der Inhaber löst sie ein, ' +
        'meldet sich an und registriert das Tablet selbst — das Token erscheint genau einmal.',
    );
    await expectStatus('POST /devices mit Betreiber-Schlüssel (seit AP-027 geschlossen)', 401, () =>
      app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': presentedKey },
        payload: { kind: 'annahme_tablet' },
      }),
    );
    const invited = await expectStatus('POST /invitations mit Betreiber-Schlüssel', 201, () =>
      app.inject({
        method: 'POST',
        url: '/invitations',
        headers: { 'x-operator-key': presentedKey },
        payload: { tenant_id: a.id, purpose: 'owner_setup', display_name: 'Inhaber (erfunden)' },
      }),
    );
    const invitedBody: unknown = invited.json();
    const ownerId = requireField(invitedBody, 'user_id');
    const invitationToken = requireField(invitedBody, 'token');
    print(
      `   Inhaber ${short(ownerId)} angelegt; der Einladungs-Link geht im Piloten manuell an den Inhaber.`,
    );
    const redeemed = await expectStatus(
      'POST /invitations/redeem (Handy registrieren, Code setzen)',
      200,
      () =>
        app.inject({
          method: 'POST',
          url: '/invitations/redeem',
          payload: {
            token: invitationToken,
            pin: PIN_OWNER,
            device_label: 'Inhaber-Handy (erfunden)',
          },
        }),
    );
    const phoneToken = requireField(redeemed.json(), 'device_token');
    const ownerPhoneSignedIn = await expectStatus('POST /auth/login (Inhaber am Handy)', 200, () =>
      app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: phoneToken, user_id: ownerId, pin: PIN_OWNER },
      }),
    );
    const ownerPhoneCookie = sessionCookieOf(ownerPhoneSignedIn);
    const registered = await expectStatus('POST /devices als Inhaber (Tresen-Tablet)', 201, () =>
      app.inject({
        method: 'POST',
        url: '/devices',
        headers: { cookie: ownerPhoneCookie },
        payload: { kind: 'annahme_tablet', label: 'Tresen-Tablet (erfunden)' },
      }),
    );
    const registeredBody: unknown = registered.json();
    const deviceToken = requireField(registeredBody, 'token');
    const deviceId = requireField(registeredBody, 'device_id');
    print(
      `   Gerät ${short(deviceId)}, Token ${deviceToken.slice(0, 6)}… (wird nie wieder angezeigt, nur als Hash gespeichert).`,
    );

    // ------------------------------------------------------------------ 2) ohne Anmeldung
    heading(
      2,
      'Ohne Anmeldung bestellen',
      'Wer kein Sitzungs-Cookie hat, kommt an keine Bestellroute.',
    );
    await expectStatus('POST /orders ohne Cookie', 401, () =>
      app.inject({ method: 'POST', url: '/orders', payload: pickupBody(a) }),
    );

    // ------------------------------------------------------------------ 3) falscher PIN, Sperre
    heading(
      3,
      'Falscher PIN und Sperre',
      `Ein falscher PIN wird generisch abgelehnt; nach ${LOCK_ATTEMPTS} Fehlversuchen ist die Person 5 Minuten gesperrt.`,
    );
    const login = (userId: string, pin: string): Promise<Injected> =>
      app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: deviceToken, user_id: userId, pin },
      });
    await expectStatus('Anmeldung mit falschem PIN', 401, () => login(annahmeId, PIN_WRONG));
    for (let i = 2; i <= LOCK_ATTEMPTS; i += 1) {
      await expectStatus(`Fehlversuch ${i} von ${LOCK_ATTEMPTS}`, 401, () =>
        login(annahmeId, PIN_WRONG),
      );
    }
    await expectStatus('Anmeldung mit RICHTIGEM PIN während der Sperre', 423, () =>
      login(annahmeId, PIN_ANNAHME),
    );
    clock = new Date(clock.getTime() + LOCK_DURATION_MS + 1000);
    print('   Demo-Uhr springt 5 Minuten und 1 Sekunde vor — die Sperre ist abgelaufen.');

    // ------------------------------------------------------------------ 4) Anmeldung Annahme
    heading(
      4,
      'Annahme-Person meldet sich an',
      'Richtiger PIN am registrierten Gerät: Sitzung als HttpOnly-Cookie, Schicht wird eröffnet.',
    );
    const signedIn = await expectStatus('POST /auth/login (Annahme)', 200, () =>
      login(annahmeId, PIN_ANNAHME),
    );
    const annahmeCookie = sessionCookieOf(signedIn);
    const signedInBody: unknown = signedIn.json();
    const shiftId = requireField(signedInBody, 'shift_id');
    check(stringField(signedInBody, 'role') === 'annahme', 'Antwort nennt die Rolle „annahme"');
    check(
      !JSON.stringify(signedInBody).includes(annahmeCookie.split('=')[1] ?? '\u0000'),
      'Sitzungs-Token steht NUR im Cookie, nicht im Antwort-Body',
    );
    print(`   Schicht ${short(shiftId)} eröffnet.`);

    // ------------------------------------------------------------------ 5) Bestellung anlegen
    heading(
      5,
      'Bestellung anlegen (Abholung)',
      'Der Server stempelt den Akteur aus der Sitzung in jedes Ereignis — der Client kann ihn nicht wählen.',
    );
    const created = await expectStatus('POST /orders mit Sitzung', 201, () =>
      app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: annahmeCookie },
        payload: pickupBody(a),
      }),
    );
    const orderId = requireField(created.json(), 'order_id');
    const actors = await eventActors(a.id, orderId);
    const expectedActor = `user:${annahmeId}`;
    check(
      actors.length > 0 && actors.every((e) => e.actor === expectedActor),
      `Ereignis(se) ${actors.map((e) => e.type).join(', ')} tragen actor = user:${short(annahmeId)}`,
    );

    // ------------------------------------------------------------------ 6) Rolle im Body
    heading(
      6,
      'Rolle im Body mitschicken',
      'Wer „role: owner" in den Body schreibt, wird abgelehnt — und es entsteht keine Bestellung.',
    );
    const before = await orderCount(a.id);
    await expectStatus('POST /orders mit role: owner im Body', 400, () =>
      app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: annahmeCookie },
        payload: { ...pickupBody(a), role: 'owner' },
      }),
    );
    check((await orderCount(a.id)) === before, `Bestellzahl unverändert (${before})`);

    // ------------------------------------------------------------------ 7) Kassieren, Storno-Versuch
    heading(
      7,
      'Kassieren und Storno-Versuch',
      'Die Annahme kassiert bar; die Bestellung ist damit übergeben. Storno aus dem Endzustand darf nur der Inhaber.',
    );
    await expectStatus('POST /orders/:id/collect (bar)', 200, () =>
      app.inject({
        method: 'POST',
        url: `/orders/${orderId}/collect`,
        headers: { cookie: annahmeCookie },
        payload: { shift_id: shiftId, cash_cents: PRICE_CENTS, voucher_cents: 0 },
      }),
    );
    const statusAfterCollect = await orderStatus(a.id, orderId);
    check(statusAfterCollect === 'handed_over', `Bestellung steht auf „${statusAfterCollect}"`);
    await expectStatus('POST /orders/:id/cancel als Annahme aus Endzustand', 403, () =>
      app.inject({
        method: 'POST',
        url: `/orders/${orderId}/cancel`,
        headers: { cookie: annahmeCookie },
        payload: { reason: 'reklamation' },
      }),
    );

    // ------------------------------------------------------------------ 8) Zweiter Tenant
    heading(
      8,
      'Fremdes Restaurant',
      'Restaurant B hat eine eigene Bestellung. Die Sitzung von A sieht sie nicht — als gäbe es sie nicht.',
    );
    const orderB = await withTenant(b.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: 'system',
          idempotency_key: `demo-b-${randomUUID()}`,
          items: [{ item_id: b.itemId, variant_id: b.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!orderB.ok) throw new Error(`Bestellung bei B nicht angelegt: ${orderB.error}`);
    await expectStatus('POST /orders/:id/cancel mit Sitzung A auf Bestellung B', 404, () =>
      app.inject({
        method: 'POST',
        url: `/orders/${orderB.order_id}/cancel`,
        headers: { cookie: annahmeCookie },
        payload: { reason: 'kunde_abgesagt' },
      }),
    );
    check(
      (await orderStatus(b.id, orderB.order_id)) === 'received',
      'Bestellung bei B ist unverändert „received"',
    );

    // ------------------------------------------------------------------ 9) Inhaber
    heading(
      9,
      'Inhaber meldet sich am selben Gerät an',
      'Ein Gerät hat genau eine Sitzung: die der Annahme endet; der Inhaber (Code aus der Einladung) darf aus dem Endzustand stornieren.',
    );
    const ownerSignedIn = await expectStatus('POST /auth/login (Inhaber)', 200, () =>
      login(ownerId, PIN_OWNER),
    );
    const ownerCookie = sessionCookieOf(ownerSignedIn);
    await expectStatus('Altes Annahme-Cookie nach dem Wechsel', 401, () =>
      app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: annahmeCookie },
        payload: pickupBody(a),
      }),
    );
    await expectStatus('POST /orders/:id/cancel als Inhaber aus Endzustand', 200, () =>
      app.inject({
        method: 'POST',
        url: `/orders/${orderId}/cancel`,
        headers: { cookie: ownerCookie },
        payload: { reason: 'reklamation' },
      }),
    );
    const statusAfterCancel = await orderStatus(a.id, orderId);
    check(statusAfterCancel === 'cancelled', `Bestellung steht auf „${statusAfterCancel}"`);
    const cancelActor = (await eventActors(a.id, orderId)).at(-1);
    check(
      cancelActor?.actor === `user:${ownerId}`,
      `Storno-Ereignis trägt actor = user:${short(ownerId)}`,
    );

    // ------------------------------------------------------------------ 10) Abmelden
    heading(
      10,
      'Abmelden',
      'Nach dem Abmelden ist das Cookie wertlos — auch wenn es jemand kopiert hat.',
    );
    await expectStatus('POST /auth/logout', 204, () =>
      app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie: ownerCookie } }),
    );
    await expectStatus('POST /orders mit altem Inhaber-Cookie', 401, () =>
      app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: ownerCookie },
        payload: pickupBody(a),
      }),
    );

    print(`\n${'='.repeat(78)}\nAlle Schritte wie erwartet.`);
  } finally {
    await app.close().catch(() => {});
    await migrator.end().catch(() => {});
  }
}

main().catch((error: unknown) => {
  print(`\n[FEHLER] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
