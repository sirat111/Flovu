import { STAFF_ACCESS_PAGE_PATHS } from '@fluvo/schemas';
import { fastify, type FastifyInstance, type FastifyRequest } from 'fastify';
import { API_PREFIX } from './api-prefix.js';
import { registerApiRoutes, type ApiRoutesOptions } from './api-routes.js';
import { registerBackgroundLoops, type BackgroundLoopOptions } from './background-loops.js';
import { defaultDeps, type ApiDeps } from './deps.js';
import type { ErrorReportPoint } from './error-report/point.js';
import {
  registerErrorHandler,
  registerErrorReporting,
  type ErrorReportingOptions,
} from './error-report/register.js';
import { registerLiveLines, type LiveOptions } from './live-signals.js';
import {
  AREA_CONSTRAINT,
  areaConstraint,
  createOperatorHostSplit,
  isOperatorHost,
} from './operator/host-split.js';
import {
  writeCustomerAccessAudit,
  writeCustomerAccessRequest,
} from './operator/customer-access-audit.js';
import type { CustomerAccessOptions } from './operator/customer-access.js';
import { expectedOrigin, operatorRoutes } from './operator/routes.js';
import {
  createOperatorSessionStore,
  operatorAccountCheck,
  type OperatorAccountCheck,
  type OperatorSessions,
} from './operator/session-guard.js';
import {
  DEFAULT_OPERATOR_SIGN_IN_LIMITS,
  type OperatorSignInLimits,
} from './operator/sign-in-limits.js';
import { appShellDir, registerStaticApps, type StaticAppsOptions } from './operator/static-apps.js';
import { authPlugin } from './plugins/auth.js';
import {
  corsOriginsFromEnv,
  securityHeadersPlugin,
  type SecurityHeadersOptions,
} from './plugins/security-headers.js';
import {
  createHostGate,
  createProxyGate,
  type ProxyGate,
  type ProxyWarningReport,
} from './proxy.js';
import type { ThrottleProfile } from './server-env.js';
import { serverOptions, withHardenedLogger, type ServerOptions } from './server-options.js';
import type { BeforeAccessCheck } from './staff-access/before-access-check.js';
import { createOperatorSessionGoneEnd } from './staff-access/operator-session-gone.js';
import {
  authPluginOptions,
  beforeAccessCheckFor,
  registerStaffAccessEnd,
  registerStaffAccessRedeem,
  registerStaffAccessSweepLoop,
  STAFF_ACCESS_REDEEM_URL_PATH,
  wireStaffAccess,
  type StaffAccessOptions,
  type StaffAccessWiring,
} from './staff-access/wiring.js';
import { createApiThrottles, E2E_THROTTLE_FACTOR } from './throttle-defaults.js';

// Zusammenbau der App: die Reihenfolge der Schutzschritte und die eine Stelle, an der der Betreiber-Bereich eingehaengt
// wird (ADR 0071). Nur diese Datei und der Server-Start duerfen den Betreiber-Ordner importieren; was andere Dateien
// daraus brauchen, bekommen sie von hier gereicht.

export interface BuildAppOptions
  extends
    ServerOptions,
    ApiRoutesOptions,
    BackgroundLoopOptions,
    ErrorReportingOptions,
    Pick<StaticAppsOptions, 'staticDir'> {
  readonly deps?: ApiDeps;
  readonly corsOrigins?: ReadonlySet<string>;
  // `NODE_ENV` aus der beim Start geprueften Umgebung; in `production` erwartet der Betreiber-Bereich immer `https`.
  readonly nodeEnv?: string;
  // Rechnername hinter dem Tuersteher: gesetzt beantwortet die App nur Anfragen, deren rohe `Host`-Kopfzeile
  // ihm entspricht (ausser der Sonde ueber Loopback). Der Server setzt ihn genau mit `trustedProxy`.
  readonly publicHost?: string;
  // Live-Meldung (ADR 0076). Ohne Angabe lauscht niemand, und die offene Leitung antwortet 503.
  readonly live?: LiveOptions;
  // Betreiber-Bereich (ADR 0071); ohne Angabe gibt es keine Betreiber-Wege und keinen Betreiber-Pool.
  readonly operator?: OperatorAreaOptions;
}

