import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { assertLocalTestDatabase } from '../../../packages/db/test/helpers/assert-local-db.js';
import { connectOrFail, newMigratorClient } from '../../../packages/db/test/helpers/db-clients.js';
import { applyMigrations } from '../../../packages/db/test/helpers/migrate.js';
import { seedTenant } from '../../../packages/db/test/helpers/seed.js';

// Vorführung zu AP-027 (Inhaber-Zugang per Einladungs-Link, Geräte- und Personenverwaltung). Läuft OHNE
// Netz über `app.inject()` — wie die Routen-Tests — gegen die lokale Postgres aus `.env`. Jeder Schritt
// zeigt eine Zeile in Alltagssprache und den HTTP-Status; ein unerwarteter Status bricht sofort mit
// Exit-Code 1 ab.
//
//  1) Betreiber erzeugt die Einladung (Betreiber-Schlüssel) → Link, gekürzt; Versand im Piloten manuell
//  2) Inhaber löst den Link ein → Handy registriert, Code gesetzt; keine Sitzung aus dem Link
//  3) derselbe Link ein zweites Mal → 409
//  4) neue Einladung, Uhr springt 8 Tage → abgelaufen → 409
//  5) Inhaber meldet sich am Handy an (Person + Code) → 200
//  6) Inhaber legt Mitarbeiter mit PIN an → 201
//  7) Inhaber registriert das Annahme-Tablet → 201, Token genau einmal sichtbar
//  8) Mitarbeiter meldet sich am Tablet an → 200; versucht selbst Mitarbeiter anzulegen → 403
//  9) Inhaber widerruft das Tablet → 200; Anmeldung dort → 401
// 10) Inhaber will sich selbst deaktivieren → 409 `last_owner` (der Inhaber ist nie deaktivierbar)
// 11) Betreiber versucht eine zweite Erst-Einladung ohne user_id → 409 `owner_exists`
//
// Es gibt genau EINEN Inhaber je Restaurant (Sirat, 2026-10-13): `/users` legt nur Annahme-Personen an
// (ein `role` im Body → 400), der Inhaber-Code wird nur per Einladung gesetzt, ein zweiter Inhaber
// entsteht nirgends. Ein Inhaberwechsel ist ein Betreiber-Vorgang (Folge-AP).
//
// Die Uhr wird hereingereicht (Dienstag 2026-10-13, 12:00 Europe/Berlin) — keine echte Wartezeit.
// Nur erfundene Daten; in der Ausgabe stehen nur IDs (gekürzt), nie PIN, Link oder vollständige Token.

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

const PIN_OWNER = '1357';
const PIN_STAFF = '2580';
const INVITATION_LIFETIME_DAYS = 7;
const EXPIRY_JUMP_DAYS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const OPERATOR_KEY_ENV = 'FLUVO_OPERATOR_KEY';
const OPERATOR_KEY_MIN_LENGTH = 32;
const DEMO_OPERATOR_KEY = 'demo-betreiber-schluessel-erfunden-ap027-nur-lokal';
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

