import { randomBytes, randomUUID } from 'node:crypto';
import { fastify, type FastifyInstance, type RouteOptions } from 'fastify';
import { OPERATOR_PERMISSIONS, type OperatorPermission } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { authPlugin, STAFF_ACCESS_COOKIE_NAME } from '../../src/plugins/auth.js';
import { settlementRoutes } from '../../src/routes/settlements.js';
import { shiftRoutes } from '../../src/routes/shifts.js';
import { createStaffAccessStore } from '../../src/staff-access/session-store.js';
import { manualTicker } from '../helpers/manual-ticker.js';
import { accessNameHeader } from '../helpers/staff-access-name.js';
import { redeemTicket } from '../helpers/staff-access-redeem.js';

// Welche ändernden Routen die Zugriffs-Sitzung des Betreibers freischalten (ADR 0075 Punkt 3, Nachtrag 2026-12-14
// Punkt 2). Der Standard bleibt im Sitzungs-Hook: abgewiesen. Freigeschaltet wird je Route über
// `operatorMay(<Befugnis>)`, und zwar genau die Liste unten — alles, was der Inhaber im Betrieb pflegt und bestellt. Die
// Befugnis an der Route ist dieselbe, die die Sitzungsabfrage der App nennt (Nachtrag 2026-12-19): Öffnet die App eine
// Handlung damit, nimmt der Server sie auch an. Gesperrt bleiben Personen, PINs und Geräte, Löschläufe und Fristen, Kassen- und
// Abrechnungshandlungen, dazu die Kundensuche, der Rückruf-Zettel, der Fehler-Meldeweg der Tablets und die Feiertage
// der Angebote (der Kern verlangt dort eine Person als Urheber). Ebenso gesperrt ist jede Route, über die für den
// Betreiber nichts entschieden ist (Standard „abgewiesen“).
//
// Jede ändernde Route der App steht in genau einer der Listen. Eine neue Route, die nirgends eingeordnet ist, macht
// diesen Test rot: Wer sie baut, entscheidet ausdrücklich, ob der Betreiber sie benutzen darf.
//
// Die Wege unter `/api/staff-access` gehören zur Zugriffs-Sitzung selbst und stehen in einer eigenen Liste. Sie laufen
// ohne Sitzungs-Hook und tragen deshalb keine Freischaltung; eine dort auftauchende Freischaltung bliebe hier sichtbar.
// Die Wege unter `/api/operator` sind der Betreiber-Bereich mit eigener Sitzungsprüfung; sie tragen nie eine
// Freischaltung.
//
// Ohne Datenbank: Gezählt wird beim Registrieren; ob eine Route hinter der Sitzung liegt, zeigt eine Anfrage ohne
// Cookie, die der Sitzungs-Hook vor jeder Datenbank-Abfrage mit 401 beantwortet.

const OPERATOR_HOST = 'betrieb.flovu.test';
const RESTAURANT_ORIGIN = 'https://app.flovu.test';
const TOTP_KEY = Buffer.alloc(32, 0x5a);

type Key = `${'POST' | 'PUT' | 'PATCH' | 'DELETE'} ${string}`;