export interface OperatorAreaOptions {
  // Eigener Rechnername des Betreiber-Bereichs; nur unter ihm antworten `/api/operator/*`.
  readonly host: string;
  // HTTPS-Port, unter dem der Browser den Bereich erreicht (hinter dem Tuersteher 443); Teil der erwarteten Herkunft.
  readonly port: number;
  // `FLOVU_OPERATOR_TOTP_KEY`, 32 Byte.
  readonly totpKey: Buffer;
  // Bremsen vor der Anmeldung; ohne Angabe die Zahlen aus ADR 0071.
  readonly signInLimits?: Partial<OperatorSignInLimits>;
  // Ersetzt die Passwortpruefung; nur fuer Tests, die eine laufende Pruefung anhalten.
  readonly verifyPassword?: (password: string, stored: string) => Promise<boolean>;
  // Ordner der gebauten Betreiber-App; gesetzt liefert der Server sie unter dem Betreiber-Namen aus.
  readonly staticDir?: string;
  // Ersetzt die Kontopruefung je Anfrage, fuer die Betreiber-Sitzung und die Zugriffs-Sitzung; nur fuer Tests ohne
  // Datenbank.
  readonly checkSession?: OperatorAccountCheck;
  // Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Nachtrag 2026-12-14 Punkt 4); ohne Angabe aus:
  // kein Einloese-Weg, und der Sitzungs-Hook liest das Zugriffs-Cookie nicht.
  readonly customerAccess?: OperatorCustomerAccessOptions;
  // Wege der Rechnungsdaten je Kunde (ADR 0069, Nachtrag 2026-12-16); ohne Angabe aus.
  readonly billingDetails?: boolean;
  // Wege des Vertrags je Kunde (ADR 0069, Nachtrag 2026-12-22); ohne Angabe aus.
  readonly contract?: boolean;
}

export interface OperatorCustomerAccessOptions extends StaffAccessOptions {
  // Ersetzt das Schreiben der Anfrage nach einem Zugriff ins Betreiber-Protokoll; nur fuer Tests.
  readonly recordRequest?: CustomerAccessOptions['recordRequest'];
}

// Im Profil `e2e` (`throttle-defaults.ts`) meldet sich jeder Betreiber-Fall an; der Deckel je Adresse liefe in einer
// schnellen Minute voll. Nur er wird angehoben: Der gemeinsame Deckel fuer Fehlversuche und das Fenster bleiben beim
// Standard.
export function operatorSignInLimitsFor(profile: ThrottleProfile): Partial<OperatorSignInLimits> {
  if (profile === 'standard') return {};
  return { perSourceLimit: DEFAULT_OPERATOR_SIGN_IN_LIMITS.perSourceLimit * E2E_THROTTLE_FACTOR };
}

function proxyGateFor(
  options: BuildAppOptions,
  now: () => Date,
  report: ProxyWarningReport,
): ProxyGate | undefined {
  return options.trustedProxy === undefined
    ? undefined
    : createProxyGate(options.trustedProxy, now, report);
}

// Vor allem anderen: im Betrieb hinter dem Tuersteher redet nur er (und die Sonde ueber Loopback) mit fluvo.
// Danach der Rechnername: erst steht fest, dass der Tuersteher spricht, dann, ob die Anfrage diesem fluvo gilt.
function registerProxyGates(
  app: FastifyInstance,
  options: BuildAppOptions,
  gate: ProxyGate | undefined,
  now: () => Date,
): void {
  if (gate !== undefined) app.addHook('onRequest', gate.onRequest);
  const operatorHosts = options.operator === undefined ? [] : [options.operator.host];
  if (options.publicHost !== undefined) {
    app.addHook('onRequest', createHostGate(options.publicHost, now, operatorHosts).onRequest);
  }
  // Danach die Aufteilung der Wege nach Rechnername, noch vor Drosseln und Datenbank.
  if (options.operator !== undefined) {
    app.addHook('onRequest', createOperatorHostSplit(options.operator.host));
  }
}

// Erwartete Herkunft des Betreiber-Bereichs als ganzer Wert, einmal je App gebildet.
function operatorOriginOf(options: BuildAppOptions, operator: OperatorAreaOptions): string {
  return expectedOrigin({
    host: operator.host,
    port: operator.port,
    tls: options.tls !== undefined,
    proxy: options.trustedProxy !== undefined,
    nodeEnv: options.nodeEnv,
  });
}

// Kontopruefung und Betreiber-Protokoll stammen aus dem Betreiber-Ordner und gehen von hier als Funktionen weiter.
function staffAccessFor(
  app: FastifyInstance,
  options: BuildAppOptions,
  deps: ApiDeps,
  errorReport: ErrorReportPoint,
): StaffAccessWiring | undefined {
  const operator = options.operator;
  if (operator?.customerAccess === undefined) return undefined;
  const operatorSide = {
    checkAccount: operatorAccountCheck(operator.checkSession),
    writeAudit: writeCustomerAccessAudit,
    origin: operatorOriginOf(options, operator),
  };
  return wireStaffAccess(app, operator.customerAccess, operatorSide, deps, errorReport);
}

