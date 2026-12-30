import type { FastifyInstance, FastifyServerOptions, RouteOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp, type BuildAppOptions, type OperatorCustomerAccessOptions } from '../src/app.js';
import { defaultDeps } from '../src/deps.js';
import { GUEST_ADDRESS_HEADER, SITE_KEY_HEADER } from '../src/site-key.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Alle Routen des Servers mit Anmeldung, Drossel und Groessenlimit, abgelesen am laufenden Aufbau, nicht am Quelltext.
// Jede Route wird einmal wirklich angefragt; bevor ihr Handler laeuft, haelt ein letzter Schritt sie an. Festgehalten
// wird, was die Anfrage bis dahin durchlaufen hat:
//
//   ohne     Status einer Anfrage ohne Sitzung (`frei`: der Handler waere gelaufen)
//   Weg      Pruefungen und Drosseln einer Anfrage mit Inhaber-Sitzung, in ihrer Reihenfolge
//   Limit    groesster Body in Byte (`std`: Vorgabe von Fastify, 1 MiB)
//   Zugriff  Befugnis, mit der die Route dem Betreiber im Zugriff offensteht (`liest`: nur lesend, `-`: gesperrt)
//
// Die Drossel heisst wie ihre Einstellung in `BuildAppOptions`; dass ihr Topf im Betrieb auch so gross ist, wie er sein
// soll, haelt die zweite Tabelle fest. Ohne Datenbank: Die Sitzung ist ein Testdoppel.

const trace = vi.hoisted(() => ({
  steps: [] as string[],
  // Jede Drossel in der Reihenfolge ihres Entstehens, mit ihrer Einstellung.
  created: [] as object[],
  // Je Drossel-Einstellung die Instanzen, die Treffer gezaehlt haben.
  instances: new Map<string, Set<object>>(),
  nameOf: (_config: object): string => '',
  onRoute: (_route: RouteOptions): void => undefined,
  hit(config: object, instance: object): void {
    const name = trace.nameOf(config);
    trace.steps.push(name);
    const seen = trace.instances.get(name) ?? new Set<object>();
    trace.instances.set(name, seen.add(instance));
  },
}));

// Ein Horcher ab dem ersten Augenblick: Routen an der Wurzel entstehen schon, waehrend `buildApp` laeuft.
vi.mock('fastify', async (importOriginal) => {
  const original = await importOriginal<typeof import('fastify')>();
  return {
    ...original,
    fastify: (options: FastifyServerOptions) => {
      const app = original.fastify(options);
      app.addHook('onRoute', (route) => trace.onRoute(route));
      return app;
    },
  };
});

vi.mock('../src/throttle.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/throttle.js')>();
  // Haengt an jeden Zaehler, der einen Treffer annimmt, die Meldung an `trace`.
  function watched<T extends object>(config: object, throttle: T): T {
    trace.created.push(config);
    const hit: unknown = Reflect.get(throttle, 'hit');
    if (typeof hit !== 'function') throw new Error('throttle without hit');
    Reflect.set(throttle, 'hit', (...args: unknown[]): unknown => {
      trace.hit(config, throttle);
      return Reflect.apply(hit, throttle, args);
    });
    return throttle;
  }
  return {
    ...original,
    createRejectionCounter: (config: Parameters<typeof original.createRejectionCounter>[0]) => {
      trace.created.push(config);
      return original.createRejectionCounter(config);
    },
    createThrottle: (config: Parameters<typeof original.createThrottle>[0]) =>
      watched(config, original.createThrottle(config)),
    createIpThrottle: (config: Parameters<typeof original.createIpThrottle>[0]) =>
      watched(config, original.createIpThrottle(config)),
    createKeyedThrottle: (config: Parameters<typeof original.createKeyedThrottle>[0]) =>
      watched(config, original.createKeyedThrottle(config)),
  };
});

vi.mock('@fluvo/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fluvo/db')>()),
  resolveSession: async (token: string) => {
    trace.steps.push('Sitzung');
    const role = token === 'inhaber' ? 'owner' : 'staff';
    return {
      tenant_id: '7e57e57e-0000-4000-8000-0000000296a1',
      user_id: '7e57e57e-0000-4000-8000-0000000296b1',
      device_id: '7e57e57e-0000-4000-8000-0000000296c1',
      role,
      signed_in_at: new Date('2026-12-26T09:00:00.000Z'),
    };
  },
}));

