import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTenant } from '@fluvo/db/maintenance';
import { runAsTenant } from '@fluvo/db/testing';
import {
  OperatorSessionInfoSchema,
  STAFF_ACCESS_NAME_HEADER,
  staffAccessNameOf,
} from '@fluvo/schemas';
import {
  convertWorkbook,
  filledWorkbook,
  SAMPLE_RESTAURANT,
  writeFolder,
} from '@fluvo/tool-onboard-sheet';
import { onboardPorts } from '../ops/onboard-ports.js';
import { runCreateTenant, type CreateTenantPorts } from '../ops/run-create-tenant.js';
import { runOnboard } from '../ops/run-onboard.js';
import { buildApp } from '../src/app.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import { clockAt, seedStaffCookie, type DemoUi, type Migrator } from './demo-fixtures.js';
import { enterAsDemoOperator } from './demo-operator-staff-access.js';

// Die zweite Nummer zum Durchstellen (Nachtrag ADR 0013) in Alltagssprache: anlegen, ablehnen, aendern, wer darf was,
// das Nachtragen per `pnpm onboard --tenant --apply` bei einem Restaurant mit Karte, und dass Restaurant B unberuehrt
// bleibt. Die Nummer kann ein privates Handy sein: Die Vorfuehrung nennt nie eine, und am Ende prueft sie, dass weder
// ihre Ausgabe noch das Server-Log eine Rufnummer enthaelt. Alle Nummern erfunden (+49 30 23125 …, +49 171 39200 …).

const NOW = new Date('2026-12-08T11:00:00.000Z');
const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_HOST = 'app.flovu.test';
const OPERATOR_ORIGIN = `https://${OPERATOR_HOST}`;
const TOTP_KEY = randomBytes(32);

const MOBILE_A = '+49 171 39200 80';
const MOBILE_A_NEW = '+49 171 39200 81';
const MAIN_A = '+49 30 23125 802';
const NUMBER_B = '+49 30 23125 803';
const CSV_OTHER = '+49 30 23125 804';
// Ziffernfolgen, an denen jede der Nummern zu erkennen waere, gleich in welcher Schreibweise.
const DIGITS = /23125|39200|\+49\d/;

type App = ReturnType<typeof buildApp>;

interface Section {
  readonly migrator: Migrator;
  readonly ui: DemoUi;
  readonly app: App;
  readonly printed: string[];
}

// Was die Vorfuehrung zeigt, sammelt sie mit, damit Schritt 9 auch ihre eigene Ausgabe pruefen kann.
function recording(ui: DemoUi, printed: string[]): DemoUi {
  return {
    ...ui,
    print: (text) => {
      printed.push(text);
      ui.print(text);
    },
    check: (ok, label) => {
      printed.push(label);
      ui.check(ok, label);
    },
  };
}

async function transferPhoneOf(migrator: Migrator, tenantId: string): Promise<string | null> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ transfer_phone: string | null }>(
      `select transfer_phone from tenants where id = $1`,
      [tenantId],
    );
    return res.rows[0]?.transfer_phone ?? null;
  });
}

async function eventsOf(migrator: Migrator, tenantId: string): Promise<unknown[]> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ payload: unknown }>(
      `select payload from order_events
        where tenant_id = $1 and type = 'tenant.transfer_phone_changed' order by occurred_at, id`,
      [tenantId],
    );
    return res.rows.map((row) => row.payload);
  });
}

async function newRestaurant(
  migrator: Migrator,
  name: string,
  transferPhone: string,
): Promise<string> {
  const created = await createTenant(
    migrator,
    randomUUID(),
    {
      name,
      timezone: 'Europe/Berlin',
      business_day_cutoff: '04:00',
      transfer_phone: transferPhone,
    },
    clockAt(NOW),
  );
  if (!created.ok) throw new Error(`Durchstellnummer: Anlegen abgelehnt (${created.error})`);
  return created.tenantId;
}