// Der eine Speicher der Betreiber-Sitzungen, nur wenn der Betreiber-Bereich an ist. Ist der Zugriff an, endet mit jeder
// Betreiber-Sitzung, die ohne Abmelden endet (abgelaufen, verdraengt), der Zugriff ihres Kontos (ADR 0075 Punkt 2).
function operatorSessionsFor(
  app: FastifyInstance,
  options: BuildAppOptions,
  deps: ApiDeps,
  staffAccess: StaffAccessWiring | undefined,
): OperatorSessions | undefined {
  if (options.operator === undefined) return undefined;
  return createOperatorSessionStore({
    randomBytes: (size) => deps.randomBytes(size),
    ...(staffAccess === undefined
      ? {}
      : {
          onSessionGone: createOperatorSessionGoneEnd({
            store: staffAccess.store,
            ending: staffAccess.ending,
            now: () => deps.now(),
            log: app.log,
            report: staffAccess.report,
          }),
        }),
  });
}

// Speicher der Betreiber-Sitzungen und der Schritt vor jeder Pruefung eines Zugriffs, der ihn aufraeumt.
function sessionsFor(
  app: FastifyInstance,
  options: BuildAppOptions,
  deps: ApiDeps,
  staffAccess: StaffAccessWiring | undefined,
): {
  readonly operatorSessions: OperatorSessions | undefined;
  readonly beforeAccessCheck: BeforeAccessCheck | undefined;
} {
  const operatorSessions = operatorSessionsFor(app, options, deps, staffAccess);
  return {
    operatorSessions,
    beforeAccessCheck: beforeAccessCheckFor(app, staffAccess, operatorSessions),
  };
}

// Auf dem Betreiber-Namen gelten eigene Kopfzeilen und kein CORS; das Plugin erfaehrt den Namen nur als Pruefung. Die
// Ausnahme der Herkunftspruefung fuer den Einloese-Weg gibt es nur, wenn der Zugriff an ist.
function securityHeadersOptions(
  options: BuildAppOptions,
  staffAccess: StaffAccessWiring | undefined,
): SecurityHeadersOptions {
  const allowedOrigins = options.corsOrigins ?? corsOriginsFromEnv(process.env.FLOVU_CORS_ORIGINS);
  const operator = options.operator;
  if (operator === undefined) return { allowedOrigins };
  return {
    allowedOrigins,
    isOperatorRequest: (request: FastifyRequest) => isOperatorHost(request, operator.host),
    ...(staffAccess === undefined
      ? {}
      : {
          operatorFormTarget: staffAccess.restaurantOrigin,
          crossOriginEntry: {
            path: STAFF_ACCESS_REDEEM_URL_PATH,
            origin: staffAccess.operatorOrigin,
            onRefused: staffAccess.warnForbiddenOrigin,
            refusedPage: STAFF_ACCESS_PAGE_PATHS.rejected,
          },
        }),
  };
}

// Betreiber-Wege unter `/api/operator`, nur wenn der Bereich an ist (ADR 0071 Punkt 1 „Schalter“).
function registerOperatorRoutes(
  api: FastifyInstance,
  options: BuildAppOptions,
  deps: ApiDeps,
  report: ErrorReportPoint,
  staffAccess: StaffAccessWiring | undefined,
  operatorSessions: OperatorSessions | undefined,
): void {
  const operator = options.operator;
  if (operator === undefined) return;
  api.register(operatorRoutes, {
    ...(operatorSessions === undefined ? {} : { sessions: operatorSessions }),
    prefix: '/operator',
    host: operator.host,
    origin: operatorOriginOf(options, operator),
    totpKey: operator.totpKey,
    now: () => deps.now(),
    randomBytes: (size) => deps.randomBytes(size),
    limits: { ...DEFAULT_OPERATOR_SIGN_IN_LIMITS, ...operator.signInLimits },
    report,
    ...(operator.verifyPassword === undefined ? {} : { verifyPassword: operator.verifyPassword }),
    ...(operator.checkSession === undefined ? {} : { checkSession: operator.checkSession }),
    ...(operator.billingDetails === undefined ? {} : { billingDetails: operator.billingDetails }),
    ...(operator.contract === undefined ? {} : { contract: operator.contract }),
    // Endet die Betreiber-Sitzung, enden Zugriff und offenes Ticket des Kontos mit ihr (ADR 0075 Punkt 2). Ein
    // Ende steht nur im Protokoll, wenn ein Zugriff lief; ein offenes Ticket allein war noch keiner. Hier die Wege, die
    // das Ende ausdruecklich melden und auf das Schreiben warten; Ablauf und Verdraengung siehe `operatorSessionsFor`.
    ...(staffAccess === undefined
      ? {}
      : {
          onSessionEnded: async (accountId: string) => {
            const ended = staffAccess.store.endForAccount(accountId, deps.now());
            if (ended !== null) await staffAccess.ending.end(ended, 'operator_session_ended');
          },
          customerAccess: {
            redeemUrl: `${staffAccess.restaurantOrigin}${STAFF_ACCESS_REDEEM_URL_PATH}`,
            issueTicket: (target) => staffAccess.store.issueTicket(target, deps.now()),
            recordRequest: operator.customerAccess?.recordRequest ?? writeCustomerAccessRequest,
          },
        }),
  });
}