const OPERATOR_HOST = 'betrieb.flovu.test';
const RETELL_IP = '192.0.2.10';
const SITE_KEY = 'erfundener-dienst-schluessel-der-website';
const HANDLER_REACHED = 299;
const REDEEM_URL = '/api/staff-access/redeem';

type AccessPots = Pick<OperatorCustomerAccessOptions, 'redeemIpThrottle' | 'endIpThrottle'>;

function optionsWith(
  throttles: Partial<BuildAppOptions> = {},
  accessThrottles: AccessPots = {},
): BuildAppOptions {
  return {
    deps: { ...defaultDeps(), checkDatabase: async () => undefined },
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: Buffer.alloc(32, 0x5a),
      checkSession: async () => true,
      billingDetails: true,
      contract: true,
      customerAccess: {
        restaurantOrigin: 'https://app.flovu.test',
        store: createStaffAccessStore({ randomBytes: (size) => Buffer.alloc(size, 1) }),
        audit: async () => undefined,
        sweep: { ticker: manualTicker().ticker },
        ...accessThrottles,
      },
    },
    voice: {
      retellApiKeys: ['erfundener-retell-schluessel'],
      retellSourceIps: [RETELL_IP],
      // Erst damit gibt es den Weg vor dem Abheben.
      inbound: {
        isAiIntakeActive: async () => false,
        readTransferPhone: async () => null,
        isIntakeDeviceReachable: async () => false,
      },
    },
    site: { keys: [SITE_KEY] },
    ...throttles,
  };
}

interface Route {
  readonly method: string;
  readonly url: string;
  readonly limit: string;
  readonly access: string;
}

// Baut die App und sammelt ihre Routen. Der letzte Schritt vor dem Handler haelt jede Anfrage an, ausser bei Routen, die
// ihre Drossel erst im Handler fragen.
const THROTTLED_IN_HANDLER: ReadonlySet<string> = new Set(['/api/health', '/api/invitations']);

async function assembled(
  options: BuildAppOptions,
): Promise<{ readonly app: FastifyInstance; readonly routes: readonly Route[] }> {
  const routes: Route[] = [];
  trace.onRoute = (route) => {
    const own = route.preHandler === undefined ? [] : [route.preHandler].flat();
    if (!THROTTLED_IN_HANDLER.has(route.url)) {
      route.preHandler = [
        ...own,
        async (_request, reply) => {
          await reply.code(HANDLER_REACHED).send();
          return reply;
        },
      ];
    }
    const access = route.config?.operatorAccess;
    for (const method of [route.method].flat()) {
      // HEAD legt Fastify zu jedem GET selbst an.
      if (method === 'HEAD') continue;
      routes.push({
        method,
        url: route.url,
        limit: route.bodyLimit === undefined ? 'std' : String(route.bodyLimit),
        access: access ?? (method === 'GET' ? 'liest' : '-'),
      });
    }
  };
  const app = buildApp(options);
  await app.ready();
  return { app, routes };
}

const METHODS = ['GET', 'POST', 'PUT', 'DELETE'] as const;

function methodOf(route: Route): (typeof METHODS)[number] {
  const method = METHODS.find((known) => known === route.method);
  if (method === undefined) throw new Error(`unknown method ${route.method}`);
  return method;
}

// Der Betreiber-Bereich antwortet nur unter seinem Namen und nur seiner eigenen Seite; der Einloese-Weg verlangt dieselbe
// Herkunft unter dem Restaurant-Namen.
function originOf(route: Route): Record<string, string> {
  const origin = { origin: `https://${OPERATOR_HOST}` };
  if (route.url.startsWith('/api/operator')) return { ...origin, host: OPERATOR_HOST };
  // Der Bereich der Website oeffnet sich nur ihrem Dienst-Schluessel samt Anschluss des Gastes.
  const site = route.url.startsWith('/api/public/site')
    ? { [SITE_KEY_HEADER]: SITE_KEY, [GUEST_ADDRESS_HEADER]: '203.0.113.7' }
    : {};
  return { ...(route.url === REDEEM_URL ? origin : {}), ...site, host: 'app.flovu.test' };
}