function put(
  app: App,
  cookie: string,
  transferPhone: string,
  accessHeaders: Record<string, string> = {},
) {
  return () =>
    app.inject({
      method: 'PUT',
      url: '/api/owner/transfer-phone',
      headers: { cookie, ...accessHeaders },
      payload: { transfer_phone: transferPhone },
    });
}

// Was ein Fenster der Restaurant-App im Betreiber-Zugriff mitschickt: den Rechnernamen und den Zugriff, den es anzeigt.
async function accessHeadersOf(app: App, cookie: string): Promise<Record<string, string>> {
  const session = await app.inject({
    method: 'GET',
    url: '/api/session',
    headers: { host: RESTAURANT_HOST, cookie },
  });
  const access = OperatorSessionInfoSchema.parse(session.json());
  return { host: RESTAURANT_HOST, [STAFF_ACCESS_NAME_HEADER]: staffAccessNameOf(access) };
}

// Schritt 2: `pnpm tenant:create` ohne Nummer auf stdin. Jede Datenbank-Stelle wuerde laut scheitern.
async function createWithoutNumber(): Promise<{ code: number; touched: boolean }> {
  let touched = false;
  const refuse = (): never => {
    touched = true;
    throw new Error('Datenbank berührt');
  };
  const ports: CreateTenantPorts = {
    assertRuntimeEnv: refuse,
    pingRuntime: async () => refuse(),
    openConnection: async () => refuse(),
    createTenant: async () => refuse(),
    createInvitation: async () => refuse(),
    isDatabaseRejection: () => false,
    readTransferPhone: async () => undefined,
  };
  const code = await runCreateTenant(
    ['--name', 'Imbiss ohne Nummer (erfunden)', '--timezone', 'Europe/Berlin', '--cutoff', '04:00'],
    { PGHOST: 'localhost' },
    ports,
    clockAt(NOW),
    { out: () => undefined, err: () => undefined },
  );
  return { code, touched };
}

async function rejections(s: Section, ownerA: string): Promise<void> {
  const { ui, app } = s;
  ui.print('\n   (3) Diese Nummern lehnt der Server ab, ohne sie zu nennen');
  for (const [label, phone, error] of [
    ['Mehrwertnummer 0900 …', '0900 23125 805', 'transfer_phone_not_allowed'],
    ['Nummer in Österreich +43 …', '+43 1 23125 805', 'transfer_phone_not_allowed'],
    ['Funkruf 0164 …', '0164 23125 805', 'transfer_phone_not_allowed'],
    ['dieselbe wie die Hauptnummer', '030 23125 802', 'same_as_main_phone'],
  ] as const) {
    const res = await put(app, ownerA, phone)();
    ui.check(
      res.statusCode === 409 &&
        res.json<{ error: string }>().error === error &&
        !DIGITS.test(res.body),
      `${label}: abgelehnt (erwartet HTTP 409, ${error}), Antwort ohne Nummer`,
    );
  }
}

async function roles(s: Section, tenantA: string, ownerA: string): Promise<void> {
  const { migrator, ui, app } = s;
  ui.print('\n   (4) Der Inhaber ersetzt die Nummer');
  const changed = await put(app, ownerA, MOBILE_A_NEW)();
  ui.check(
    changed.statusCode === 200 && (await transferPhoneOf(migrator, tenantA)) === '+491713920081',
    'Neue Nummer gespeichert (erwartet HTTP 200)',
  );
  const events = await eventsOf(migrator, tenantA);
  ui.check(
    events.length === 1 && !DIGITS.test(JSON.stringify(events)),
    `Protokoll: ein Ereignis „Durchstellnummer geändert" mit ${JSON.stringify(events[0] ?? {})}, keine Nummer darin`,
  );

  ui.print('\n   (5) Die Annahme darf sie nicht ändern');
  const annahme = await seedStaffCookie(migrator, tenantA, NOW, 'annahme');
  const refused = await put(app, annahme, MOBILE_A)();
  ui.check(
    refused.statusCode === 403 && (await transferPhoneOf(migrator, tenantA)) === '+491713920081',
    'Abgelehnt (erwartet HTTP 403), die Nummer bleibt',
  );
}