// Freigeschaltet, je Befugnis.
const OPENED: Readonly<Record<OperatorPermission, readonly Key[]>> = {
  // Dazu gehören die Suchen, die nur die Annahme benutzt (Karte, Straßen), und „unvollständig gesehen“.
  orders: [
    'POST /api/orders',
    'POST /api/orders/search',
    'POST /api/orders/preview',
    'POST /api/orders/:id/advance',
    'POST /api/orders/:id/acknowledge',
    'POST /api/orders/:id/delivery-address',
    'POST /api/orders/:id/note',
    'POST /api/orders/:id/time',
    'POST /api/orders/:id/cancel',
    'POST /api/orders/:id/amend',
    'POST /api/incomplete-orders/review',
    'POST /api/streets/search',
    'POST /api/menu/search',
  ],
  menu: [
    'POST /api/menu/items',
    'POST /api/menu/items/:id/prices',
    'POST /api/menu/items/:id/details',
    'POST /api/menu/items/:id/legal',
    'POST /api/menu/items/:id/availability',
    'POST /api/menu/items/:id/archive',
    'POST /api/menu/items/:id/restore',
    'POST /api/menu/items/:id/single-price',
    'POST /api/menu/items/:id/single-price/size',
    'POST /api/menu/items/:id/ingredients',
    'POST /api/menu/ingredients/:id',
    'POST /api/menu/ingredients/:id/archive',
    'POST /api/menu/items/:id/options',
    'POST /api/menu/options/:id/prices',
    'POST /api/menu/options/:id/archive',
    'POST /api/menu/options/:id/restore',
    'POST /api/menu/categories',
    'POST /api/menu/categories/:id/name',
    'POST /api/menu/categories/:id/position',
    'POST /api/menu/categories/:id/archive',
    'POST /api/menu/categories/:id/sizes',
    'POST /api/menu/sizes/:id/name',
    'POST /api/menu/sizes/:id/position',
    'POST /api/menu/sizes/:id/archive',
    'POST /api/menu/items/:id/size-price',
    'POST /api/menu/items/:id/size-price/remove',
    'POST /api/menu/items/:id/choice-groups',
    'POST /api/menu/items/:id/choice-groups/copy',
    'POST /api/menu/choice-groups/:id/name',
    'POST /api/menu/choice-groups/:id/archive',
    'POST /api/menu/choice-groups/:id/choices',
    'POST /api/menu/choices/:id',
    'POST /api/menu/choices/:id/archive',
  ],
  // Mit der Abholzeit, die im selben Bereich gepflegt wird.
  delivery_zones: [
    'POST /api/delivery-zones',
    'POST /api/delivery-zones/:id',
    'POST /api/delivery-zones/:id/archive',
    'POST /api/pickup-time',
  ],
  offers: [
    'POST /api/offers',
    'POST /api/offers/:id',
    'POST /api/offers/:id/active',
    'POST /api/offers/:id/archive',
    'POST /api/offers/combos/toppings',
    'POST /api/offers/combos',
    'POST /api/offers/combos/:id',
  ],
  opening_hours: [
    'POST /api/opening-hours/:weekday',
    'POST /api/closures',
    'POST /api/closures/:id/remove',
  ],
  receipt: [
    'POST /api/orders/:id/reprint',
    'POST /api/orders/:id/reprint-decision',
    'POST /api/orders/:id/changed-bon',
  ],
  tenant_profile: ['POST /api/tenant-profile'],
};
const ALLOW_WRITE: readonly Key[] = Object.values(OPENED).flat();

// Hinter der Sitzung, aber für den Betreiber gesperrt (ADR 0075 Punkt 3).
const BLOCKED: readonly Key[] = [
  // routes/owner-retention.ts: Fristen
  'PUT /api/owner/retention',
  // routes/privacy.ts: Auskunft und Löschung
  'POST /api/privacy/search',
  'POST /api/privacy/erase',
  // routes/customers.ts: Kundensuche
  'POST /api/customers/search',
  // routes/callback-tickets.ts: Rückruf-Zettel erledigen
  'POST /api/callback-tickets/:id/resolve',
  // routes/business-days.ts: Tagesabschluss und Wieder-Oeffnen (ADR 0082 Punkt 4)
  'POST /api/business-days/close',
  'POST /api/business-days/reopen',
  // routes/staff-admin.ts: Personen, PINs, Geräte
  'POST /api/users',
  'POST /api/users/:id/pin',
  'POST /api/users/:id/deactivate',
  'POST /api/devices/:id/revoke',
  'POST /api/devices',
  // routes/sign-of-life.ts: Lebenszeichen des Annahme-Tablets; der Betreiber hält die Annahme nicht besetzt
  'POST /api/devices/sign-of-life',
  // routes/client-errors.ts: Fehler-Meldeweg der Tablets
  'POST /api/client-errors',
  // routes/owner-offer-holidays.ts: Feiertage der Angebote
  'POST /api/offer-holidays',
  'POST /api/offer-holidays/:id/archive',
  // routes/ai-intake.ts: Annahme der Telefon-KI ein- und ausschalten, nicht entschieden
  'PUT /api/ai-intake',
  // routes/owner-transfer-phone.ts: Weiterleitungs-Nummer, nicht entschieden
  'PUT /api/owner/transfer-phone',
  // routes/owner-large-order.ts: Grenzen für große Bestellungen am Telefon, nicht entschieden
  'PUT /api/owner/large-order',
  // routes/owner-website-limits.ts: Grenzen für Website-Bestellungen, nicht entschieden
  'PUT /api/owner/website-limits',
];

// Gesperrt und stillgelegt (ADR 0033): in `buildApp` nicht registriert. Kommen sie zurück, bleiben sie gesperrt.
const BLOCKED_DORMANT: readonly Key[] = [
  // routes/settlements.ts
  'POST /api/settlements/:id/confirm',
  // routes/shifts.ts
  'POST /api/shifts',
  'POST /api/shifts/:id/settle',
];

// Nicht hinter der Sitzung: Anmeldung, Drucker, Einladungen, Website, Telefon-KI.
const WITHOUT_SESSION: readonly Key[] = [
  'POST /api/auth/login',
  'POST /api/auth/people',
  'POST /api/auth/logout',
  'POST /api/cloudprnt',
  'DELETE /api/cloudprnt',
  'POST /api/invitations',
  'POST /api/invitations/redeem',
  'POST /api/public/site/preview',
  'POST /api/voice/retell/events',
  'POST /api/voice/retell/functions',
];