async function request(
  app: FastifyInstance,
  route: Route,
  session?: string,
  body: object = { device_token: 'erfundenes-geraet', token: 'erfundene-einladung' },
): Promise<number> {
  trace.steps.length = 0;
  const method = methodOf(route);
  const response = await app.inject({
    method,
    url: route.url.replaceAll(/:\w+/g, '7e57e57e-0000-4000-8000-0000000296d1'),
    remoteAddress: RETELL_IP,
    headers: {
      ...originOf(route),
      ...(session === undefined ? {} : { cookie: `__Host-fluvo_session=${session}` }),
    },
    ...(method === 'GET' || method === 'DELETE' ? {} : { payload: body }),
  });
  return response.statusCode;
}

async function rowOf(app: FastifyInstance, route: Route): Promise<string> {
  const anonymous = await request(app, route);
  const withoutSession = trace.steps.join(' > ');
  const staff = await request(app, route, 'mitarbeit');
  const owner = await request(app, route, 'inhaber');
  const steps = [...trace.steps];
  const path =
    anonymous === 401 && steps[0] === 'Sitzung' && owner === HANDLER_REACHED
      ? // Weist die Route die Mitarbeit ab, steht dazwischen die Pruefung auf den Inhaber.
        [steps[0], ...(staff === 403 ? ['Inhaber'] : []), ...steps.slice(1)].join(' > ')
      : withoutSession;
  return [
    `${route.method} ${route.url}`,
    anonymous === HANDLER_REACHED ? 'frei' : String(anonymous),
    path === '' ? '-' : path,
    route.limit,
    route.access,
  ].join(' | ');
}

// Je Einstellung eine eigene Grenze, damit sich jeder Topf an ihr erkennen laesst.
const POTS = [
  'throttle',
  'signInIpThrottle',
  'operatorKeyThrottle',
  'searchThrottle',
  'customerSearchThrottle',
  'privacyThrottle',
  'previewThrottle',
  'outageSnapshotThrottle',
  'amendThrottle',
  'noteThrottle',
  'reprintThrottle',
  'changedBonThrottle',
  'reprintDecisionThrottle',
  'menuSearchThrottle',
  'streetSearchThrottle',
  'orderReadThrottle',
  'masterDataThrottle',
  'ownerMenuThrottle',
  'aiIntakeThrottle',
  'aiIntakeOffThrottle',
  'healthThrottle',
  'publicMenuIpThrottle',
  'siteRejectedKeyThrottle',
  'sitePreviewGuestThrottle',
  'cloudPrntIpThrottle',
  'cloudPrntConfirmIpThrottle',
  'cloudPrntRejectedPairThrottle',
  'cloudPrntRejectedThrottle',
  'cloudPrntDeviceThrottle',
  'cloudPrntConfirmDeviceThrottle',
  'clientErrorThrottle',
  'signOfLifeThrottle',
  'voiceIpThrottle',
  'voiceTenantThrottle',
  'voiceEscalationThrottle',
] as const satisfies readonly (keyof BuildAppOptions)[];

const ACCESS_POTS = [
  'redeemIpThrottle',
  'endIpThrottle',
] as const satisfies readonly (keyof AccessPots)[];

const configs = new Map<object, string>(
  [...POTS, ...ACCESS_POTS].map((name, index) => [
    {
      limit: 1_000 + index,
      tenantLimit: 9_000,
      globalLimit: 90_000,
      windowMs: 60_000,
      maxKeys: 50,
    },
    name,
  ]),
);
const potOptions = (names: readonly string[]): object =>
  Object.fromEntries(
    [...configs].filter(([, name]) => names.includes(name)).map(([config, name]) => [name, config]),
  );