// Baut die App ohne zu lauschen, damit Tests ueber inject() ohne Netz laufen. Der Logger ist nur an,
// wenn ein Ziel hereingereicht wird; seine Serializer lassen keine Personendaten durch (logger.ts).
export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const deps = options.deps ?? defaultDeps();
  // Eine Drossel-Instanz je App: ihr Zustand lebt im Prozess und wird von allen Requests geteilt.
  const throttles = createApiThrottles(options, deps.now);
  // Die Sperre entsteht vor der App (Fastify braucht sie fuer die eigenen Fehlerwege), der Meldepunkt erst mit
  // ihr; bis dahin kann keine Anfrage ankommen.
  let reportProxyWarning: ProxyWarningReport = () => undefined;
  const gate = proxyGateFor(options, deps.now, (kind) => reportProxyWarning(kind));
  const operatorHost = options.operator?.host;
  const routerOptions =
    operatorHost === undefined
      ? undefined
      : { constraints: { [AREA_CONSTRAINT]: areaConstraint(operatorHost) } };
  const app = withHardenedLogger(fastify(serverOptions(options, gate, routerOptions)), options);

  registerProxyGates(app, options, gate, deps.now);

  const errorReport = registerErrorReporting(app, options, deps);
  reportProxyWarning = (kind) => errorReport.server(kind, null);

  registerErrorHandler(app, errorReport);
  // Der Standard-404 wuerde Methode und Pfad zurueckspiegeln. Mit ausgelieferter App bekommen
  // Seitenaufrufe ausserhalb /api die App-Huelle (SPA-Rueckfall); die App waehlt die Ansicht selbst.
  app.setNotFoundHandler(async (request, reply) => {
    const shell = appShellDir(app, options, request);
    if (shell !== undefined) return reply.sendFile('index.html', shell);
    return reply.code(404).send({ error: 'not_found' });
  });

  const staffAccess = staffAccessFor(app, options, deps, errorReport);
  const { operatorSessions, beforeAccessCheck } = sessionsFor(app, options, deps, staffAccess);
  const securityHeaders = securityHeadersOptions(options, staffAccess);
  app.register(securityHeadersPlugin, securityHeaders);
  app.register(authPlugin, authPluginOptions(deps, staffAccess, beforeAccessCheck));

  registerStaticApps(app, options);
  const liveLines = registerLiveLines(app, options.live, errorReport);

  // Ein Star-Drucker fragt beim Start an der Wurzel nach Einstellungen vom Server. fluvo liefert keine; ohne diese
  // Route bekaeme er mit ausgelieferter App den SPA-Rueckfall (index.html) und laese HTML als Einstellungen.
  app.get('/cloudprnt-setting.json', async (_request, reply) =>
    reply.code(404).send({ error: 'not_found' }),
  );

  app.register(
    async (api) => {
      registerApiRoutes(api, options, {
        deps,
        throttles,
        errorReport,
        liveLines,
        allowedOrigins: securityHeaders.allowedOrigins,
        staffAccess,
        beforeAccessCheck,
      });
      registerOperatorRoutes(api, options, deps, errorReport, staffAccess, operatorSessions);
      registerStaffAccessRedeem(api, staffAccess, deps, errorReport, beforeAccessCheck);
      registerStaffAccessEnd(api, staffAccess, deps, beforeAccessCheck);
    },
    { prefix: API_PREFIX },
  );

  registerBackgroundLoops(app, deps, options, errorReport);
  registerStaffAccessSweepLoop(app, deps, staffAccess, operatorSessions);

  return app;
}
