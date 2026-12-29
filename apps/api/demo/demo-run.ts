import {
  advanceOrder,
  amendOrder,
  createMenuItem,
  createOrder,
  findMenuItemSuggestions,
  findStreetSuggestions,
  type CreateMenuItemResult,
} from '@fluvo/core';
import { importStreets } from '@fluvo/db/maintenance';
import {
  BusinessDayClosingResponseSchema,
  OwnerLogResponseSchema,
  type MenuItemSuggestion,
  type StreetRow,
} from '@fluvo/schemas';

// Treffer der reinen Artikelsuche (ohne Verfuegbarkeit, die liefert erst die Karte).
type ItemMatch = Omit<MenuItemSuggestion, 'available'>;
import { sql, withTenant } from '@fluvo/db';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  OPERATOR_KEY_ENV,
  OPERATOR_KEY_HEADER,
  OPERATOR_KEY_MIN_LENGTH,
} from '../src/operator-key.js';
import { COOKIE_NAME } from '../src/plugins/auth.js';
import { demoAmendFrozen } from './demo-amend-frozen.js';
import { demoDayList } from './demo-day.js';
import { demoDelivery } from './demo-delivery.js';
import { demoDispatch, demoPrintJobs } from './demo-dispatch.js';
import { demoErrorReport } from './demo-error-report.js';
import { demoHistory } from './demo-history.js';
import { demoManualTotal } from './demo-manual-total.js';
import { demoOrdering } from './demo-ordering.js';
import { demoMenu } from './demo-menu.js';
import { demoOffers } from './demo-offers.js';
import { demoOnboarding } from './demo-onboarding.js';
import { demoVoiceChecks } from './demo-voice-checks.js';
import { demoVoiceRetell } from './demo-voice-retell-section.js';
import { demoVoiceAgent } from './demo-voice-agent-section.js';
import { demoVoiceAgentSync } from './demo-voice-agent-sync-section.js';
import { demoVoiceAfterCall } from './demo-voice-after-call-section.js';
import { demoVoiceIntake } from './demo-voice-intake-section.js';
import { demoOperatorBillingDetails } from './demo-operator-billing-details.js';
import { demoOperatorContract } from './demo-operator-contract.js';
import { demoOperatorAccess } from './demo-operator-access.js';
import { demoOperatorDirectory } from './demo-operator-directory.js';
import { demoOperatorPriceList } from './demo-operator-price-list.js';
import { demoOperatorSignIn } from './demo-operator-sign-in.js';
import { demoSite } from './demo-site.js';
import { demoVoiceOrder } from './demo-voice-order-section.js';
import {
  connectOrFail,
  freshToken,
  newMigratorClient,
  resetDatabase,
  seedDevice,
  seedAlwaysOpen,
  seedSession,
  seedTenant,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// Vorführung des Gesamtablaufs (`pnpm demo`) ohne Netz über `app.inject()` gegen die lokale Postgres.
// Ein unerwarteter Status bricht sofort mit Exit-Code 1 ab. Die DB wird zu Beginn zurückgesetzt, damit
// sich die Vorführung beliebig oft starten lässt. Die Uhr wird hereingereicht, damit Sperrfristen ohne
// echte Wartezeit ablaufen. In der Ausgabe stehen nur gekürzte IDs, nie PIN, Link oder vollständige Token.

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
const PIN_WRONG = '0000';
const LOCK_ATTEMPTS = 5;
const LOCK_DURATION_MS = 5 * 60 * 1000;
const INVITATION_LIFETIME_DAYS = 7;
const EXPIRY_JUMP_DAYS = 8;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRICE_CENTS = 850;
const DEMO_OPERATOR_KEY = 'demo-betreiber-schluessel-erfunden-nur-lokal';

type App = ReturnType<typeof buildApp>;
type Injected = Awaited<ReturnType<App['inject']>>;

class UnexpectedStatus extends Error {}

function short(id: string): string {
  return `${id.slice(0, 8)}…`;
}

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

// Ein verschachteltes Zeichenketten-Feld (z. B. `user.role`, `restaurant.name`) ohne `as`-Cast lesen.
function nestedString(body: unknown, outer: string, key: string): string | undefined {
  if (typeof body !== 'object' || body === null || !(outer in body)) return undefined;
  return stringField(Reflect.get(body, outer), key);
}

// Die `user_id`s aus einer `{ people: [...] }`-Antwort — ohne Anzeigenamen in die Ausgabe zu ziehen.
function personIds(body: unknown): Set<string> {
  const ids = new Set<string>();
  if (typeof body !== 'object' || body === null || !('people' in body)) return ids;
  const people: unknown = Reflect.get(body, 'people');
  if (!Array.isArray(people)) return ids;
  for (const person of people) {
    const id = stringField(person, 'user_id');
    if (id !== undefined) ids.add(id);
  }
  return ids;
}

function setCookieLines(res: Injected): string[] {
  const raw = res.headers['set-cookie'];
  return raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
}

// Holt `__Host-fluvo_session=<token>` aus dem Set-Cookie-Header — der fertige Cookie-Wert für den nächsten Request.
function sessionCookieOf(res: Injected): string {
  const pair = setCookieLines(res)
    .find((l) => l.startsWith(`${COOKIE_NAME}=`))
    ?.split(';')[0];
  if (pair === undefined || pair === `${COOKIE_NAME}=`) throw new Error('kein Sitzungs-Cookie');
  return pair;
}

function hasSessionCookie(res: Injected): boolean {
  return setCookieLines(res).some((l) => l.startsWith(`${COOKIE_NAME}=`));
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

async function seedRestaurant(
  migrator: Parameters<typeof seedTenant>[0],
  name: string,
): Promise<Restaurant> {
  const tenant = await seedTenant(migrator, { name });
  await seedAlwaysOpen(migrator, tenant.id);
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

async function orderBusinessDate(tenantId: string, orderId: string): Promise<string> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ d: string }>(
      sql`select business_date::text as d from orders where id = ${orderId}`,
    );
    const d = r.rows[0]?.d;
    if (d === undefined) throw new Error('Geschäftstag der Bestellung nicht gefunden');
    return d;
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

// Kleine Straßenliste im neutralen CSV-Format. Öffentliche Ortsnamen/PLZ, Straßen erfunden
// gekennzeichnet — keine Personendaten, kein Netz. 74405 = Gaildorf mit Teilorten, 10115 = Berlin-Mitte.
const DEMO_STREETS_CSV = [
  'street,city,district,postal_code',
  'Hauptstraße,Gaildorf (erfunden),Gaildorf (erfunden),74405',
  'Hauptstraße,Unterrot (erfunden),Unterrot (erfunden),74405',
  'Gartenweg (erfunden),Gaildorf (erfunden),,74405',
  'Hauptstraße,Berlin-Mitte (erfunden),,10115',
  'Lindenstraße (erfunden),Berlin-Mitte (erfunden),,10115',
].join('\n');
const DEMO_STREET_ROWS = 5;

function describeStreet(s: StreetRow): string {
  const place = [s.city, s.district !== null && s.district !== s.city ? s.district : null]
    .filter((p) => p !== null)
    .join(', ');
  return `${s.street} — ${place === '' ? 'Ort unbekannt' : place}, PLZ ${s.postal_code}`;
}

async function suggest(tenantId: string, typed: string): Promise<readonly StreetRow[]> {
  const hits = await withTenant(tenantId, (tx) => findStreetSuggestions(tx, typed));
  print(
    `   Getippt „${typed}" → ${hits.length === 0 ? 'keine Vorschläge' : `${hits.length} ${hits.length === 1 ? 'Vorschlag' : 'Vorschläge'}:`}`,
  );
  for (const hit of hits) print(`       • ${describeStreet(hit)}`);
  return hits;
}

async function streetCount(migrator: Parameters<typeof seedTenant>[0]): Promise<number> {
  const r = await migrator.query<{ n: string }>('select count(*)::text as n from streets');
  return Number(r.rows[0]?.n ?? '0');
}

async function demoStreetSuggestions(migrator: Parameters<typeof seedTenant>[0]): Promise<void> {
  heading(
    18,
    'Straßenvorschläge im Adressfeld (nur aus dem eigenen Liefergebiet)',
    'Beim Tippen einer Straße schlägt flovu passende Straßen vor — aber nur aus den PLZ, in die das Restaurant liefert. Die Liste hilft nur beim Tippen; ob geliefert wird, entscheidet weiter die Zonen-Prüfung.',
  );
  // Zwei eigene Restaurants nur mit Liefergebiet, damit der Abschnitt unabhängig von A/B bleibt.
  const gaildorf = await seedTenant(migrator, { name: 'Pizzeria Gaildorf Demo (erfunden)' });
  const gaildorfZone = await seedDeliveryZone(migrator, gaildorf.id, {
    name: 'Zone Gaildorf (erfunden)',
  });
  await seedDeliveryZonePostalCode(migrator, gaildorf.id, gaildorfZone, '74405');
  const berlin = await seedTenant(migrator, { name: 'Pizzeria Berlin Demo (erfunden)' });
  const berlinZone = await seedDeliveryZone(migrator, berlin.id, { name: 'Zone Mitte (erfunden)' });
  await seedDeliveryZonePostalCode(migrator, berlin.id, berlinZone, '10115');
  print('   Restaurant „Gaildorf" liefert in PLZ 74405, Restaurant „Berlin" in PLZ 10115.');

  const first = await importStreets(migrator, DEMO_STREETS_CSV);
  print(
    `   Straßenliste eingelesen: ${first.inserted} Straßen neu (gemeinsame Liste für alle Restaurants, 74405 und 10115).`,
  );
  check(
    first.inserted === DEMO_STREET_ROWS,
    `Alle ${DEMO_STREET_ROWS} Zeilen der Beispieldatei angelegt`,
  );

  print('\n   (1) Gleichnamige Straße in zwei Orten — Restaurant „Gaildorf":');
  for (const typed of ['Haupt', 'hauptstr']) {
    const hits = await suggest(gaildorf.id, typed);
    check(
      hits.length === 2 &&
        hits.every((h) => h.street === 'Hauptstraße' && h.postal_code === '74405') &&
        new Set(hits.map((h) => h.city)).size === 2,
      'Zwei getrennte Treffer „Hauptstraße" (Gaildorf und Unterrot), jeweils mit Ort und PLZ',
    );
  }

  print('\n   (2) Straße aus einer PLZ außerhalb des Liefergebiets — Restaurant „Gaildorf":');
  const outside = await suggest(gaildorf.id, 'Linden');
  check(outside.length === 0, 'Lindenstraße (PLZ 10115) wird in Gaildorf nicht vorgeschlagen');

  print('\n   (3) Das zweite Restaurant sieht die Straßen des ersten nicht — Restaurant „Berlin":');
  const berlinHaupt = await suggest(berlin.id, 'Haupt');
  check(
    berlinHaupt.length === 1 && berlinHaupt[0]?.postal_code === '10115',
    'Nur die Hauptstraße in 10115, keine aus Gaildorf',
  );
  const berlinGarten = await suggest(berlin.id, 'Garten');
  check(berlinGarten.length === 0, 'Gartenweg aus Gaildorf erscheint in Berlin nicht');

  print('\n   (4) Dieselbe Datei ein zweites Mal einlesen:');
  const before = await streetCount(migrator);
  const second = await importStreets(migrator, DEMO_STREETS_CSV);
  const after = await streetCount(migrator);
  print(
    `   Zweiter Lauf: ${second.inserted} neu, ${second.skipped} schon vorhanden; Straßen in der Liste vorher ${before}, nachher ${after}.`,
  );
  check(
    second.inserted === 0 && second.skipped === DEMO_STREET_ROWS && after === before,
    'Nichts doppelt angelegt',
  );

  print(
    '\n   Straßendaten © OpenStreetMap-Mitwirkende (in der Vorführung erfundene Beispielzeilen).',
  );
}

// ---------------------------------------------------------------- 19) Artikelnummer und Positionsnotiz
// Direkt über die Kern-Befehle (eine HTTP-Route kommt erst mit der Annahme-Oberfläche).
const DEMO_OWNER_ACTOR = `user:${randomUUID()}`;
const POSITION_NOTE = 'ohne Zwiebeln (erfunden)';

function describeSuggestion(s: ItemMatch): string {
  return `${(s.item_number ?? '—').padEnd(4)} ${s.name}`;
}

async function suggestItems(tenantId: string, typed: string): Promise<readonly ItemMatch[]> {
  const hits = await withTenant(tenantId, (tx) => findMenuItemSuggestions(tx, typed));
  print(
    `   Getippt „${typed}" → ${hits.length === 0 ? 'keine Vorschläge' : `${hits.length} ${hits.length === 1 ? 'Vorschlag' : 'Vorschläge'}:`}`,
  );
  for (const hit of hits) print(`       • ${describeSuggestion(hit)}`);
  return hits;
}

async function createNumberedItem(
  tenantId: string,
  categoryId: string,
  name: string,
  itemNumber: string,
): Promise<CreateMenuItemResult> {
  return withTenant(tenantId, (tx) =>
    createMenuItem(
      tx,
      {
        role: 'owner',
        actor: DEMO_OWNER_ACTOR,
        category_id: categoryId,
        name,
        item_number: itemNumber,
        tax_rate: 'reduced',
        default_price_cents: PRICE_CENTS,
      },
      deps,
    ),
  );
}

function createdIds(
  result: CreateMenuItemResult,
  label: string,
): { item: string; variant: string } {
  const variant = result.ok ? result.variantIds[0] : undefined;
  check(result.ok && variant !== undefined, label);
  if (!result.ok || variant === undefined) throw new UnexpectedStatus(label);
  return { item: result.itemId, variant };
}

async function positionNotes(
  tenantId: string,
  orderId: string,
): Promise<ReadonlyArray<{ revision: number; position_no: number; note: string }>> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ revision: number; position_no: number; note: string }>(
      sql`select revision, position_no, note from order_item_notes
           where order_id = ${orderId} order by revision, position_no`,
    );
    return r.rows.map((n) => ({
      revision: Number(n.revision),
      position_no: Number(n.position_no),
      note: n.note,
    }));
  });
}