async function operatorAccess(s: Section, tenantA: string, store: StaffAccess): Promise<void> {
  const { migrator, ui, app } = s;
  ui.print('\n   (6) Der Betreiber im Zugriff auf Restaurant A liest sie, ändert sie aber nicht');
  const cookie = await enterAsDemoOperator(
    {
      app,
      store,
      totpKey: TOTP_KEY,
      restaurantHost: RESTAURANT_HOST,
      operatorOrigin: OPERATOR_ORIGIN,
      now: NOW,
    },
    tenantA,
  );
  const headers = await accessHeadersOf(app, cookie);
  const read = await app.inject({
    method: 'GET',
    url: '/api/owner/transfer-phone',
    headers: { ...headers, cookie },
  });
  ui.check(
    read.statusCode === 200 &&
      read.json<{ transfer_phone: string | null }>().transfer_phone ===
        (await transferPhoneOf(migrator, tenantA)),
    'Lesen: erlaubt (erwartet HTTP 200, dieselbe Nummer wie gespeichert; hier nicht gezeigt)',
  );
  const write = await put(app, cookie, MOBILE_A, headers)();
  ui.check(
    write.statusCode === 403 && (await transferPhoneOf(migrator, tenantA)) === '+491713920081',
    'Ändern: abgelehnt (erwartet HTTP 403), die Nummer bleibt',
  );
}

type StaffAccess = ReturnType<typeof createStaffAccessStore>;

// Schritt 7 am eben eingerichteten Probe-Imbiss: Karte drin, die Nummer fehlt wie bei einem Restaurant aus der Zeit
// vor der Pflicht.
async function onboardLater(s: Section, tenantId: string, dir: string): Promise<void> {
  const { migrator, ui } = s;
  ui.print(
    '\n   (7) pnpm onboard --tenant … --apply bei einem Restaurant mit Karte und ohne Nummer',
  );
  await runAsTenant(migrator, tenantId, () =>
    migrator.query(`update tenants set transfer_phone = null where id = $1`, [tenantId]),
  );
  const menuBefore = await menuRows(migrator, tenantId);
  const lines: string[] = [];
  const io = { out: (l: string) => lines.push(l), err: (l: string) => lines.push(l) };
  const deps = clockAt(NOW);
  await runOnboard(
    ['--dir', dir, '--tenant', tenantId, '--apply'],
    process.env,
    onboardPorts(),
    deps,
    io,
  );
  ui.check(
    (await transferPhoneOf(migrator, tenantId)) === '+493023125119' &&
      (await menuRows(migrator, tenantId)) === menuBefore,
    `Nummer aus restaurant.csv gesetzt, Karte unverändert (${String(menuBefore)} Gerichte)`,
  );
  for (const line of lines.filter((l) => l.includes('Durchstellnummer')))
    ui.print(`       ${line.slice(0, 120)}…`);

  const other = await mkdtemp(join(tmpdir(), 'flovu-transfer-demo-'));
  try {
    const sheet = {
      ...SAMPLE_RESTAURANT,
      Stammdaten: SAMPLE_RESTAURANT.Stammdaten.map((row) =>
        row.map((cell) => (cell === '+49 30 23125 119' ? CSV_OTHER : cell)),
      ),
    };
    const converted = convertWorkbook(filledWorkbook(sheet));
    if (!converted.ok) throw new Error('Durchstellnummer: Vorlage mit anderer Nummer ungültig');
    await writeFolder(other, converted.files, converted.omitted);
    lines.length = 0;
    await runOnboard(
      ['--dir', other, '--tenant', tenantId, '--apply'],
      process.env,
      onboardPorts(),
      deps,
      io,
    );
    ui.check(
      lines.some((l) =>
        l.includes('Durchstellnummer abweichend, nicht übernommen (ändert der Inhaber)'),
      ) && (await transferPhoneOf(migrator, tenantId)) === '+493023125119',
      'Zweiter Lauf mit anderer Nummer: „Durchstellnummer abweichend, nicht übernommen (ändert der Inhaber)", die gespeicherte bleibt',
    );
    s.printed.push(...lines);
  } finally {
    await rm(other, { recursive: true, force: true });
  }
}

