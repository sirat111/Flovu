import type { FastifyInstance, FastifyServerOptions } from 'fastify';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { Ticker } from '../src/pass-loop.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';

// Was am Zusammenbau der App von der Reihenfolge abhaengt: welcher Schutz eine Anfrage zuerst sieht, dass jede Antwort
// die Sicherheits-Kopfzeilen traegt und in welcher Folge die Takte starten und enden. Abgelesen am laufenden Aufbau. Ohne
// Datenbank.

const trace = vi.hoisted(() => ({
  recording: false,
  // Schritte von `buildApp` an der Wurzel und unter `/api`, in ihrer Reihenfolge.
  root: [] as string[],
  api: [] as string[],
  sessions: 0,
}));

vi.mock('fastify', async (importOriginal) => {
  const original = await importOriginal<typeof import('fastify')>();
  const nameOf = (value: unknown): string => {
    if (typeof value === 'function') return value.name === '' ? 'namenlos' : value.name;
    return typeof value === 'string' ? value : '';
  };
  return {
    ...original,
    fastify: (options: FastifyServerOptions) => {
      const app = original.fastify(options);
      for (const step of [
        'addHook',
        'decorate',
        'register',
        'setErrorHandler',
        'setNotFoundHandler',
      ] as const) {
        // Fuenf Methoden mit verschiedenen Signaturen; hier zaehlt nur, dass jeder Aufruf unveraendert durchgeht.
        const own = app[step] as (...args: unknown[]) => unknown;
        Reflect.set(app, step, function (this: FastifyInstance, ...args: unknown[]) {
          const label = step.startsWith('set') ? step : `${step} ${nameOf(args[0])}`;
          // Bis `buildApp` zurueckkehrt, ruft nur sein eigener Zusammenbau; danach zaehlen nur die Kontexte unter `/api`.
          if (trace.recording) trace.root.push(label);
          else if (this.prefix === '/api' && (step === 'register' || args[0] === 'onRoute')) {
            trace.api.push(label);
          }
          return own.apply(this, args);
        });
      }
      return app;
    },
  };
});

vi.mock('@fluvo/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fluvo/db')>()),
  resolveSession: async () => {
    trace.sessions += 1;
    throw new Error('erfundener Fehler der Sitzungspruefung');
  },
}));

const OPERATOR_HOST = 'betrieb.flovu.test';
const PUBLIC_HOST = 'app.flovu.test';
const PROXY = '10.0.0.2';
// Diese Angabe traegt jede Anfrage des Tuerstehers.
const FORWARDED = { 'x-forwarded-for': '203.0.113.9' };
const SESSION = { cookie: '__Host-fluvo_session=erfunden' };

// Takt, der nur aufschreibt, wann er geplant und wann sein Plan gestrichen wird.
function noting(name: string, notes: string[]): Ticker {
  return {
    schedule: () => {
      notes.push(`${name} geplant`);
      return () => {
        notes.push(`${name} gestrichen`);
      };
    },
  };
}

function everything(notes: string[] = []): BuildAppOptions {
  const fixture = (name: string) =>
    fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url));
  const paced = (name: string) => ({
    initialDelayMs: 1_000,
    intervalMs: 1_000,
    ticker: noting(name, notes),
  });
  return {
    trustedProxy: PROXY,
    publicHost: PUBLIC_HOST,
    corsOrigins: new Set<string>(),
    staticDir: fixture('web-dist'),
    operator: {
      host: OPERATOR_HOST,
      port: 443,
      totpKey: Buffer.alloc(32, 0x5a),
      checkSession: async () => true,
      staticDir: fixture('operator-dist'),
      customerAccess: {
        restaurantOrigin: `https://${PUBLIC_HOST}`,
        store: createStaffAccessStore({ randomBytes: (size) => Buffer.alloc(size, 1) }),
        audit: async () => undefined,
        sweep: { ticker: noting('Zugriff', notes) },
      },
    },
    live: {
      createSignals: () => ({
        start: () => void notes.push('Signale an'),
        stop: async () => void notes.push('Signale aus'),
        subscribe: () => null,
        isUp: () => false,
      }),
    },
    errorReporter: () => ({
      report: () => undefined,
      close: async () => void notes.push('Meldeweg zu'),
    }),
    dispatch: { intervalMs: 1_000, ticker: noting('Verteiler', notes) },
    timers: { ticker: noting('Modul-Takt', notes) },
    retention: paced('Loeschfrist'),
    quoteCleanup: paced('Angebote'),
    printWatch: paced('Druck'),
    voiceProviderWatch: {
      ...paced('Telefon-Anbieter'),
      probe: { provider: 'retell', check: async () => ({ ok: true }) },
    },
  };
}

function build(options: BuildAppOptions): FastifyInstance {
  trace.root.length = 0;
  trace.api.length = 0;
  trace.recording = true;
  try {
    return buildApp(options);
  } finally {
    trace.recording = false;
  }
}

async function withApp(run: (app: FastifyInstance) => Promise<void>): Promise<void> {
  const app = build(everything());
  trace.sessions = 0;
  try {
    await run(app);
  } finally {
    await app.close();
  }
}