async function eventPayloads(
  tenantId: string,
  orderId: string,
): Promise<ReadonlyArray<{ type: string; payload: unknown }>> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ type: string; payload: unknown }>(
      sql`select type, payload from order_events where order_id = ${orderId} order by seq`,
    );
    return r.rows;
  });
}

function positionsWithNote(payload: unknown): unknown {
  return typeof payload === 'object' && payload !== null && 'positions_with_note' in payload
    ? payload.positions_with_note
    : undefined;
}

async function demoItemNumbersAndNotes(migrator: Parameters<typeof seedTenant>[0]): Promise<void> {
  heading(
    19,
    'Artikelnummer, Artikelsuche und Notiz an der Position',
    'Artikel bekommen eine Nummer wie auf der Speisekarte. Beim Tippen von Nummer oder Name schlägt flovu passende Artikel vor. Eine Position kann eine kurze Notiz tragen („ohne Zwiebeln") — sie steht an der Bestellung, aber nie im Ereignis-Protokoll.',
  );
  // Zwei eigene Restaurants, damit der Abschnitt unabhängig von A/B bleibt.
  const nordTenant = await seedTenant(migrator, { name: 'Pizzeria Nord Demo (erfunden)' });
  await seedAlwaysOpen(migrator, nordTenant.id);
  const nordMenu = await seedMenuTree(migrator, nordTenant.id);
  const suedTenant = await seedTenant(migrator, { name: 'Pizzeria Süd Demo (erfunden)' });
  const suedMenu = await seedMenuTree(migrator, suedTenant.id);

  print('\n   (1) Artikel mit Nummern anlegen:');
  const salami = createdIds(
    await createNumberedItem(nordTenant.id, nordMenu.categoryId, 'Pizza Salami (erfunden)', '23'),
    'Nord: „23" Pizza Salami angelegt',
  );
  createdIds(
    await createNumberedItem(
      nordTenant.id,
      nordMenu.categoryId,
      'Pizza Salami scharf (erfunden)',
      '23a',
    ),
    'Nord: „23a" Pizza Salami scharf angelegt',
  );
  createdIds(
    await createNumberedItem(
      nordTenant.id,
      nordMenu.categoryId,
      'Pasta Weißwein-Sahne (erfunden)',
      'P12',
    ),
    'Nord: „P12" Pasta Weißwein-Sahne angelegt',
  );
  createdIds(
    await createNumberedItem(
      suedTenant.id,
      suedMenu.categoryId,
      'Pizza Salami Süd (erfunden)',
      '23',
    ),
    'Süd: ebenfalls Nummer „23" — gleiche Nummer in zwei Restaurants ist erlaubt',
  );
  const duplicate = await createNumberedItem(
    nordTenant.id,
    nordMenu.categoryId,
    'Pizza Tonno (erfunden)',
    '23A',
  );
  print(
    `   Nord: „23A" ein zweites Mal anlegen → ${duplicate.ok ? 'angelegt' : `abgelehnt (${duplicate.error})`}`,
  );
  check(
    !duplicate.ok && duplicate.error === 'item_number_taken',
    '„23A" gilt als dieselbe Nummer wie „23a" (Groß/klein egal) und ist in „Nord" schon vergeben',
  );

  print('\n   (2) Artikelsuche in „Nord":');
  const byNumber = await suggestItems(nordTenant.id, '23');
  check(
    byNumber.map((h) => h.item_number).join(',') === '23,23a',
    'Nummern-Treffer zuerst: 23, dann 23a',
  );
  const byName = await suggestItems(nordTenant.id, 'sala');
  check(
    byName.length === 2 && byName.every((h) => h.name.startsWith('Pizza Salami')),
    '„sala" findet beide Salami-Pizzen am Wortanfang im Namen',
  );
  const byEszett = await suggestItems(nordTenant.id, 'weiss');
  check(
    byEszett.length === 1 && byEszett[0]?.item_number === 'P12',
    '„weiss" findet „Weißwein" (ß und ss gelten gleich)',
  );
  print('   flovu schlägt nur vor, die Auswahl trifft der Mitarbeiter.');

  print('\n   (3) Dieselbe Eingabe in „Süd":');
  const sued = await suggestItems(suedTenant.id, '23');
  check(
    sued.length === 1 && sued[0]?.name === 'Pizza Salami Süd (erfunden)',
    'Nur der eigene Artikel aus „Süd", nichts aus „Nord"',
  );

  print('\n   (4) Bestellung mit Notiz an der Position:');
  const created = await withTenant(nordTenant.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel: 'manual',
        actor: DEMO_OWNER_ACTOR,
        idempotency_key: `demo-note-${randomUUID()}`,
        contact_name: 'Abholer (erfunden)',
        items: [
          { item_id: salami.item, variant_id: salami.variant, quantity: 1, note: POSITION_NOTE },
        ],
      },
      deps,
    ),
  );
  check(created.ok, 'Bestellung angelegt: 1 × Pizza Salami mit Notiz');
  if (!created.ok) return;
  const notesV1 = await positionNotes(nordTenant.id, created.order_id);
  for (const n of notesV1)
    print(`       Fassung ${n.revision}, Position ${n.position_no}: „${n.note}"`);
  check(
    notesV1.length === 1 && notesV1[0]?.note === POSITION_NOTE,
    'Notiz steht an Position 1 der Bestellung',
  );

  const amended = await withTenant(nordTenant.id, (tx) =>
    amendOrder(
      tx,
      {
        order_id: created.order_id,
        role: 'owner',
        actor: DEMO_OWNER_ACTOR,
        idempotency_key: `demo-note-amend-${randomUUID()}`,
        items: [
          { item_id: salami.item, variant_id: salami.variant, quantity: 2, note: POSITION_NOTE },
        ],
      },
      deps,
    ),
  );
  check(amended.ok && amended.revision === 2, 'Geändert auf 2 × Pizza Salami → neue Fassung 2');
  const notesAll = await positionNotes(nordTenant.id, created.order_id);
  for (const n of notesAll)
    print(`       Fassung ${n.revision}, Position ${n.position_no}: „${n.note}"`);
  check(
    notesAll.some((n) => n.revision === 2 && n.position_no === 1 && n.note === POSITION_NOTE),
    'Notiz steht weiter an der Position — jetzt in Fassung 2, Fassung 1 bleibt unverändert',
  );

  print('\n   Ereignis-Protokoll dieser Bestellung:');
  const events = await eventPayloads(nordTenant.id, created.order_id);
  for (const e of events) {
    print(`       ${e.type}: ${String(positionsWithNote(e.payload))} Position mit Notiz`);
  }
  check(
    events.length === 2 && events.every((e) => positionsWithNote(e.payload) === 1),
    'Im Protokoll steht nur „1 Position mit Notiz"',
  );
  check(
    events.every((e) => !JSON.stringify(e.payload).includes(POSITION_NOTE)),
    'Der Notiztext steht nicht im Ereignis-Protokoll',
  );
}