// Route | ohne | Weg | Limit | Zugriff
const EXPECTED: readonly string[] = [
  'DELETE /api/cloudprnt | 401 | cloudPrntConfirmIpThrottle | 4096 | -',
  'GET /api/ai-intake | 401 | Sitzung > Inhaber > aiIntakeThrottle | std | liest',
  'GET /api/business-days/closing | 401 | Sitzung > Inhaber | std | liest',
  'GET /api/business-days/today | 401 | Sitzung > Inhaber | std | liest',
  'GET /api/callback-tickets | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/cloudprnt | 401 | cloudPrntIpThrottle | 4096 | liest',
  'GET /api/delivery-places | 401 | Sitzung > masterDataThrottle | std | liest',
  'GET /api/delivery-zones | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/devices | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/health | 200 | healthThrottle | std | liest',
  'GET /api/live/state | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/live/stream | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/menu | 401 | Sitzung > masterDataThrottle | std | liest',
  'GET /api/menu/maintenance | 401 | Sitzung > Inhaber | std | liest',
  'GET /api/offers | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/offers/combos | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/opening-hours | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/operator/customers | 401 | - | std | liest',
  'GET /api/operator/customers/:tenantId | 401 | - | std | liest',
  'GET /api/operator/customers/:tenantId/billing-details | 401 | - | std | liest',
  'GET /api/operator/customers/:tenantId/contract | 401 | - | std | liest',
  'GET /api/operator/price-list | 401 | - | std | liest',
  'GET /api/operator/price-list/effective | 401 | - | std | liest',
  'GET /api/operator/session | 401 | - | std | liest',
  'GET /api/orders | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/orders/:id | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/orders/:id/history | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/orders/:id/print-copies | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/orders/:id/time | 401 | Sitzung | std | liest',
  'GET /api/orders/outage-snapshot | 401 | Sitzung > outageSnapshotThrottle | std | liest',
  'GET /api/owner-log | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/owner-log/orders/:id | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/owner/large-order | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/owner/retention | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/owner/transfer-phone | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/owner/website-limits | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/printing/status | 401 | Sitzung > orderReadThrottle | std | liest',
  'GET /api/public/menu | frei | publicMenuIpThrottle | std | liest',
  'GET /api/session | 401 | Sitzung | std | liest',
  'GET /api/tenant-profile | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /api/users | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | liest',
  'GET /cloudprnt-setting.json | frei | - | std | liest',
  'POST /api/auth/login | frei | signInIpThrottle > throttle | std | -',
  'POST /api/auth/logout | frei | - | std | -',
  'POST /api/auth/people | frei | signInIpThrottle > throttle | std | -',
  'POST /api/business-days/close | 401 | Sitzung | std | -',
  'POST /api/business-days/reopen | 401 | Sitzung | std | -',
  'POST /api/callback-tickets/:id/resolve | 401 | Sitzung | std | -',
  'POST /api/client-errors | 401 | Sitzung > clientErrorThrottle | 4096 | -',
  'POST /api/closures | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | opening_hours',
  'POST /api/closures/:id/remove | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | opening_hours',
  'POST /api/cloudprnt | 401 | cloudPrntIpThrottle | 4096 | -',
  'POST /api/customers/search | 401 | Sitzung > customerSearchThrottle | std | -',
  'POST /api/delivery-zones | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | delivery_zones',
  'POST /api/delivery-zones/:id | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | delivery_zones',
  'POST /api/delivery-zones/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | delivery_zones',
  'POST /api/devices | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'POST /api/devices/:id/revoke | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'POST /api/devices/sign-of-life | 401 | Sitzung > signOfLifeThrottle | std | -',
  'POST /api/incomplete-orders/review | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | orders',
  'POST /api/invitations | 401 | operatorKeyThrottle | std | -',
  'POST /api/invitations/redeem | frei | signInIpThrottle > throttle | std | -',
  'POST /api/menu/categories | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/categories/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/categories/:id/name | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/categories/:id/position | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/categories/:id/sizes | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/choice-groups/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/choice-groups/:id/choices | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/choice-groups/:id/name | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/choices/:id | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/choices/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/ingredients/:id | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/ingredients/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/archive | 401 | Sitzung > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/availability | 401 | Sitzung > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/choice-groups | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/choice-groups/copy | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/details | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/ingredients | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/legal | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/options | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/prices | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/restore | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/single-price | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/single-price/size | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/size-price | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/items/:id/size-price/remove | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/options/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/options/:id/prices | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/options/:id/restore | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/search | 401 | Sitzung > menuSearchThrottle | std | orders',
  'POST /api/menu/sizes/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/sizes/:id/name | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/menu/sizes/:id/position | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | menu',
  'POST /api/offer-holidays | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'POST /api/offer-holidays/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'POST /api/offers | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | offers',
  'POST /api/offers/:id | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | offers',
  'POST /api/offers/:id/active | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | offers',
  'POST /api/offers/:id/archive | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | offers',
  'POST /api/offers/combos | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | offers',
  'POST /api/offers/combos/:id | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | offers',
  'POST /api/offers/combos/toppings | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | offers',
  'POST /api/opening-hours/:weekday | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | opening_hours',
  'POST /api/operator/customers/:tenantId/access | 401 | - | std | -',
  'POST /api/operator/customers/:tenantId/contract | 401 | - | 16384 | -',
  'POST /api/operator/price-list | 401 | - | std | -',
  'POST /api/operator/session | frei | - | std | -',
  'POST /api/operator/session/end | frei | - | std | -',
  'POST /api/orders | 401 | Sitzung | std | orders',
  'POST /api/orders/:id/acknowledge | 401 | Sitzung | std | orders',
  'POST /api/orders/:id/advance | 401 | Sitzung | std | orders',
  'POST /api/orders/:id/amend | 401 | Sitzung > amendThrottle | std | orders',
  'POST /api/orders/:id/cancel | 401 | Sitzung | std | orders',
  'POST /api/orders/:id/changed-bon | 401 | Sitzung > changedBonThrottle | std | receipt',
  'POST /api/orders/:id/delivery-address | 401 | Sitzung | std | orders',
  'POST /api/orders/:id/note | 401 | Sitzung > noteThrottle | std | orders',
  'POST /api/orders/:id/reprint | 401 | Sitzung > reprintThrottle | std | receipt',
  'POST /api/orders/:id/reprint-decision | 401 | Sitzung > reprintDecisionThrottle | std | receipt',
  'POST /api/orders/:id/time | 401 | Sitzung | std | orders',
  'POST /api/orders/preview | 401 | Sitzung > previewThrottle | std | orders',
  'POST /api/orders/search | 401 | Sitzung > searchThrottle | std | orders',
  'POST /api/pickup-time | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | delivery_zones',
  'POST /api/privacy/erase | 401 | Sitzung > Inhaber > privacyThrottle | std | -',
  'POST /api/privacy/search | 401 | Sitzung > Inhaber > privacyThrottle | std | -',
  'POST /api/public/site/preview | frei | sitePreviewGuestThrottle | 65536 | -',
  'POST /api/staff-access/end | frei | endIpThrottle | std | -',
  'POST /api/staff-access/redeem | frei | redeemIpThrottle | std | -',
  'POST /api/streets/search | 401 | Sitzung > streetSearchThrottle | std | orders',
  'POST /api/tenant-profile | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | tenant_profile',
  'POST /api/users | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'POST /api/users/:id/deactivate | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'POST /api/users/:id/pin | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'POST /api/voice/retell/call-inbound | frei | voiceIpThrottle | 16384 | -',
  'POST /api/voice/retell/events | frei | voiceIpThrottle | 2097152 | -',
  'POST /api/voice/retell/functions | frei | voiceIpThrottle | 1048576 | -',
  'PUT /api/ai-intake | 401 | Sitzung > Inhaber > aiIntakeThrottle | std | -',
  'PUT /api/operator/customers/:tenantId/billing-details | 401 | - | 16384 | -',
  'PUT /api/owner/large-order | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'PUT /api/owner/retention | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'PUT /api/owner/transfer-phone | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
  'PUT /api/owner/website-limits | 401 | Sitzung > Inhaber > ownerMenuThrottle | std | -',
];