// Wege der Zugriffs-Sitzung selbst: Einlösen und „Zugriff beenden“. Beide laufen ohne Sitzungs-Hook, deshalb braucht
// keiner eine Freischaltung: Das Beenden erreicht die Betreiber-Sitzung auch nach deren Ablauf, damit Cookie und
// Merker weggeräumt werden (ADR 0075 Nachtrag 2026-12-17 Punkt 4). Dass eine Betreiber-Sitzung den Weg erreicht und
// den Zugriff beendet, zeigt `end-route.test.ts`. Eine Freischaltung hier stünde ausdrücklich in
// `STAFF_ACCESS_ALLOW_WRITE`.
const STAFF_ACCESS_PREFIX = '/api/staff-access';
const STAFF_ACCESS_ROUTES: readonly Key[] = [
  'POST /api/staff-access/redeem',
  'POST /api/staff-access/end',
];
const STAFF_ACCESS_ALLOW_WRITE: readonly Key[] = [];

const OPERATOR_AREA_PREFIX = '/api/operator';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

interface SeenRoute {
  readonly key: Key;
  readonly permission: OperatorPermission | undefined;
}

function isKey(value: string): value is Key {
  return /^(POST|PUT|PATCH|DELETE) \//.test(value);
}

// Jede ändernde Route einmal je Methode, mit ihrer Freischaltung.
function recordWriteRoutes(app: FastifyInstance, seen: SeenRoute[]): void {
  app.addHook('onRoute', (route: RouteOptions) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      if (!WRITE_METHODS.has(method)) continue;
      const key = `${method} ${route.url}`;
      if (!isKey(key)) throw new Error(`unexpected route key: ${key}`);
      seen.push({ key, permission: route.config?.operatorAccess });
    }
  });
}

function under(prefix: string): (route: SeenRoute) => boolean {
  return (route) => {
    const path = route.key.slice(route.key.indexOf(' ') + 1);
    return path === prefix || path.startsWith(`${prefix}/`);
  };
}

const inStaffAccess = under(STAFF_ACCESS_PREFIX);
const inOperatorArea = under(OPERATOR_AREA_PREFIX);
const restaurantRoutes = (seen: readonly SeenRoute[]) =>
  seen.filter((route) => !inStaffAccess(route) && !inOperatorArea(route));

const sorted = (keys: Iterable<Key>): Key[] => [...keys].sort();