async function menuRows(migrator: Migrator, tenantId: string): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from menu_items where tenant_id = $1`,
      [tenantId],
    );
    return res.rows[0]?.n ?? 0;
  });
}

/**
 * Abschnitt „Zweite Nummer zum Durchstellen". `onboarded` ist der eben eingerichtete Probe-Imbiss mit seinem
 * Kunden-Ordner (Schritt 7).
 */
export async function demoTransferPhone(
  migrator: Migrator,
  baseUi: DemoUi,
  onboarded: { readonly tenantId: string; readonly dir: string },
): Promise<void> {
  const printed: string[] = [];
  const ui = recording(baseUi, printed);
  ui.heading(
    61,
    'Zweite Nummer zum Durchstellen',
    'Jedes Restaurant hat eine zweite Nummer, an die die KI durchstellt, wenn das Tablet nicht erreichbar ist. Sie kann ein privates Handy sein; deshalb nennt diese Vorführung keine.',
  );
  const logLines: string[] = [];
  const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
  const app = buildApp({
    deps: clockAt(NOW),
    log: { level: 'info', stream: { write: (line: string) => void logLines.push(line) } },
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: TOTP_KEY,
      customerAccess: { restaurantOrigin: `https://${RESTAURANT_HOST}`, store },
    },
  });
  const s: Section = { migrator, ui, app, printed };
  try {
    const tenantB = await newRestaurant(migrator, 'Restaurant B Durchstellen (erfunden)', NUMBER_B);
    const beforeB = {
      phone: await transferPhoneOf(migrator, tenantB),
      events: await eventsOf(migrator, tenantB),
    };

    ui.print('\n   (1) Restaurant A anlegen, mit Durchstellnummer (ein Handy)');
    const tenantA = await newRestaurant(migrator, 'Restaurant A Durchstellen (erfunden)', MOBILE_A);
    ui.check(
      (await transferPhoneOf(migrator, tenantA)) === '+491713920080',
      'Gespeichert (erwartet: die eingegebene Nummer, einheitlich als +49…)',
    );
    await runAsTenant(migrator, tenantA, () =>
      migrator.query(`update tenants set phone = $1 where id = $2`, [MAIN_A, tenantA]),
    );

    ui.print('\n   (2) pnpm tenant:create ohne Nummer');
    const without = await createWithoutNumber();
    ui.check(
      without.code === 2 && !without.touched,
      'Abgelehnt (erwartet Exit-Code 2), die Datenbank nicht berührt',
    );

    const ownerA = await seedStaffCookie(migrator, tenantA, NOW, 'owner');
    await rejections(s, ownerA);
    await roles(s, tenantA, ownerA);
    await operatorAccess(s, tenantA, store);
    await onboardLater(s, onboarded.tenantId, onboarded.dir);

    ui.print('\n   (8) Restaurant B');
    ui.check(
      JSON.stringify({
        phone: await transferPhoneOf(migrator, tenantB),
        events: await eventsOf(migrator, tenantB),
      }) === JSON.stringify(beforeB),
      'Unberührt (erwartet: dieselbe Nummer, kein Ereignis)',
    );

    ui.print('\n   (9) Keine Rufnummer in Ausgabe und Log');
    ui.check(
      logLines.length > 0 && !logLines.some((line) => DIGITS.test(line)),
      `Server-Log: ${String(logLines.length)} Zeilen, keine mit einer Rufnummer`,
    );
    ui.check(
      !printed.some((line) => DIGITS.test(line)),
      'Ausgabe dieser Vorführung und der Befehle: keine Rufnummer',
    );
  } finally {
    await app.close();
  }
}