// ---------------------------------------------------------------- 20) Übersicht-Lesewege
// Offene Liste, „erledigt heute" und ein Detail über die HTTP-Routen. Die Ausgabe nennt nur die
// Tatsache „Adresse vorhanden", nie Name/Straße/Rufnummer (Regel 8).
const OVERVIEW_ACTOR = `user:${randomUUID()}`;

// Ein beliebiges Feld ohne `as`-Cast lesen (Reflect verlangt ein Objekt, darum die Wache davor).
function field(body: unknown, key: string): unknown {
  if (typeof body !== 'object' || body === null || !(key in body)) return undefined;
  return Reflect.get(body, key);
}

function arrayField(body: unknown, key: string): readonly unknown[] {
  const value = field(body, key);
  return Array.isArray(value) ? value : [];
}

function numberField(body: unknown, key: string): number | undefined {
  if (typeof body !== 'object' || body === null || !(key in body)) return undefined;
  const value: unknown = Reflect.get(body, key);
  return typeof value === 'number' ? value : undefined;
}

function present(body: unknown, key: string): boolean {
  if (typeof body !== 'object' || body === null || !(key in body)) return false;
  return Reflect.get(body, key) !== null;
}

async function demoOrderOverview(migrator: Parameters<typeof seedTenant>[0]): Promise<void> {
  heading(
    20,
    'Übersicht: offene Bestellungen, „erledigt heute" und ein Detail',
    'Die Annahme sieht ALLE offenen Bestellungen (auch von Vortagen, je mit Geschäftstag), die heute erledigten (mit Endzustand und Grund als Code) und eine Bestellung im Detail. Eine Bestellung eines anderen Restaurants taucht nie auf — auch nicht über ihre ID. Die Ausgabe zeigt nur die Tatsache „Adresse vorhanden", nie Name oder Straße.',
  );
  // „erledigt heute" vergleicht die ECHTE Ereigniszeit (von der DB gestempelt) mit dem heutigen
  // Geschäftstag (Decision C). Darum läuft dieser Abschnitt mit der echten Serveruhr, eigener App.
  const overviewNow = new Date();
  const overviewDeps = {
    now: (): Date => overviewNow,
    newId: (): string => randomUUID(),
    randomBytes: (size: number): Buffer => randomBytes(size),
  };
  // Eigenes Restaurant mit Karte, Liefergebiet, ganztags geöffnet und einer angemeldeten Sitzung.
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Übersicht Demo (erfunden)' });
  const tree = await seedMenuTree(migrator, tenant.id);
  const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Margherita (erfunden)',
    variantName: 'normal',
    priceCents: PRICE_CENTS,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Mitte (erfunden)',
    deliveryFeeCents: 200,
    minOrderCents: 0,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zone, '10115');
  await seedAlwaysOpen(migrator, tenant.id);
  const userId = await seedUser(migrator, tenant.id, {
    role: 'annahme',
    pinHash: null,
    displayName: 'Annahme Übersicht (erfunden)',
  });
  const deviceToken = freshToken();
  const deviceId = await seedDevice(migrator, tenant.id, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(deviceToken),
  });
  const sessionToken = freshToken();
  await seedSession(migrator, tenant.id, {
    userId,
    deviceId,
    tokenHash: sha256Hex(sessionToken),
    createdAt: overviewNow,
    expiresAt: new Date(overviewNow.getTime() + DAY_MS),
  });
  const cookie = `${COOKIE_NAME}=${sessionToken}`;

  // Eine offene Lieferung mit Adresse, eine übergebene Abholung, eine „nie abgeholt" beendet.
  const deliveryOrder = await withTenant(tenant.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'delivery',
        channel: 'voice',
        actor: OVERVIEW_ACTOR,
        idempotency_key: `demo-ov-del-${randomUUID()}`,
        contact_name: 'Familie Beispiel (erfunden)',
        contact_phone: '+49 30 23125 201',
        delivery_address: {
          street: 'Lindenstraße (erfunden)',
          house_number: '3',
          postal_code: '10115',
        },
        items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
      },
      deps,
    ),
  );
  if (!deliveryOrder.ok)
    throw new Error(`Übersicht: Lieferung nicht angelegt (${deliveryOrder.error})`);

  const pickupHandedOver = await withTenant(tenant.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel: 'manual',
        actor: OVERVIEW_ACTOR,
        idempotency_key: `demo-ov-pick-${randomUUID()}`,
        contact_name: 'Abholer (erfunden)',
        items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
      },
      deps,
    ),
  );
  if (!pickupHandedOver.ok)
    throw new Error(`Übersicht: Abholung nicht angelegt (${pickupHandedOver.error})`);
  await withTenant(tenant.id, (tx) =>
    advanceOrder(
      tx,
      {
        order_id: pickupHandedOver.order_id,
        role: 'annahme',
        actor: OVERVIEW_ACTOR,
        to: 'handed_over',
      },
      deps,
    ),
  );

  const unpaid = await withTenant(tenant.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel: 'voice',
        actor: OVERVIEW_ACTOR,
        idempotency_key: `demo-ov-unpaid-${randomUUID()}`,
        contact_name: 'Nie abgeholt (erfunden)',
        items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
      },
      deps,
    ),
  );
  if (!unpaid.ok) throw new Error(`Übersicht: Schwund-Bestellung nicht angelegt (${unpaid.error})`);
  await withTenant(tenant.id, (tx) =>
    advanceOrder(
      tx,
      {
        order_id: unpaid.order_id,
        role: 'annahme',
        actor: OVERVIEW_ACTOR,
        to: 'ended_unpaid',
        reason: 'nicht_abgeholt',
      },
      deps,
    ),
  );

  const app = buildApp({ deps: overviewDeps });
  try {
    print('\n   (1) Offene Bestellungen (alle offenen Geschäftstage):');
    const openRes = await expectStatus('GET /api/orders?view=open', 200, () =>
      app.inject({ method: 'GET', url: '/api/orders?view=open', headers: { cookie } }),
    );
    const openList = arrayField(openRes.json(), 'orders');
    for (const order of openList) {
      print(
        `       • #${stringField(order, 'order_number') ?? '—'} ${stringField(order, 'order_type') ?? '—'} ` +
          `(${stringField(order, 'channel') ?? '—'}) · Tag ${stringField(order, 'business_date') ?? '—'} · ` +
          `${numberField(order, 'total_cents') ?? '—'} ct · ` +
          `Adresse: ${present(order, 'delivery_address') ? 'vorhanden' : '—'}`,
      );
    }
    check(
      openList.some(
        (o) => stringField(o, 'order_number') === requireField(deliveryOrder, 'order_number'),
      ),
      'Die offene Lieferung steht in der offenen Liste',
    );
    check(
      openList.some((o) => present(o, 'delivery_address')),
      'Die offene Lieferung trägt ihre Adresszeile (die Oberfläche braucht sie; die Demo-Ausgabe zeigt nur „vorhanden")',
    );

    print('\n   (2) Erledigt heute (Endzustand und Grund als Code):');
    const doneRes = await expectStatus('GET /api/orders?view=done', 200, () =>
      app.inject({ method: 'GET', url: '/api/orders?view=done', headers: { cookie } }),
    );
    const doneList = arrayField(doneRes.json(), 'orders');
    for (const order of doneList) {
      const reason = stringField(order, 'reason_code');
      print(
        `       • #${stringField(order, 'order_number') ?? '—'} ${stringField(order, 'status') ?? '—'}` +
          `${reason === undefined ? '' : ` (Grund: ${reason})`}`,
      );
    }
    check(
      doneList.some((o) => stringField(o, 'status') === 'handed_over') &&
        doneList.some((o) => stringField(o, 'status') === 'ended_unpaid'),
      'Übergeben und „nie abgeholt" stehen in der erledigt-Liste',
    );

    print('\n   (3) Eine Bestellung im Detail (die Lieferung):');
    const detailRes = await expectStatus(
      `GET /api/orders/${short(deliveryOrder.order_id)}`,
      200,
      () =>
        app.inject({
          method: 'GET',
          url: `/api/orders/${deliveryOrder.order_id}`,
          headers: { cookie },
        }),
    );
    const detail: unknown = detailRes.json();
    const positions = arrayField(detail, 'positions');
    const delivery = field(detail, 'delivery');
    print(
      `       #${stringField(detail, 'order_number') ?? '—'} · ${positions.length} Position(en) · ` +
        `Kunde: ${present(detail, 'customer') ? 'vorhanden' : '—'} · Adresse: ${
          present(field(detail, 'customer'), 'address') ? 'vorhanden' : '—'
        } · Zone: ${stringField(delivery, 'zone_name') ?? '—'} · Summe ${numberField(detail, 'total_cents') ?? '—'} ct`,
    );
    check(
      present(field(detail, 'customer'), 'address'),
      'Das Detail trägt die Kundenadresse (für die Oberfläche; die Demo-Ausgabe zeigt nur „vorhanden")',
    );
    check(
      stringField(delivery, 'zone_name') === 'Zone Mitte (erfunden)',
      'Detail nennt die Liefer-Zone',
    );

    print('\n   (4) Eine Bestellung eines anderen Restaurants — über ihre ID:');
    const other = await seedTenant(migrator, { name: 'Pizzeria Übersicht Fremd (erfunden)' });
    await seedAlwaysOpen(migrator, other.id);
    const otherTree = await seedMenuTree(migrator, other.id);
    const otherItem = await seedOrderableItem(migrator, other.id, otherTree.categoryId, {
      name: 'Pizza Fremd (erfunden)',
      variantName: 'normal',
      priceCents: PRICE_CENTS,
    });
    const otherOrder = await withTenant(other.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: 'system',
          idempotency_key: `demo-ov-fremd-${randomUUID()}`,
          items: [{ item_id: otherItem.itemId, variant_id: otherItem.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!otherOrder.ok)
      throw new Error(`Übersicht: Fremd-Bestellung nicht angelegt (${otherOrder.error})`);
    await expectStatus('GET /api/orders/:id auf eine fremde Bestellung', 404, () =>
      app.inject({ method: 'GET', url: `/api/orders/${otherOrder.order_id}`, headers: { cookie } }),
    );
    print('   Fremd ist wie unbekannt: 404, ohne jede Auskunft.');
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}

// ---------------------------------------------------------------- 21) Quittieren
// Eine KI-Bestellung entsteht unquittiert; die Annahme quittiert sie per Tipp. Quittieren ist ein
// Merkmal, kein Zustand (ADR 0010): der Status bleibt `received`, es entsteht genau ein Ereignis.
const ACK_NOW = new Date('2026-10-13T10:00:00.000Z');

async function acknowledgedEventCount(tenantId: string, orderId: string): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ n: string }>(
      sql`select count(*)::text as n from order_events
            where order_id = ${orderId} and type = 'order.acknowledged'`,
    );
    return Number(r.rows[0]?.n ?? '0');
  });
}