// Drossel | je Schluessel | je Restaurant | gesamt | Fenster in Sekunden
const EXPECTED_SIZES: readonly string[] = [
  'Betreiber-Anmeldung | 10 | - | - | 60',
  'Betreiber-Anmeldung | 5 | - | - | 60',
  'aiIntakeOffThrottle | 30 | 300 | 3000 | 60',
  'aiIntakeThrottle | 60 | 600 | 6000 | 60',
  'amendThrottle | 60 | 600 | 6000 | 60',
  'changedBonThrottle | 60 | 600 | 6000 | 60',
  'clientErrorThrottle | 30 | 120 | 1200 | 60',
  'cloudPrntConfirmDeviceThrottle | 120 | 600 | 60000 | 60',
  'cloudPrntConfirmIpThrottle | 300 | - | - | 60',
  'cloudPrntDeviceThrottle | 60 | 300 | 30000 | 60',
  'cloudPrntIpThrottle | 300 | - | - | 60',
  'cloudPrntRejectedPairThrottle | 10 | - | - | 60',
  'cloudPrntRejectedThrottle | 60 | - | - | 60',
  'customerSearchThrottle | 20 | 200 | 4000 | 60',
  'endIpThrottle | 60 | - | - | 60',
  'healthThrottle | 120 | - | - | 60',
  'masterDataThrottle | 60 | 600 | 6000 | 60',
  'menuSearchThrottle | 60 | 600 | 6000 | 60',
  'noteThrottle | 60 | 600 | 6000 | 60',
  'operatorKeyThrottle | 10 | - | - | 60',
  'orderReadThrottle | 120 | 1200 | 12000 | 60',
  'outageSnapshotThrottle | 60 | 600 | 6000 | 60',
  'ownerMenuThrottle | 60 | 600 | 6000 | 60',
  'previewThrottle | 60 | 600 | 6000 | 60',
  'privacyThrottle | 10 | 20 | 1000 | 60',
  'publicMenuIpThrottle | 120 | - | - | 60',
  'redeemIpThrottle | 10 | - | - | 60',
  'reprintDecisionThrottle | 60 | 600 | 6000 | 60',
  'reprintThrottle | 60 | 600 | 6000 | 60',
  'searchThrottle | 30 | 300 | 6000 | 60',
  'signInIpThrottle | 120 | - | - | 60',
  'signOfLifeThrottle | 20 | 200 | 6000 | 60',
  'sitePreviewGuestThrottle | 120 | - | - | 600',
  'siteRejectedKeyThrottle | 10 | - | - | 60',
  'streetSearchThrottle | 60 | 600 | 6000 | 60',
  'throttle | 60 | - | 6000 | 60',
  'voiceEscalationThrottle | 6 | 120 | 6000 | 60',
  'voiceIpThrottle | 60000 | - | - | 60',
  'voiceTenantThrottle | 60 | 600 | 30000 | 60',
];