// An der Wurzel: Tuersteher, Rechnername und Betreiber-Aufteilung zuerst; Kopfzeilen vor der Sitzung; die Routen unter
// `/api` nach beiden. Jeder Takt haengt an `onReady` und an `onClose`, der Zugriff an `preClose`.
const ROOT_STEPS = [
  'addHook onRequest',
  'addHook onRequest',
  'addHook onRequest',
  'decorate errorReport',
  'addHook onClose',
  'setErrorHandler',
  'setNotFoundHandler',
  'register securityHeadersPlugin',
  'register authPlugin',
  'register fastifyStatic',
  'register fastifyStatic',
  'addHook onReady',
  'addHook preClose',
  'addHook onClose',
  'register namenlos',
  'addHook onReady',
  'addHook onClose',
  'addHook onReady',
  'addHook onClose',
  'addHook onReady',
  'addHook onClose',
  'addHook onReady',
  'addHook onClose',
  'addHook onReady',
  'addHook onClose',
  'addHook onReady',
  'addHook onClose',
  'addHook onReady',
  'addHook preClose',
];

// Unter `/api`: Der Sammler der Befugnisse steht vor den Routen, deren Befugnis er liest.
const API_STEPS = [
  'register healthRoutes',
  'register publicMenuRoutes',
  'register publicSiteRoutes',
  'register authRoutes',
  'addHook onRoute',
  'register sessionRoutes',
  'register clientErrorRoutes',
  'register invitationRoutes',
  'register orderRoutes',
  'register orderReprintRoutes',
  'register orderChangedBonRoutes',
  'register orderReprintDecisionRoutes',
  'register printingStatusRoutes',
  'register callbackTicketRoutes',
  'register liveRoutes',
  'register signOfLifeRoutes',
  'register customerRoutes',
  'register privacyRoutes',
  'register deliveryRoutes',
  'register menuRoutes',
  'register ownerMenuRoutes',
  'register menuItemRoutes',
  'register ownerDeliveryZoneRoutes',
  'register ownerOfferRoutes',
  'register ownerOpeningHoursRoutes',
  'register ownerTenantProfileRoutes',
  'register ownerRetentionRoutes',
  'register aiIntakeRoutes',
  'register ownerTransferPhoneRoutes',
  'register ownerLargeOrderRoutes',
  'register ownerWebsiteLimitsRoutes',
  'register incompleteOrderRoutes',
  'register ownerLogRoutes',
  'register businessDayRoutes',
  'register staffAdminRoutes',
  'register cloudPrntRoutes',
  'register voiceRetellRoutes',
  'register operatorRoutes',
  'register staffAccessRedeemRoute',
  'register staffAccessEndRoute',
];

describe('assembly of the app', () => {
  it('adds its hooks, handlers and plugins in this order', async () => {
    const app = build(everything());
    try {
      await app.ready();
      expect(trace.root).toEqual(ROOT_STEPS);
      expect(trace.api).toEqual(API_STEPS);
    } finally {
      await app.close();
    }
  });

  it('starts and stops its loops in this order, reporting last', async () => {
    const notes: string[] = [];
    const app = build(everything(notes));
    await app.ready();
    notes.push('--');
    await app.close();

    expect(notes).toEqual([
      'Signale an',
      'Verteiler geplant',
      'Modul-Takt geplant',
      'Loeschfrist geplant',
      'Angebote geplant',
      'Druck geplant',
      'Telefon-Anbieter geplant',
      'Zugriff geplant',
      '--',
      'Zugriff gestrichen',
      'Telefon-Anbieter gestrichen',
      'Druck gestrichen',
      'Angebote gestrichen',
      'Loeschfrist gestrichen',
      'Modul-Takt gestrichen',
      'Verteiler gestrichen',
      'Signale aus',
      'Meldeweg zu',
    ]);
  });
});

describe('order of the guards of a request', () => {
  it('refuses a foreign source before looking at the host name', () =>
    withApp(async (app) => {
      const response = await app.inject({
        url: '/api/orders',
        remoteAddress: '203.0.113.9',
        headers: { host: 'fremd.example', ...SESSION },
      });
      expect([response.statusCode, trace.sessions]).toEqual([403, 0]);
    }));

  it('refuses a wrong host name before the session is read', () =>
    withApp(async (app) => {
      const response = await app.inject({
        url: '/api/orders',
        remoteAddress: PROXY,
        headers: { host: 'fremd.example', ...FORWARDED, ...SESSION },
      });
      expect([response.statusCode, trace.sessions]).toEqual([421, 0]);
    }));

  it('hides the operator area on the restaurant name before the session is read', () =>
    withApp(async (app) => {
      const response = await app.inject({
        url: '/api/operator/session',
        remoteAddress: PROXY,
        headers: { host: PUBLIC_HOST, ...FORWARDED, ...SESSION },
      });
      expect([response.statusCode, trace.sessions]).toEqual([404, 0]);
    }));

  it('puts the security headers on every answer, also when the session check fails', () =>
    withApp(async (app) => {
      const answer = async (url: string, headers: Record<string, string>) => {
        const response = await app.inject({
          url,
          remoteAddress: PROXY,
          headers: { host: PUBLIC_HOST, ...FORWARDED, ...headers },
        });
        return [
          response.statusCode,
          response.headers['x-content-type-options'],
          typeof response.headers['content-security-policy'],
        ];
      };

      expect(await answer('/api/orders', {})).toEqual([401, 'nosniff', 'string']);
      expect(await answer('/api/gibt-es-nicht', {})).toEqual([404, 'nosniff', 'string']);
      expect(await answer('/api/orders', SESSION)).toEqual([500, 'nosniff', 'string']);
    }));
});