async function orderAcknowledged(tenantId: string, orderId: string): Promise<boolean> {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute<{ acknowledged: boolean }>(
      sql`select acknowledged from orders where id = ${orderId}`,
    );
    const value = r.rows[0]?.acknowledged;
    if (value === undefined) throw new Error('Quittier-Merkmal der Bestellung nicht gefunden');
    return value;
  });
}

async function demoAcknowledge(migrator: Parameters<typeof seedTenant>[0]): Promise<void> {
  heading(
    21,
    'Quittieren: die Annahme bestätigt eine KI-Bestellung',
    'Eine von der KI angenommene Bestellung steht zunächst unquittiert in der Liste. Ein Tipp quittiert sie; ein zweiter Tipp ist wirkungslos. Eine beendete Bestellung lässt sich nicht mehr quittieren, eine fremde ist wie unbekannt (404).',
  );
  const ackDeps = {
    now: (): Date => ACK_NOW,
    newId: (): string => randomUUID(),
    randomBytes: (size: number): Buffer => randomBytes(size),
  };
  const r = await seedRestaurant(migrator, 'Pizzeria Quittieren Demo (erfunden)');
  const userId = await seedUser(migrator, r.id, {
    role: 'annahme',
    pinHash: null,
    displayName: 'Annahme Quittieren (erfunden)',
  });
  const deviceToken = freshToken();
  const deviceId = await seedDevice(migrator, r.id, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(deviceToken),
  });
  const sessionToken = freshToken();
  await seedSession(migrator, r.id, {
    userId,
    deviceId,
    tokenHash: sha256Hex(sessionToken),
    createdAt: ACK_NOW,
    expiresAt: new Date(ACK_NOW.getTime() + DAY_MS),
  });
  const cookie = `${COOKIE_NAME}=${sessionToken}`;

  // Der KI-Kanal meldet kein `acknowledged` an `createOrder`: die Bestellung bleibt unquittiert.
  const voiceOrder = (key: string): Promise<Awaited<ReturnType<typeof createOrder>>> =>
    withTenant(r.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `demo-ack-${key}-${randomUUID()}`,
          contact_name: 'Anrufer (erfunden)',
          items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
        },
        ackDeps,
      ),
    );
  const order = await voiceOrder('open');
  if (!order.ok) throw new Error(`Quittieren: KI-Bestellung nicht angelegt (${order.error})`);
  const app = buildApp({ deps: ackDeps });
  const acknowledge = (orderId: string): Promise<Injected> =>
    app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/acknowledge`,
      headers: { cookie },
      payload: {},
    });

  try {
    print(`\n   (1) KI-Bestellung #${order.order_number} in der offenen Liste:`);
    const openRes = await expectStatus('GET /api/orders?view=open', 200, () =>
      app.inject({ method: 'GET', url: '/api/orders?view=open', headers: { cookie } }),
    );
    const listed = arrayField(openRes.json(), 'orders').find(
      (o) => stringField(o, 'order_number') === order.order_number,
    );
    check(field(listed, 'acknowledged') === false, 'Sie steht dort als unquittiert');

    print('\n   (2) Die Annahme quittiert — und tippt versehentlich ein zweites Mal:');
    const first = await expectStatus(
      `POST /api/orders/${short(order.order_id)}/acknowledge`,
      200,
      () => acknowledge(order.order_id),
    );
    check(field(first.json(), 'changed') === true, 'Erster Tipp: changed = true');
    const second = await expectStatus('Derselbe Aufruf noch einmal', 200, () =>
      acknowledge(order.order_id),
    );
    check(field(second.json(), 'changed') === false, 'Zweiter Tipp: changed = false, kein Fehler');
    check(
      (await acknowledgedEventCount(r.id, order.order_id)) === 1,
      'Genau ein „order.acknowledged" im Ereignis-Protokoll',
    );
    check(
      (await orderStatus(r.id, order.order_id)) === 'received',
      'Der Status bleibt „received" (Merkmal, kein Zustand)',
    );

    print('\n   (3) Eine Bestellung eines anderen Restaurants — über ihre ID:');
    const other = await seedRestaurant(migrator, 'Pizzeria Quittieren Fremd (erfunden)');
    const otherOrder = await withTenant(other.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `demo-ack-fremd-${randomUUID()}`,
          items: [{ item_id: other.itemId, variant_id: other.variantId, quantity: 1 }],
        },
        ackDeps,
      ),
    );
    if (!otherOrder.ok)
      throw new Error(`Quittieren: Fremd-Bestellung nicht angelegt (${otherOrder.error})`);
    await expectStatus('POST /api/orders/:id/acknowledge auf eine fremde Bestellung', 404, () =>
      acknowledge(otherOrder.order_id),
    );
    check(
      (await acknowledgedEventCount(other.id, otherOrder.order_id)) === 0 &&
        (await orderAcknowledged(other.id, otherOrder.order_id)) === false,
      'Die fremde Bestellung bleibt unquittiert (kein Ereignis, Merkmal weiter false)',
    );

    print('\n   (4) Eine bereits übergebene Bestellung:');
    const ended = await voiceOrder('ended');
    if (!ended.ok) throw new Error(`Quittieren: zweite Bestellung nicht angelegt (${ended.error})`);
    const advanced = await withTenant(r.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: ended.order_id, role: 'annahme', actor: `user:${userId}`, to: 'handed_over' },
        ackDeps,
      ),
    );
    if (!advanced.ok) throw new Error(`Quittieren: Übergabe fehlgeschlagen (${advanced.error})`);
    const late = await expectStatus(
      `POST /api/orders/${short(ended.order_id)}/acknowledge`,
      409,
      () => acknowledge(ended.order_id),
    );
    check(stringField(late.json(), 'error') === 'not_open', 'Abgelehnt als „not_open"');
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}