function hasSessionCookie(res: Injected): boolean {
  const raw = res.headers['set-cookie'];
  const lines = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return lines.some((l) => l.startsWith(`${SESSION_COOKIE}=`));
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

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = await connectOrFail(newMigratorClient());
  const app = buildApp({ deps });
  try {
    print('fluvo — Vorführung AP-027: Inhaber-Zugang per Einladung, Geräte und Personen verwalten');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (dazu: invitations, users, devices, auth_sessions).');

    const operatorKey = process.env[OPERATOR_KEY_ENV];
    if (operatorKey === undefined || operatorKey.length < OPERATOR_KEY_MIN_LENGTH) {
      process.env[OPERATOR_KEY_ENV] = DEMO_OPERATOR_KEY;
      print(
        `Hinweis: ${OPERATOR_KEY_ENV} war nicht (ausreichend lang) gesetzt — die Demo setzt einen ` +
          'erfundenen Schlüssel nur für diesen Lauf.',
      );
    }
    const presentedKey = process.env[OPERATOR_KEY_ENV] ?? '';

    // Ein Restaurant ohne Personen — der Inhaber entsteht erst über die Einladung.
    const tenant = await seedTenant(migrator, { name: 'Pizzeria Demo (erfunden)' });
    print(`Restaurant ${short(tenant.id)} angelegt (Tenant bleibt Seed, ADR 0026).`);

    const createInvitation = (
      payload: Record<string, unknown>,
      headers: Record<string, string>,
    ): Promise<Injected> => app.inject({ method: 'POST', url: '/invitations', headers, payload });
    const redeem = (token: string, pin: string, label: string): Promise<Injected> =>
      app.inject({
        method: 'POST',
        url: '/invitations/redeem',
        payload: { token, pin, device_label: label },
      });
    const login = (deviceToken: string, userId: string, pin: string): Promise<Injected> =>
      app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { device_token: deviceToken, user_id: userId, pin },
      });

    // ------------------------------------------------------------------ 1) Einladung
    heading(
      1,
      'Betreiber erzeugt die Einladung',
      `Nur der Betreiber-Schlüssel darf die ERSTE Einladung eines Restaurants ausstellen. Gültig ${INVITATION_LIFETIME_DAYS} Tage, einmalig.`,
    );
    await expectStatus('POST /invitations ohne Schlüssel und ohne Sitzung', 401, () =>
      createInvitation({ tenant_id: tenant.id, purpose: 'owner_setup' }, {}),
    );
    const invited = await expectStatus('POST /invitations mit Betreiber-Schlüssel', 201, () =>
      createInvitation(
        { tenant_id: tenant.id, purpose: 'owner_setup', display_name: 'Inhaber (erfunden)' },
        { 'x-operator-key': presentedKey },
      ),
    );
    const invitedBody: unknown = invited.json();
    const ownerId = requireField(invitedBody, 'user_id');
    const invitationId = requireField(invitedBody, 'invitation_id');
    const invitationToken = requireField(invitedBody, 'token');
    check(
      stringField(invitedBody, 'delivery') === 'manual',
      'Zustellung „manual" — im Piloten verschickt Sirat den Link selbst, kein Mail-Dienst',
    );
    print(
      `   Inhaber ${short(ownerId)} angelegt (noch ohne Code), Einladung ${short(invitationId)}.` +
        `\n   Link: /einladung#${invitationToken.slice(0, 6)}… (gekürzt).`,
    );

    // ------------------------------------------------------------------ 2) Einlösen
    heading(
      2,
      'Inhaber löst den Link ein',
      'Der Link registriert das Handy des Inhabers als Gerät und setzt seinen Code. Er meldet NICHT an.',
    );
    const redeemed = await expectStatus('POST /invitations/redeem (Handy, Code)', 200, () =>
      redeem(invitationToken, PIN_OWNER, 'Inhaber-Handy (erfunden)'),
    );
    const redeemedBody: unknown = redeemed.json();
    const phoneId = requireField(redeemedBody, 'device_id');
    const phoneToken = requireField(redeemedBody, 'device_token');
    check(
      stringField(redeemedBody, 'user_id') === ownerId,
      'Antwort nennt den eingeladenen Inhaber',
    );
    check(!hasSessionCookie(redeemed), 'Kein Sitzungs-Cookie — Einlösen meldet nicht an');
    check(
      !redeemed.body.includes(invitationToken) && !redeemed.body.includes(PIN_OWNER),
      'Weder Einladungs-Token noch Code stehen in der Antwort',
    );
    print(
      `   Handy ${short(phoneId)} registriert, Geräte-Token ${phoneToken.slice(0, 6)}… (nur einmal sichtbar).`,
    );

    // ------------------------------------------------------------------ 3) zweites Einlösen
    heading(
      3,
      'Derselbe Link ein zweites Mal',
      'Ein Einladungs-Link ist genau einmal gültig. Danach wird er abgelehnt — ohne zu verraten, ob er je existiert hat.',
    );
    const second = await expectStatus('POST /invitations/redeem mit verbrauchtem Link', 409, () =>
      redeem(invitationToken, PIN_OWNER, 'Fremdes Handy (erfunden)'),
    );
    check(second.body.includes('invitation_invalid'), 'Generische Ablehnung „invitation_invalid"');

    // ------------------------------------------------------------------ 4) abgelaufen
    heading(
      4,
      'Abgelaufene Einladung',
      `Der Betreiber stellt eine neue Einladung (Code zurücksetzen) aus; die Demo-Uhr springt ${EXPIRY_JUMP_DAYS} Tage vor.`,
    );
    const reset = await expectStatus(
      'POST /invitations (owner_reset) mit Betreiber-Schlüssel',
      201,
      () =>
        createInvitation(
          { tenant_id: tenant.id, purpose: 'owner_reset', user_id: ownerId },
          { 'x-operator-key': presentedKey },
        ),
    );
    const resetToken = requireField(reset.json(), 'token');
    clock = new Date(clock.getTime() + EXPIRY_JUMP_DAYS * DAY_MS);
    print(`   Demo-Uhr springt ${EXPIRY_JUMP_DAYS} Tage vor — die Einladung ist abgelaufen.`);
    const expired = await expectStatus('POST /invitations/redeem mit abgelaufenem Link', 409, () =>
      redeem(resetToken, PIN_OWNER, 'Inhaber-Handy (erfunden)'),
    );
    check(
      expired.body === second.body,
      'Ablehnung ist ununterscheidbar von der des verbrauchten Links',
    );

    // ------------------------------------------------------------------ 5) Anmeldung Inhaber
    heading(
      5,
      'Inhaber meldet sich am Handy an',
      'Alltag wie beim Personal: Person + Code am registrierten Gerät (AP-026). Sitzung als HttpOnly-Cookie.',
    );
    const ownerSignedIn = await expectStatus('POST /auth/login (Inhaber, Handy)', 200, () =>
      login(phoneToken, ownerId, PIN_OWNER),
    );
    const ownerCookie = sessionCookieOf(ownerSignedIn);
    check(stringField(ownerSignedIn.json(), 'role') === 'owner', 'Antwort nennt die Rolle „owner"');

    // ------------------------------------------------------------------ 6) Mitarbeiter
    heading(
      6,
      'Inhaber legt Mitarbeiter an',
      'Nur der Inhaber darf Personen anlegen — und zwar immer Annahme-Personen: eine Rolle im Body wird abgelehnt. Der PIN wird nur als Hash gespeichert und erscheint nirgends.',
    );
    await expectStatus('POST /users mit role: owner im Body', 400, () =>
      app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: ownerCookie },
        payload: { role: 'owner', displayName: 'Zweiter Inhaber (erfunden)' },
      }),
    );
    const staffCreated = await expectStatus('POST /users (Annahme mit PIN)', 201, () =>
      app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: ownerCookie },
        payload: { displayName: 'Annahme (erfunden)', pin: PIN_STAFF },
      }),
    );
    const staffId = requireField(staffCreated.json(), 'user_id');
    check(!staffCreated.body.includes(PIN_STAFF), 'PIN steht nicht in der Antwort');
    print(`   Mitarbeiter ${short(staffId)} angelegt (Rolle „annahme", vom Server gesetzt).`);

    // ------------------------------------------------------------------ 7) Tablet
    heading(
      7,
      'Inhaber registriert das Annahme-Tablet',
      'Geräte registriert der Inhaber selbst — der Betreiber-Schlüssel öffnet /devices nicht mehr (ADR 0026 T6).',
    );
    await expectStatus('POST /devices mit Betreiber-Schlüssel', 401, () =>
      app.inject({
        method: 'POST',
        url: '/devices',
        headers: { 'x-operator-key': presentedKey },
        payload: { kind: 'annahme_tablet' },
      }),
    );
    const tabletRegistered = await expectStatus('POST /devices als Inhaber', 201, () =>
      app.inject({
        method: 'POST',
        url: '/devices',
        headers: { cookie: ownerCookie },
        payload: { kind: 'annahme_tablet', label: 'Annahme-Tablet (erfunden)' },
      }),
    );
    const tabletBody: unknown = tabletRegistered.json();
    const tabletId = requireField(tabletBody, 'device_id');
    const tabletToken = requireField(tabletBody, 'token');
    print(
      `   Tablet ${short(tabletId)}, Token ${tabletToken.slice(0, 6)}… (wird nie wieder angezeigt, nur als Hash gespeichert).`,
    );

    // ------------------------------------------------------------------ 8) Mitarbeiter am Tablet
    heading(
      8,
      'Mitarbeiter meldet sich am Tablet an',
      'Anmeldung klappt; die Verwaltung von Personen bleibt ihm verwehrt — Rolle kommt aus der Sitzung.',
    );
    const staffSignedIn = await expectStatus('POST /auth/login (Mitarbeiter, Tablet)', 200, () =>
      login(tabletToken, staffId, PIN_STAFF),
    );
    const staffCookie = sessionCookieOf(staffSignedIn);
    await expectStatus('POST /users als Mitarbeiter', 403, () =>
      app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: staffCookie },
        payload: { displayName: 'Kollege (erfunden)' },
      }),
    );

    // ------------------------------------------------------------------ 9) Tablet widerrufen
    heading(
      9,
      'Inhaber widerruft das Tablet',
      'Ein widerrufenes Gerät ist sofort wertlos: laufende Sitzung endet, neue Anmeldung scheitert.',
    );
    await expectStatus('POST /devices/:id/revoke als Inhaber', 200, () =>
      app.inject({
        method: 'POST',
        url: `/devices/${tabletId}/revoke`,
        headers: { cookie: ownerCookie },
        payload: {},
      }),
    );
    await expectStatus('Alte Mitarbeiter-Sitzung am Tablet', 401, () =>
      app.inject({
        method: 'POST',
        url: '/users',
        headers: { cookie: staffCookie },
        payload: { displayName: 'Kollege (erfunden)' },
      }),
    );
    await expectStatus('POST /auth/login am widerrufenen Tablet', 401, () =>
      login(tabletToken, staffId, PIN_STAFF),
    );

    // ------------------------------------------------------------------ 10) Inhaber unantastbar
    heading(
      10,
      'Der Inhaber kann sich nicht selbst aussperren',
      'Es gibt genau einen Inhaber je Restaurant — er kann nie deaktiviert werden. Ein Inhaberwechsel ist ein Betreiber-Vorgang.',
    );
    const lastOwner = await expectStatus('POST /users/:id/deactivate (sich selbst)', 409, () =>
      app.inject({
        method: 'POST',
        url: `/users/${ownerId}/deactivate`,
        headers: { cookie: ownerCookie },
        payload: {},
      }),
    );
    check(lastOwner.body.includes('last_owner'), 'Grund „last_owner"');
    await expectStatus('POST /users/:id/pin (eigener Inhaber-Code über die Verwaltung)', 403, () =>
      app.inject({
        method: 'POST',
        url: `/users/${ownerId}/pin`,
        headers: { cookie: ownerCookie },
        payload: { pin: '9999' },
      }),
    );
    print('   Der Inhaber-Code wird nur über eine Betreiber-Einladung (Zurücksetzen) neu gesetzt.');
    await expectStatus('POST /auth/login (Inhaber weiterhin am Handy)', 200, () =>
      login(phoneToken, ownerId, PIN_OWNER),
    );

    // ------------------------------------------------------------------ 11) kein zweiter Inhaber
    heading(
      11,
      'Betreiber versucht eine zweite Erst-Einladung',
      'Eine Erst-Einladung ohne Person legt den Inhaber an — hat das Restaurant schon einen, wird sie abgelehnt.',
    );
    const secondSetup = await expectStatus(
      'POST /invitations (owner_setup ohne user_id, Inhaber existiert)',
      409,
      () =>
        createInvitation(
          { tenant_id: tenant.id, purpose: 'owner_setup', display_name: 'Zweiter (erfunden)' },
          { 'x-operator-key': presentedKey },
        ),
    );
    check(secondSetup.body.includes('owner_exists'), 'Grund „owner_exists"');
    check(!secondSetup.body.includes('token'), 'Kein Token in der Ablehnung');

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