// Die beiden Bremsen der Betreiber-Anmeldung (je Quelle, Fehlversuche) haben eigene Einstellungen.
const OPERATOR_SIGN_IN = 'Betreiber-Anmeldung';
const nameOf = (config: object): string => configs.get(config) ?? OPERATOR_SIGN_IN;

function sizeOf(config: object): string {
  const value = (key: string): string => String(Reflect.get(config, key) ?? '-');
  return `${value('limit')} | ${value('tenantLimit')} | ${value('globalLimit')} | ${Number(value('windowMs')) / 1_000}`;
}

describe('routes of the running server', () => {
  let app: FastifyInstance;
  let routes: readonly Route[];
  let rows: readonly string[];
  let createdNames: readonly string[];

  beforeAll(async () => {
    trace.nameOf = nameOf;
    const built = await assembled(optionsWith(potOptions(POTS), potOptions(ACCESS_POTS)));
    ({ app, routes } = built);
    createdNames = trace.created.map(nameOf);
    const found: string[] = [];
    // Nacheinander: Der Weg einer Anfrage steht in einer gemeinsamen Liste.
    for (const route of routes) found.push(await rowOf(app, route));
    rows = found.sort();
  });

  afterAll(async () => {
    await app.close();
  });

  it('keep their session, throttle and body limit', () => {
    expect(rows).toEqual(EXPECTED);
  });

  it('count switching the phone assistant off in a pot of its own', async () => {
    const route = routes.find(({ method, url }) => method === 'PUT' && url === '/api/ai-intake');
    if (route === undefined) throw new Error('route is missing');

    await request(app, route, 'inhaber', { enabled: false });

    expect(trace.steps).toEqual(['Sitzung', 'aiIntakeOffThrottle']);
  });

  it('share exactly one instance of each pot', () => {
    expect([...trace.instances].filter(([, instances]) => instances.size !== 1)).toEqual([]);
    const twice = createdNames.filter((name, index) => createdNames.indexOf(name) !== index);
    expect(twice).toEqual([OPERATOR_SIGN_IN]);
  });

  // Die Reihenfolge des Entstehens ist dieselbe; sie ordnet jeder Vorgabe den Namen ihrer Einstellung zu.
  it('keep the size of each pot when nothing is configured', async () => {
    trace.created.length = 0;
    const plain = await assembled(optionsWith());
    try {
      const sizes = trace.created.map(
        (config, index) => `${createdNames[index]} | ${sizeOf(config)}`,
      );
      expect(sizes.sort()).toEqual(EXPECTED_SIZES);
    } finally {
      await plain.app.close();
    }
  });
});