/** Setzt die Datenbank zurück. Nur über demo.ts aufrufen: Dort steht der Schutz vor der falschen Datenbank. */
export async function runDemo(): Promise<void> {
  const migrator = await connectOrFail(newMigratorClient());
  const app = buildApp({ deps });
  try {
    print('flovu — Vorführung: vom leeren Restaurant bis zur ersten Bestellung');
    print('='.repeat(78));

    await resetDatabase(migrator);
    print('\nDatenbank zurückgesetzt, alle Migrationen frisch angewendet.');

    const operatorKey = process.env[OPERATOR_KEY_ENV];
    if (operatorKey === undefined || operatorKey.length < OPERATOR_KEY_MIN_LENGTH) {
      process.env[OPERATOR_KEY_ENV] = DEMO_OPERATOR_KEY;
      print(
        `Hinweis: ${OPERATOR_KEY_ENV} war nicht (ausreichend lang) gesetzt — die Demo setzt einen ` +
          'erfundenen Schlüssel nur für diesen Lauf.',
      );
    }
    const operatorHeaders = { [OPERATOR_KEY_HEADER]: process.env[OPERATOR_KEY_ENV] ?? '' };

    // Restaurant A mit Karte und ohne Personen — der Inhaber entsteht erst über die Einladung, der
    // Mitarbeiter legt der Inhaber selbst an. Restaurant B ist der Nachbar für die Mandantentrennung.
    const a = await seedRestaurant(migrator, 'Pizzeria Demo A (erfunden)');
    const b = await seedRestaurant(migrator, 'Pizzeria Demo B (erfunden)');
    print(
      `Restaurant A ${short(a.id)} und Restaurant B ${short(b.id)} angelegt, je mit Karte (Tenant bleibt Seed, ADR 0026).`,
    );

    const createInvitation = (
      payload: Record<string, unknown>,
      headers: Record<string, string>,
    ): Promise<Injected> =>
      app.inject({ method: 'POST', url: '/api/invitations', headers, payload });
    const redeem = (token: string, pin: string, label: string): Promise<Injected> =>
      app.inject({
        method: 'POST',
        url: '/api/invitations/redeem',
        payload: { token, pin, device_label: label },
      });
    const login = (deviceToken: string, userId: string, pin: string): Promise<Injected> =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: deviceToken, user_id: userId, pin },
      });
    const post = (
      url: string,
      cookie: string,
      payload: Record<string, unknown>,
    ): Promise<Injected> => app.inject({ method: 'POST', url, headers: { cookie }, payload });
    const people = (deviceToken: string): Promise<Injected> =>
      app.inject({
        method: 'POST',
        url: '/api/auth/people',
        payload: { device_token: deviceToken },
      });
    const sessionInfo = (cookie: string): Promise<Injected> =>
      app.inject({ method: 'GET', url: '/api/session', headers: { cookie } });

    // ------------------------------------------------------------------ 1) Einladung
    heading(
      1,
      'Betreiber stellt die Inhaber-Einladung aus',
      `Nur der Betreiber-Schlüssel darf die ERSTE Einladung eines Restaurants ausstellen. Gültig ${INVITATION_LIFETIME_DAYS} Tage, einmalig.`,
    );
    await expectStatus('POST /api/invitations ohne Schlüssel und ohne Sitzung', 401, () =>
      createInvitation({ tenant_id: a.id, purpose: 'owner_setup' }, {}),
    );
    const invited = await expectStatus('POST /api/invitations mit Betreiber-Schlüssel', 201, () =>
      createInvitation(
        { tenant_id: a.id, purpose: 'owner_setup', display_name: 'Inhaber (erfunden)' },
        operatorHeaders,
      ),
    );
    const invitedBody: unknown = invited.json();
    const ownerId = requireField(invitedBody, 'user_id');
    const invitationId = requireField(invitedBody, 'invitation_id');
    const invitationToken = requireField(invitedBody, 'token');
    check(
      stringField(invitedBody, 'delivery') === 'manual',
      'Zustellung „manual" — im Piloten verschickt der Betreiber den Link selbst, kein Mail-Dienst',
    );
    print(
      `   Inhaber ${short(ownerId)} angelegt (noch ohne Code), Einladung ${short(invitationId)}.` +
        `\n   Link: /einladung#${invitationToken.slice(0, 6)}… (gekürzt).`,
    );

    // ------------------------------------------------------------------ 2) Einlösen
    heading(
      2,
      'Inhaber löst den Link ein',
      'Der Link registriert das Gerät des Inhabers und setzt seinen Code. Er meldet NICHT an.',
    );
    const redeemed = await expectStatus('POST /api/invitations/redeem (Handy, Code)', 200, () =>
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

    // ------------------------------------------------------------------ 3) zweites Einlösen, Ablauf
    heading(
      3,
      'Derselbe Link ein zweites Mal — und eine abgelaufene Einladung',
      'Ein Einladungs-Link ist genau einmal und nur befristet gültig. Abgelehnt wird generisch — ohne zu verraten, ob er je existiert hat.',
    );
    const second = await expectStatus(
      'POST /api/invitations/redeem mit verbrauchtem Link',
      409,
      () => redeem(invitationToken, PIN_OWNER, 'Fremdes Handy (erfunden)'),
    );
    check(second.body.includes('invitation_invalid'), 'Generische Ablehnung „invitation_invalid"');
    const reset = await expectStatus(
      'POST /api/invitations (owner_reset) mit Betreiber-Schlüssel',
      201,
      () =>
        createInvitation(
          { tenant_id: a.id, purpose: 'owner_reset', user_id: ownerId },
          operatorHeaders,
        ),
    );
    const resetToken = requireField(reset.json(), 'token');
    clock = new Date(clock.getTime() + EXPIRY_JUMP_DAYS * DAY_MS);
    print(`   Demo-Uhr springt ${EXPIRY_JUMP_DAYS} Tage vor — die neue Einladung ist abgelaufen.`);
    const expired = await expectStatus(
      'POST /api/invitations/redeem mit abgelaufenem Link',
      409,
      () => redeem(resetToken, PIN_OWNER, 'Inhaber-Handy (erfunden)'),
    );
    check(
      expired.body === second.body,
      'Ablehnung ist ununterscheidbar von der des verbrauchten Links',
    );

    // ------------------------------------------------------------------ 4) Anmeldung Inhaber
    heading(
      4,
      'Inhaber meldet sich am Handy an',
      'Alltag wie beim Personal: Person + Code am registrierten Gerät. Sitzung als HttpOnly-Cookie.',
    );
    const ownerSignedIn = await expectStatus('POST /api/auth/login (Inhaber, Handy)', 200, () =>
      login(phoneToken, ownerId, PIN_OWNER),
    );
    const ownerPhoneCookie = sessionCookieOf(ownerSignedIn);
    check(stringField(ownerSignedIn.json(), 'role') === 'owner', 'Antwort nennt die Rolle „owner"');

    // ------------------------------------------------------------------ 5) Mitarbeiter
    heading(
      5,
      'Inhaber legt Mitarbeiter an',
      'Nur der Inhaber darf Personen anlegen — und zwar immer Annahme-Personen: eine Rolle im Body wird abgelehnt. Die PIN wird nur als Hash gespeichert und erscheint nirgends.',
    );
    await expectStatus('POST /api/users mit role: owner im Body', 400, () =>
      post('/api/users', ownerPhoneCookie, {
        role: 'owner',
        displayName: 'Zweiter Inhaber (erfunden)',
        idempotency_key: `demo-${randomUUID()}`,
      }),
    );
    const staffCreated = await expectStatus('POST /api/users (Annahme mit PIN)', 201, () =>
      post('/api/users', ownerPhoneCookie, {
        displayName: 'Annahme (erfunden)',
        pin: PIN_STAFF,
        idempotency_key: `demo-${randomUUID()}`,
      }),
    );
    const staffId = requireField(staffCreated.json(), 'user_id');
    check(!staffCreated.body.includes(PIN_STAFF), 'PIN steht nicht in der Antwort');
    print(`   Mitarbeiter ${short(staffId)} angelegt (Rolle „annahme", vom Server gesetzt).`);

    // ------------------------------------------------------------------ 6) Tablet
    heading(
      6,
      'Inhaber registriert das Annahme-Tablet',
      'Geräte registriert der Inhaber selbst — der Betreiber-Schlüssel öffnet /devices nicht (ADR 0026 T6).',
    );
    await expectStatus('POST /api/devices mit Betreiber-Schlüssel', 401, () =>
      app.inject({
        method: 'POST',
        url: '/api/devices',
        headers: operatorHeaders,
        payload: { kind: 'annahme_tablet' },
      }),
    );
    const tabletRequest = {
      kind: 'annahme_tablet',
      label: 'Annahme-Tablet (erfunden)',
      idempotency_key: `demo-${randomUUID()}`,
    };
    const tabletRegistered = await expectStatus('POST /api/devices als Inhaber', 201, () =>
      post('/api/devices', ownerPhoneCookie, tabletRequest),
    );
    const tabletBody: unknown = tabletRegistered.json();
    const tabletId = requireField(tabletBody, 'device_id');
    const tabletToken = requireField(tabletBody, 'token');
    const tabletAgain = await expectStatus(
      'POST /api/devices erneut mit demselben Schlüssel',
      409,
      () => post('/api/devices', ownerPhoneCookie, tabletRequest),
    );
    check(
      stringField(tabletAgain.json(), 'error') === 'code_already_issued' &&
        !tabletAgain.body.includes(tabletToken),
      'Wiederholung legt kein zweites Gerät an und gibt den Code nicht noch einmal heraus',
    );
    print(
      `   Tablet ${short(tabletId)}, Token ${tabletToken.slice(0, 6)}… (wird nie wieder angezeigt, nur als Hash gespeichert).`,
    );

    // ------------------------------------------------------------------ 7) ohne Anmeldung
    heading(
      7,
      'Ohne Anmeldung bestellen',
      'Wer kein Sitzungs-Cookie hat, kommt an keine Bestellroute.',
    );
    await expectStatus('POST /api/orders ohne Cookie', 401, () =>
      app.inject({ method: 'POST', url: '/api/orders', payload: pickupBody(a) }),
    );

    // ------------------------------------------------------------------ 8) falscher PIN, Sperre
    heading(
      8,
      'Falsche PIN und Sperre',
      `Eine falsche PIN wird generisch abgelehnt; nach ${LOCK_ATTEMPTS} Fehlversuchen ist die Person 5 Minuten gesperrt.`,
    );
    await expectStatus('Anmeldung mit falschem PIN', 401, () =>
      login(tabletToken, staffId, PIN_WRONG),
    );
    for (let i = 2; i <= LOCK_ATTEMPTS; i += 1) {
      await expectStatus(`Fehlversuch ${i} von ${LOCK_ATTEMPTS}`, 401, () =>
        login(tabletToken, staffId, PIN_WRONG),
      );
    }
    await expectStatus('Anmeldung mit RICHTIGEM PIN während der Sperre', 423, () =>
      login(tabletToken, staffId, PIN_STAFF),
    );
    clock = new Date(clock.getTime() + LOCK_DURATION_MS + 1000);
    print('   Demo-Uhr springt 5 Minuten und 1 Sekunde vor — die Sperre ist abgelaufen.');

    // ------------------------------------------------------------------ 9) Anmelde-Lesewege + Anmeldung
    heading(
      9,
      'Anmelde-Lesewege und Anmeldung am Tablet',
      'Vor der Anmeldung zeigt das Tablet nur die aktiven Personen SEINES Restaurants; ein unbekanntes oder widerrufenes Gerät wird abgewiesen. Nach der Anmeldung (ohne Schicht, ADR 0036) liefert die Sitzung Person, „angemeldet seit", Restaurant, Geschäftstag und Serverzeit.',
    );
    const peopleRes = await expectStatus('POST /api/auth/people (Tablet)', 200, () =>
      people(tabletToken),
    );
    const peopleIds = personIds(peopleRes.json());
    check(
      peopleIds.has(ownerId) && peopleIds.has(staffId) && peopleIds.size === 2,
      `Liste nennt genau die beiden aktiven Personen des Restaurants (Inhaber und Mitarbeiter)`,
    );
    check(!peopleRes.body.includes(tabletToken), 'Geräte-Token steht nicht in der Antwort');
    await expectStatus('POST /api/auth/people mit unbekanntem Gerät', 401, () =>
      people(randomUUID()),
    );
    // Ein Wegwerf-Tablet registrieren und widerrufen, um „widerrufen → 401" zu zeigen.
    const scrapDevice = await expectStatus('POST /api/devices (Wegwerf-Tablet)', 201, () =>
      post('/api/devices', ownerPhoneCookie, {
        kind: 'annahme_tablet',
        idempotency_key: `demo-${randomUUID()}`,
      }),
    );
    const scrapBody: unknown = scrapDevice.json();
    const scrapId = requireField(scrapBody, 'device_id');
    const scrapToken = requireField(scrapBody, 'token');
    await expectStatus('POST /api/devices/:id/revoke (Wegwerf-Tablet)', 200, () =>
      post(`/api/devices/${scrapId}/revoke`, ownerPhoneCookie, {}),
    );
    await expectStatus('POST /api/auth/people mit widerrufenem Gerät', 401, () =>
      people(scrapToken),
    );

    const staffSignedIn = await expectStatus(
      'POST /api/auth/login (Mitarbeiter, Tablet)',
      200,
      () => login(tabletToken, staffId, PIN_STAFF),
    );
    const staffCookie = sessionCookieOf(staffSignedIn);
    const staffSignedInBody: unknown = staffSignedIn.json();
    check(
      stringField(staffSignedInBody, 'role') === 'annahme',
      'Antwort nennt die Rolle „annahme"',
    );
    check(
      stringField(staffSignedInBody, 'shift_id') === undefined,
      'Antwort trägt kein shift_id mehr — die Anmeldung öffnet keine Schicht (ADR 0036)',
    );
    check(
      !JSON.stringify(staffSignedInBody).includes(staffCookie.split('=')[1] ?? '\u0000'),
      'Sitzungs-Token steht NUR im Cookie, nicht im Antwort-Body',
    );
    const sessionRes = await expectStatus('GET /api/session (angemeldet)', 200, () =>
      sessionInfo(staffCookie),
    );
    const sessionBody: unknown = sessionRes.json();
    check(
      nestedString(sessionBody, 'user', 'role') === 'annahme',
      'Sitzung nennt die Rolle „annahme"',
    );
    check(
      nestedString(sessionBody, 'user', 'display_name') !== undefined &&
        nestedString(sessionBody, 'restaurant', 'name') !== undefined,
      'Sitzung nennt Anzeigename und Restaurantname',
    );
    const signedInAt = stringField(sessionBody, 'signed_in_at');
    const businessDay = stringField(sessionBody, 'business_day');
    check(
      signedInAt !== undefined &&
        businessDay !== undefined &&
        stringField(sessionBody, 'server_time') !== undefined,
      '„angemeldet seit", Geschäftstag und Serverzeit sind gesetzt',
    );
    print(`   Angemeldet seit ${signedInAt ?? '—'}, Geschäftstag ${businessDay ?? '—'}.`);
    await expectStatus('POST /api/users als Mitarbeiter', 403, () =>
      post('/api/users', staffCookie, {
        displayName: 'Kollege (erfunden)',
        idempotency_key: `demo-${randomUUID()}`,
      }),
    );

    // ------------------------------------------------------------------ 10) Bestellung anlegen
    heading(
      10,
      'Bestellung anlegen (Abholung)',
      'Der Server stempelt den Akteur aus der Sitzung in jedes Ereignis — der Client kann ihn nicht wählen, auch keine Rolle mitschicken.',
    );
    const created = await expectStatus('POST /api/orders mit Sitzung', 201, () =>
      post('/api/orders', staffCookie, pickupBody(a)),
    );
    const orderId = requireField(created.json(), 'order_id');
    const actors = await eventActors(a.id, orderId);
    check(
      actors.length > 0 && actors.every((e) => e.actor === `user:${staffId}`),
      `Ereignis(se) ${actors.map((e) => e.type).join(', ')} tragen actor = user:${short(staffId)}`,
    );
    const before = await orderCount(a.id);
    await expectStatus('POST /api/orders mit role: owner im Body', 400, () =>
      post('/api/orders', staffCookie, { ...pickupBody(a), role: 'owner' }),
    );
    check((await orderCount(a.id)) === before, `Bestellzahl unverändert (${before})`);

    // ------------------------------------------------------------------ 11) Übergeben ohne Geld, Storno-Versuch
    heading(
      11,
      'Übergeben ohne Geld und Storno-Versuch',
      'flovu kassiert nicht (ADR 0033): Der Mitarbeiter übergibt die Bestellung, das Geld bleibt an der Kasse des Restaurants. Storno aus dem Endzustand darf nur der Inhaber.',
    );
    await expectStatus('POST /api/orders/:id/advance (übergeben)', 200, () =>
      post(`/api/orders/${orderId}/advance`, staffCookie, { to: 'handed_over' }),
    );
    const statusAfterHandover = await orderStatus(a.id, orderId);
    check(statusAfterHandover === 'handed_over', `Bestellung steht auf „${statusAfterHandover}"`);
    await expectStatus('POST /api/orders/:id/cancel als Mitarbeiter aus Endzustand', 403, () =>
      post(`/api/orders/${orderId}/cancel`, staffCookie, { reason: 'reklamation' }),
    );

    // ------------------------------------------------------------------ 12) Fremdes Restaurant
    heading(
      12,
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
    await expectStatus('POST /api/orders/:id/cancel mit Sitzung A auf Bestellung B', 404, () =>
      post(`/api/orders/${orderB.order_id}/cancel`, staffCookie, { reason: 'kunde_abgesagt' }),
    );
    check(
      (await orderStatus(b.id, orderB.order_id)) === 'received',
      'Bestellung bei B ist unverändert „received"',
    );

    // ------------------------------------------------------------------ 13) Inhaber storniert
    heading(
      13,
      'Inhaber meldet sich am Tablet an und storniert',
      'Ein Gerät hat genau eine Sitzung: die des Mitarbeiters endet; der Inhaber darf aus dem Endzustand stornieren.',
    );
    const ownerTabletSignedIn = await expectStatus(
      'POST /api/auth/login (Inhaber, Tablet)',
      200,
      () => login(tabletToken, ownerId, PIN_OWNER),
    );
    const ownerTabletCookie = sessionCookieOf(ownerTabletSignedIn);
    await expectStatus('Altes Mitarbeiter-Cookie nach dem Wechsel', 401, () =>
      post('/api/orders', staffCookie, pickupBody(a)),
    );
    await expectStatus('POST /api/orders/:id/cancel als Inhaber aus Endzustand', 200, () =>
      post(`/api/orders/${orderId}/cancel`, ownerTabletCookie, { reason: 'reklamation' }),
    );
    const statusAfterCancel = await orderStatus(a.id, orderId);
    check(statusAfterCancel === 'cancelled', `Bestellung steht auf „${statusAfterCancel}"`);
    const cancelActor = (await eventActors(a.id, orderId)).at(-1);
    check(
      cancelActor?.actor === `user:${ownerId}`,
      `Storno-Ereignis trägt actor = user:${short(ownerId)}`,
    );

    // ------------------------------------------------------------------ 14) fluvo kassiert nicht
    heading(
      14,
      'flovu kassiert nicht: Kassier-Wege stillgelegt, Tagesabschluss ohne Geld',
      'Seit ADR 0033 bleibt das Geld an der Kasse des Restaurants. Kassieren, Schicht- und Mitarbeiter-Abschluss gibt es über HTTP nicht mehr. Der Tag schließt, sobald keine fällige Bestellung mehr offen ist.',
    );
    const retiredRoutes: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
      [
        'POST /api/orders/:id/collect',
        `/api/orders/${orderId}/collect`,
        { shift_id: randomUUID(), cash_cents: PRICE_CENTS, voucher_cents: 0 },
      ],
      ['POST /api/shifts', '/api/shifts', {}],
      ['POST /api/shifts/:id/settle', `/api/shifts/${randomUUID()}/settle`, {}],
      ['POST /api/settlements/:id/confirm', `/api/settlements/${randomUUID()}/confirm`, {}],
    ];
    for (const [label, url, payload] of retiredRoutes) {
      await expectStatus(`${label} (stillgelegt)`, 404, () => post(url, ownerPhoneCookie, payload));
    }
    const dueOrder = await expectStatus('POST /api/orders (Inhaber, Abholung)', 201, () =>
      post('/api/orders', ownerPhoneCookie, pickupBody(a)),
    );
    const dueOrderId = requireField(dueOrder.json(), 'order_id');
    const businessDate = await orderBusinessDate(a.id, dueOrderId);
    const blocked = await expectStatus(
      'POST /api/business-days/close, eine Bestellung ist noch offen',
      409,
      () => post('/api/business-days/close', ownerPhoneCookie, { business_date: businessDate }),
    );
    check(blocked.body.includes(dueOrderId), 'Ablehnung nennt die offene Bestellung (nur ihre ID)');
    await expectStatus('POST /api/orders/:id/advance (übergeben, ohne Geld)', 200, () =>
      post(`/api/orders/${dueOrderId}/advance`, ownerPhoneCookie, { to: 'handed_over' }),
    );
    await expectStatus('POST /api/business-days/close, nichts Fälliges mehr offen', 200, () =>
      post('/api/business-days/close', ownerPhoneCookie, { business_date: businessDate }),
    );
    print(
      '   Der Tag ist abgeschlossen — ganz ohne Schicht- oder Kassenabschluss (ADR 0033/0036).',
    );
    const afterClose = await expectStatus('POST /api/orders in den abgeschlossenen Tag', 409, () =>
      post('/api/orders', ownerPhoneCookie, pickupBody(a)),
    );
    check(
      afterClose.body.includes('day_closed'),
      'Grund „day_closed": der abgeschlossene Tag nimmt keine Bestellung mehr an',
    );

    // Aus Versehen abgeschlossen (ADR 0082): Der Inhaber oeffnet genau diesen Abschluss wieder, mit Grund.
    print('\n   Aus Versehen abgeschlossen? Der Inhaber öffnet den Tag wieder.');
    const readClosing = async () =>
      BusinessDayClosingResponseSchema.parse(
        (
          await expectStatus('GET /api/business-days/closing', 200, () =>
            app.inject({
              method: 'GET',
              url: '/api/business-days/closing',
              headers: { cookie: ownerPhoneCookie },
            }),
          )
        ).json(),
      );
    const closingId = (await readClosing()).closed?.closing_id;
    if (closingId === undefined) throw new Error('Tag gilt nicht als abgeschlossen');
    const reopenBody = { closing_id: closingId, reason: 'closed_by_mistake' };
    await expectStatus('POST /api/business-days/reopen (Inhaber, mit Grund)', 200, () =>
      post('/api/business-days/reopen', ownerPhoneCookie, reopenBody),
    );
    const lateOrder = await expectStatus('Dieselbe Bestellung geht jetzt durch', 201, () =>
      post('/api/orders', ownerPhoneCookie, pickupBody(a)),
    );
    const lateOrderId = requireField(lateOrder.json(), 'order_id');
    await expectStatus('POST /api/orders/:id/advance (übergeben)', 200, () =>
      post(`/api/orders/${lateOrderId}/advance`, ownerPhoneCookie, { to: 'handed_over' }),
    );
    await expectStatus('POST /api/business-days/close, zweiter Abschluss am Abend', 200, () =>
      post('/api/business-days/close', ownerPhoneCookie, { business_date: businessDate }),
    );
    await expectStatus('Das erste Öffnen noch einmal geschickt', 200, () =>
      post('/api/business-days/reopen', ownerPhoneCookie, reopenBody),
    );
    check(
      (await readClosing()).closed !== null,
      'Die späte Wiederholung ändert nichts: Der neue Abschluss gilt weiter',
    );
    const dayLog = OwnerLogResponseSchema.parse(
      (
        await expectStatus('GET /api/owner-log?area=business_day', 200, () =>
          app.inject({
            method: 'GET',
            url: '/api/owner-log?area=business_day',
            headers: { cookie: ownerPhoneCookie },
          }),
        )
      ).json(),
    );
    const daySteps = dayLog.entries.map((entry) => entry.change.type).reverse();
    check(
      daySteps.join(', ') === 'business_day.closed, business_day.reopened, business_day.closed',
      'Im Protokoll stehen alle drei Schritte: abgeschlossen, wieder geöffnet, abgeschlossen',
    );

    // ------------------------------------------------------------------ 15) Tablet widerrufen
    heading(
      15,
      'Inhaber widerruft das Tablet',
      'Ein widerrufenes Gerät ist sofort wertlos: die laufende Sitzung dort endet, neue Anmeldung scheitert.',
    );
    await expectStatus('POST /api/devices/:id/revoke als Inhaber (vom Handy)', 200, () =>
      post(`/api/devices/${tabletId}/revoke`, ownerPhoneCookie, {}),
    );
    await expectStatus('Alte Sitzung am Tablet', 401, () =>
      post('/api/orders', ownerTabletCookie, pickupBody(a)),
    );
    await expectStatus('POST /api/auth/login am widerrufenen Tablet', 401, () =>
      login(tabletToken, staffId, PIN_STAFF),
    );

    // ------------------------------------------------------------------ 16) Inhaber unantastbar
    heading(
      16,
      'Der Inhaber kann sich nicht aussperren — und es gibt keinen zweiten',
      'Genau ein Inhaber je Restaurant: nie deaktivierbar, Code nur per Betreiber-Einladung. Eine zweite Erst-Einladung wird abgelehnt.',
    );
    const lastOwner = await expectStatus('POST /api/users/:id/deactivate (sich selbst)', 409, () =>
      post(`/api/users/${ownerId}/deactivate`, ownerPhoneCookie, {}),
    );
    check(lastOwner.body.includes('last_owner'), 'Grund „last_owner"');
    await expectStatus(
      'POST /api/users/:id/pin (eigener Inhaber-Code über die Verwaltung)',
      403,
      () => post(`/api/users/${ownerId}/pin`, ownerPhoneCookie, { pin: '9999' }),
    );
    const secondSetup = await expectStatus(
      'POST /api/invitations (owner_setup ohne user_id, Inhaber existiert)',
      409,
      () =>
        createInvitation(
          { tenant_id: a.id, purpose: 'owner_setup', display_name: 'Zweiter (erfunden)' },
          operatorHeaders,
        ),
    );
    check(secondSetup.body.includes('owner_exists'), 'Grund „owner_exists"');
    check(!secondSetup.body.includes('token'), 'Kein Token in der Ablehnung');

    // ------------------------------------------------------------------ 17) Abmelden
    heading(
      17,
      'Abmelden',
      'Nach dem Abmelden ist das Cookie wertlos — auch wenn es jemand kopiert hat.',
    );
    await expectStatus('POST /api/auth/logout', 204, () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: ownerPhoneCookie },
      }),
    );
    await expectStatus('POST /api/orders mit altem Inhaber-Cookie', 401, () =>
      post('/api/orders', ownerPhoneCookie, pickupBody(a)),
    );
    await expectStatus('GET /api/session nach dem Abmelden', 401, () =>
      sessionInfo(ownerPhoneCookie),
    );

    await demoStreetSuggestions(migrator);
    await demoItemNumbersAndNotes(migrator);
    await demoOrderOverview(migrator);
    await demoAcknowledge(migrator);
    await demoDayList(migrator, { print, heading, check, expectStatus });
    await demoHistory(migrator, { print, heading, check, expectStatus });
    await demoOrdering(migrator, { print, heading, check, expectStatus });
    await demoMenu(migrator, { print, heading, check, expectStatus });
    await demoDelivery(migrator, { print, heading, check, expectStatus });
    await demoManualTotal(migrator, { print, heading, check, expectStatus });
    await demoDispatch(migrator, { print, heading, check, expectStatus });
    await demoPrintJobs(migrator, { print, heading, check, expectStatus });
    await demoAmendFrozen(migrator, { print, heading, check, expectStatus });
    await demoErrorReport(migrator, { print, heading, check, expectStatus });
    await demoOffers(migrator, { print, heading, check, expectStatus });
    await demoVoiceChecks(migrator, { print, heading, check, expectStatus });
    await demoVoiceRetell(migrator, { print, heading, check, expectStatus });
    await demoVoiceAgent(migrator, { print, heading, check, expectStatus });
    await demoVoiceAgentSync(migrator, { print, heading, check, expectStatus });
    await demoOnboarding(migrator, { print, heading, check, expectStatus });
    await demoOperatorSignIn(migrator, { print, heading, check, expectStatus });
    await demoOperatorDirectory(migrator, { print, heading, check, expectStatus });
    await demoOperatorPriceList({ print, heading, check, expectStatus });
    await demoOperatorBillingDetails(migrator, { print, heading, check, expectStatus });
    await demoOperatorContract(migrator, { print, heading, check, expectStatus });
    await demoOperatorAccess(migrator, { print, heading, check, expectStatus });
    await demoVoiceOrder(migrator, { print, heading, check, expectStatus });
    await demoVoiceAfterCall(migrator, { print, heading, check, expectStatus });
    await demoVoiceIntake(migrator, { print, heading, check, expectStatus });
    await demoSite(migrator, { print, heading, check, expectStatus });

    print(`\n${'='.repeat(78)}\nAlle Schritte wie erwartet.`);
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
    await migrator.end().catch((error: unknown) => {
      print(
        `   Hinweis: Datenbankverbindung ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