// Pfad mit erfundenen Werten für die Parameter.
function concretePath(key: Key): { method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url: string } {
  const [method, path] = key.split(' ');
  if (
    (method !== 'POST' && method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') ||
    path === undefined
  ) {
    throw new Error(`unexpected route key: ${key}`);
  }
  return { method, url: path.replace(':weekday', '1').replace(/:[a-z_]+/g, randomUUID()) };
}

describe('write routes of the app and the operator access session', () => {
  let app: FastifyInstance;
  const seen: SeenRoute[] = [];

  beforeAll(async () => {
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    app = buildApp({
      operator: {
        host: OPERATOR_HOST,
        port: 443,
        totpKey: TOTP_KEY,
        checkSession: async () => true,
        customerAccess: {
          restaurantOrigin: RESTAURANT_ORIGIN,
          store,
          audit: async () => undefined,
          sweep: { ticker: manualTicker().ticker },
        },
      },
      // Mit Schlüsseln, damit auch die Eingänge der Telefon-KI registriert sind.
      voice: { retellApiKeys: ['erfundener-retell-schluessel'], retellSourceIps: ['192.0.2.10'] },
      // Und mit einem Dienst-Schlüssel, damit der Bereich der Website besteht.
      site: { keys: ['erfundener-dienst-schluessel-der-website'] },
    });
    recordWriteRoutes(app, seen);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('opens exactly the decided write routes to the operator', () => {
    const opened = restaurantRoutes(seen)
      .filter((route) => route.permission !== undefined)
      .map((route) => route.key);
    expect(sorted(opened)).toEqual(sorted(ALLOW_WRITE));
  });

  it.each(OPERATOR_PERMISSIONS)('opens exactly the routes of the permission %s with it', (name) => {
    const opened = restaurantRoutes(seen)
      .filter((route) => route.permission === name)
      .map((route) => route.key);
    expect(sorted(opened)).toEqual(sorted(OPENED[name]));
  });

  it('files every write route of the restaurant in exactly one list', () => {
    const lists = [ALLOW_WRITE, BLOCKED, WITHOUT_SESSION];
    const filed = lists.flat();
    // Keine Route in zwei Listen.
    expect(new Set(filed).size).toBe(filed.length);
    expect(sorted(restaurantRoutes(seen).map((route) => route.key))).toEqual(sorted(filed));
  });

  it('opens none of the blocked routes and none of the routes without session', () => {
    const blocked = new Set<Key>([...BLOCKED, ...WITHOUT_SESSION]);
    const leaks = restaurantRoutes(seen)
      .filter((route) => route.permission !== undefined && blocked.has(route.key))
      .map((route) => route.key);
    expect(leaks).toEqual([]);
  });

  it('keeps the routes of the access session itself in their own list, none of them opened', () => {
    const own = seen.filter(inStaffAccess);
    expect(sorted(own.map((route) => route.key))).toEqual(sorted(STAFF_ACCESS_ROUTES));
    expect(
      sorted(own.filter((route) => route.permission !== undefined).map((route) => route.key)),
    ).toEqual(sorted(STAFF_ACCESS_ALLOW_WRITE));
  });

  it('never opens a route of the operator area for the access session', () => {
    const opened = seen.filter(inOperatorArea).filter((route) => route.permission !== undefined);
    expect(opened).toEqual([]);
  });

  it('does not register the dormant cash routes', () => {
    const keys = new Set(seen.map((route) => route.key));
    for (const key of BLOCKED_DORMANT) expect(keys.has(key), key).toBe(false);
  });

  // Die Listen sagen „hinter der Sitzung“; das hier belegt es: ohne Cookie antwortet der Sitzungs-Hook.
  it.each([...ALLOW_WRITE, ...BLOCKED])('%s sits behind the session', async (key) => {
    const { method, url } = concretePath(key);
    const res = await app.inject({ method, url, payload: {} });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized' });
  });
});

describe('the dormant cash routes', () => {
  it('stay blocked: no route of shifts or settlements opens itself to the operator', async () => {
    const seen: SeenRoute[] = [];
    const deps = {
      now: () => new Date('2026-10-06T10:00:00.000Z'),
      newId: () => randomUUID(),
      randomBytes: (size: number) => randomBytes(size),
    };
    const app = fastify();
    recordWriteRoutes(app, seen);
    await app.register(authPlugin, { now: deps.now });
    await app.register(
      async (api) => {
        await api.register(settlementRoutes, { deps });
        await api.register(shiftRoutes, { deps });
      },
      { prefix: '/api' },
    );
    await app.ready();
    try {
      expect(sorted(seen.map((route) => route.key))).toEqual(sorted(BLOCKED_DORMANT));
      expect(seen.filter((route) => route.permission !== undefined)).toEqual([]);
    } finally {
      await app.close();
    }
  });
});

// Gegenprobe zur Liste: Die Zugriffs-Sitzung erreicht eine freigeschaltete Route wirklich, eine gesperrte nicht. Ohne
// Datenbank genügt der Hook: Eine gesperrte Route endet vor jedem Handler mit 403, eine freigeschaltete läuft weiter
// und scheitert hier erst an der Body-Prüfung (400).
describe('the operator access session against the lists', () => {
  const now = new Date('2026-10-06T10:00:00.000Z');
  const tenantId = randomUUID();
  let app: FastifyInstance;
  let cookie: string;

  beforeAll(async () => {
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    app = buildApp({
      deps: { now: () => now, newId: () => randomUUID(), randomBytes: (n) => randomBytes(n) },
      operator: {
        host: OPERATOR_HOST,
        port: 443,
        totpKey: TOTP_KEY,
        checkSession: async () => true,
        customerAccess: {
          restaurantOrigin: RESTAURANT_ORIGIN,
          store,
          audit: async () => undefined,
          sweep: { ticker: manualTicker().ticker },
        },
      },
    });
    await app.ready();
    const ticket = store.issueTicket(
      {
        accountId: randomUUID(),
        tenantId,
        credentialsMark: '2026-10-01 08:00:00.123456+00',
      },
      now,
    );
    const session = redeemTicket(store, ticket, now)?.session;
    if (session === undefined) throw new Error('test setup: ticket could not be redeemed');
    cookie = `${STAFF_ACCESS_COOKIE_NAME}=${session}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(BLOCKED)('%s answers 403 before anything else', async (key) => {
    const { method, url } = concretePath(key);
    const res = await app.inject({ method, url, headers: { cookie }, payload: {} });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
  });

  // Ein Body, den keine der Routen annimmt: Er trägt ein Feld, das kein strict-Schema kennt.
  it.each([
    'POST /api/orders',
    'POST /api/orders/:id/cancel',
    'POST /api/menu/categories',
    'POST /api/tenant-profile',
  ] satisfies Key[])('%s gets past the session hook', async (key) => {
    const { method, url } = concretePath(key);
    const res = await app.inject({
      method,
      url,
      headers: { cookie, ...accessNameHeader(tenantId, now) },
      payload: { unbekanntes_feld: true },
    });
    expect(res.statusCode).toBe(400);
  });
});
