import { NO_ROUTE } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { API_PREFIX } from '../api-prefix.js';
import type { ApiDeps } from '../deps.js';
import type { Ticker } from '../pass-loop.js';
import type { ErrorReportPoint } from '../error-report/point.js';
import { reportUnexpected } from '../error-report/register.js';
import type { AuthPluginOptions } from '../plugins/auth.js';
import { collectOperatorPermissions } from '../plugins/operator-permissions.js';
import { pairedAccessAudit, writeRestaurantAccessLog } from '../restaurant-access-log.js';
import type { AuthRoutesOptions } from '../routes/auth.js';
import type { SessionRoutesOptions } from '../routes/session.js';
import {
  DEFAULT_STAFF_ACCESS_END_IP_THROTTLE,
  DEFAULT_STAFF_ACCESS_REDEEM_IP_THROTTLE,
} from '../throttle-defaults.js';
import { createIpThrottle, type IpThrottleConfig } from '../throttle.js';
import { createStaffAccessEndWriter, type StaffAccessAuditWrite } from './access-audit.js';
import { guardBeforeAccessCheck, type BeforeAccessCheck } from './before-access-check.js';
import { createStaffAccessEnding, type StaffAccessEnding } from './end-of-access.js';
import { staffAccessEndRoute } from './end-route.js';
import { createLeaveStaffAccess } from './leave-access.js';
import { liveStaffAccess } from './live-access.js';
import {
  createForbiddenOriginWarning,
  type ForbiddenOriginWarning,
  STAFF_ACCESS_PREFIX,
  STAFF_ACCESS_REDEEM_PATH,
  staffAccessRedeemRoute,
} from './redeem-route.js';
import { createStaffAccessStore, type StaffAccessStore } from './session-store.js';
import { shutDownStaffAccess } from './shutdown-end.js';
import { createStaffAccessSweepLoop, DEFAULT_STAFF_ACCESS_CLOSE_TIMEOUT_MS } from './sweep-loop.js';

export interface StaffAccessSweepOptions {
  readonly ticker?: Ticker;
  readonly intervalMs?: number;
  // Frist beim Herunterfahren fuer Halt des Takts und Schreiben der Enden zusammen; Vorgabe 2000.
  readonly closeTimeoutMs?: number;
}

export interface StaffAccessOptions {
  // Adresse der Restaurant-App aus Sicht des Browsers (Schema, Name, Port): Ziel des Formulars mit dem Ticket.
  readonly restaurantOrigin: string;
  // Speicher fuer Tickets und Zugriffs-Sitzungen; ohne Angabe baut die App einen. Tests reichen ihn herein, um
  // Tickets anzulegen.
  readonly store?: StaffAccessStore;
  // Drossel des Einloese-Wegs je Quell-Adresse; ohne Angabe `DEFAULT_STAFF_ACCESS_REDEEM_IP_THROTTLE`.
  readonly redeemIpThrottle?: IpThrottleConfig;
  // Drossel von „Zugriff beenden“ je Quell-Adresse; ohne Angabe `DEFAULT_STAFF_ACCESS_END_IP_THROTTLE`.
  readonly endIpThrottle?: IpThrottleConfig;
  // Ersetzt das Schreiben von Beginn und Ende in beide Protokolle, das des Betreibers und das Event-Log des
  // Restaurants (ADR 0075 Punkt 4); nur fuer Tests ohne Datenbank. Ohne Angabe schreibt der Betreiber-Ordner als
  // `fluvo_operator` und danach der Restaurant-Weg unter `withTenant`.
  readonly audit?: StaffAccessAuditWrite;
  // Aufraeum-Takt der abgelaufenen Zugriffs-Sitzungen. Er gehoert zum Schalter und laeuft immer, wenn der Zugriff an
  // ist; ohne Angabe mit `DEFAULT_STAFF_ACCESS_SWEEP_INTERVAL_MS`.
  readonly sweep?: StaffAccessSweepOptions;
}

// Der Speicher der Betreiber-Sitzungen, soweit der Zugriff ihn braucht.
export interface SweptOperatorSessions {
  sweep(now: Date): void;
}

// Was der Betreiber-Ordner beitraegt. Es kommt als Funktion von der Einhaengestelle `app.ts`: Dieser Ordner importiert
// keinen Betreiber-Code.
export interface StaffAccessOperatorSide {
  readonly checkAccount: (accountId: string, credentialsMark: string) => Promise<boolean>;
  readonly writeAudit: StaffAccessAuditWrite;
  readonly origin: string;
}

export const STAFF_ACCESS_REDEEM_URL_PATH = `${API_PREFIX}${STAFF_ACCESS_PREFIX}${STAFF_ACCESS_REDEEM_PATH}`;

// Ein abgelaufener Zugriff soll spaetestens nach einer Minute als beendet im Betreiber-Protokoll stehen. Der Durchlauf
// sieht nur den Arbeitsspeicher an und kostet nichts, solange nichts abgelaufen ist.
const DEFAULT_STAFF_ACCESS_SWEEP_INTERVAL_MS = 30_000;

// Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Nachtrag 2026-12-14 Punkt 5): Ein Speicher fuer
// Einloese-Weg, Sitzungs-Hook, Aufraeum-Takt und das Ende der Betreiber-Sitzung. Kontopruefung und Schreiben ins
// Betreiber-Protokoll stammen aus dem Betreiber-Ordner; `app.ts` reicht sie als Funktionen herein. Hook, Speicher und
// Takt importieren keinen Betreiber-Code. Wer eine Sitzung aus dem Speicher nimmt, reicht sie an `ending`; weil der
// Speicher jede nur einmal herausgibt, steht jedes Ende genau einmal im Protokoll.
export interface StaffAccessWiring {
  readonly store: StaffAccessStore;
  readonly audit: StaffAccessAuditWrite;
  readonly ending: StaffAccessEnding;
  readonly checkAccount: StaffAccessOperatorSide['checkAccount'];
  readonly report: ErrorReportPoint;
  readonly sweep: StaffAccessSweepOptions;
  readonly operatorOrigin: string;
  readonly restaurantOrigin: string;
  readonly redeemIpThrottle: IpThrottleConfig;
  readonly endIpThrottle: IpThrottleConfig;
  readonly warnForbiddenOrigin: ForbiddenOriginWarning;
}

export function wireStaffAccess(
  app: FastifyInstance,
  customerAccess: StaffAccessOptions,
  operator: StaffAccessOperatorSide,
  deps: ApiDeps,
  errorReport: ErrorReportPoint,
): StaffAccessWiring {
  const store =
    customerAccess.store ??
    createStaffAccessStore({ randomBytes: (size) => deps.randomBytes(size) });
  const audit =
    customerAccess.audit ?? pairedAccessAudit(operator.writeAudit, writeRestaurantAccessLog);
  const recordEnd = createStaffAccessEndWriter({
    write: audit,
    log: app.log,
    // Vom Fehler liest der Meldepunkt nur den SQLSTATE; die Art ist fest, das Konto bleibt draussen.
    onFailure: (error, access) => {
      errorReport.server('server.operator_audit_failed', error, {
        route: NO_ROUTE,
        tenantId: access.tenantId,
        errorType: 'customer_access_ended',
      });
    },
  });
  // Eine Senke: Sie schreibt das Ende ins Betreiber-Protokoll und ins Protokoll des Restaurants.
  const ending = createStaffAccessEnding({ sinks: [recordEnd], log: app.log, report: errorReport });
  return {
    store,
    audit,
    ending,
    checkAccount: operator.checkAccount,
    report: errorReport,
    sweep: customerAccess.sweep ?? {},
    operatorOrigin: operator.origin,
    restaurantOrigin: customerAccess.restaurantOrigin,
    redeemIpThrottle: customerAccess.redeemIpThrottle ?? DEFAULT_STAFF_ACCESS_REDEEM_IP_THROTTLE,
    endIpThrottle: customerAccess.endIpThrottle ?? DEFAULT_STAFF_ACCESS_END_IP_THROTTLE,
    warnForbiddenOrigin: createForbiddenOriginWarning(() => deps.now()),
  };
}

// Vor jeder Pruefung eines Zugriffs (Einloesen, Anfrage im Zugriff, Beenden) raeumt die App die abgelaufenen
// Betreiber-Sitzungen weg; deren Ende nimmt Zugriff und offenes Ticket des Kontos aus dem Speicher
// (`operatorSessionsFor`). So ueberlebt kein Zugriff eine still abgelaufene Betreiber-Sitzung bis zum naechsten Takt,
// und kein Ticket wird danach noch eingeloest. Die Kopplung je Konto steht allein hier und im Rueckruf des
// Sitzungsspeichers in `app.ts`; die Aufrufstellen kennen nur den Schritt. Das Aufraeumen beruehrt keine lebende
// Sitzung: Der Zugriff haelt die Betreiber-Sitzung nicht wach.
export function beforeAccessCheckFor(
  app: FastifyInstance,
  staffAccess: StaffAccessWiring | undefined,
  operatorSessions: SweptOperatorSessions | undefined,
): BeforeAccessCheck | undefined {
  if (staffAccess === undefined || operatorSessions === undefined) return undefined;
  return guardBeforeAccessCheck({
    step: (now) => operatorSessions.sweep(now),
    log: app.log,
    report: staffAccess.report,
  });
}

// Der Sitzungs-Hook liest das Zugriffs-Cookie nur, wenn der Zugriff an ist.
export function authPluginOptions(
  deps: ApiDeps,
  staffAccess: StaffAccessWiring | undefined,
  beforeAccessCheck: BeforeAccessCheck | undefined,
): AuthPluginOptions {
  if (staffAccess === undefined) return { now: deps.now };
  return {
    now: deps.now,
    resolveStaffAccess: liveStaffAccess({
      store: staffAccess.store,
      checkAccount: staffAccess.checkAccount,
      recordEnd: staffAccess.ending.recorderFor('account_invalid'),
      now: () => deps.now(),
      ...(beforeAccessCheck === undefined ? {} : { beforeAccessCheck }),
    }),
  };
}

// Die Sitzungsabfrage nennt dem Betreiber im Zugriff den Rueckweg in den Betreiber-Bereich und was er aendern darf;
// dafuer braucht sie dessen Herkunft und die Befugnisse der Routen, nur wenn der Zugriff an ist. Vor den Routen aufrufen.
export function sessionRoutesOptions(
  app: FastifyInstance,
  deps: ApiDeps,
  staffAccess: StaffAccessWiring | undefined,
): SessionRoutesOptions {
  return {
    deps,
    ...(staffAccess === undefined
      ? {}
      : {
          operatorOrigin: staffAccess.operatorOrigin,
          operatorPermissions: collectOperatorPermissions(app),
        }),
  };
}

// Einloese-Weg der Zugriffs-Sitzung unter dem Restaurant-Namen, nur wenn der Zugriff an ist. Nicht unter
// `/api/operator`: Den Pfad faengt auf dem Restaurant-Namen schon der Tuersteher ab (ADR 0075 Punkt 1).
export function registerStaffAccessRedeem(
  api: FastifyInstance,
  staffAccess: StaffAccessWiring | undefined,
  deps: ApiDeps,
  errorReport: ErrorReportPoint,
  beforeAccessCheck: BeforeAccessCheck | undefined,
): void {
  if (staffAccess === undefined) return;
  api.register(staffAccessRedeemRoute, {
    ...(beforeAccessCheck === undefined ? {} : { beforeAccessCheck }),
    prefix: STAFF_ACCESS_PREFIX,
    store: staffAccess.store,
    operatorOrigin: staffAccess.operatorOrigin,
    throttle: createIpThrottle(staffAccess.redeemIpThrottle),
    now: () => deps.now(),
    warnForbiddenOrigin: staffAccess.warnForbiddenOrigin,
    audit: staffAccess.audit,
    ending: staffAccess.ending,
    // Dieselbe Meldung wie auf dem Fehlerweg der App, damit eine Navigation keine Stoerung verschluckt.
    reportFailure: (request, error) => reportUnexpected(errorReport, request, error),
    // Jeder Beginn geht an den Waechter (ADR 0075 Punkt 6). Das Restaurant steht nur in der Logzeile des Meldepunkts,
    // der Waechter-Melder laesst es aus der Nachricht; das Konto kennt die Meldung nicht.
    onStarted: ({ tenantId }) => {
      errorReport.server('server.operator_customer_access_started', undefined, {
        route: NO_ROUTE,
        tenantId,
        errorType: 'customer_access_started',
      });
    },
  });
}

// Ist der Zugriff an, beendet das An- und Abmelden einer Person einen, der im selben Browser noch laeuft.
export function authRoutesOptions(
  signIn: AuthRoutesOptions,
  staffAccess: StaffAccessWiring | undefined,
  beforeAccessCheck: BeforeAccessCheck | undefined,
): AuthRoutesOptions {
  if (staffAccess === undefined) return signIn;
  return {
    ...signIn,
    leaveStaffAccess: createLeaveStaffAccess({
      store: staffAccess.store,
      ending: staffAccess.ending,
      now: () => signIn.deps.now(),
      ...(beforeAccessCheck === undefined ? {} : { beforeAccessCheck }),
    }),
  };
}

// „Zugriff beenden“ unter dem Restaurant-Namen, nur wenn der Zugriff an ist; eigener Kontext, damit die Haken und der
// Formular-Parser des Einloese-Wegs hier nicht gelten.
export function registerStaffAccessEnd(
  api: FastifyInstance,
  staffAccess: StaffAccessWiring | undefined,
  deps: ApiDeps,
  beforeAccessCheck: BeforeAccessCheck | undefined,
): void {
  if (staffAccess === undefined) return;
  api.register(staffAccessEndRoute, {
    ...(beforeAccessCheck === undefined ? {} : { beforeAccessCheck }),
    prefix: STAFF_ACCESS_PREFIX,
    store: staffAccess.store,
    ending: staffAccess.ending,
    throttle: createIpThrottle(staffAccess.endIpThrottle),
    now: () => deps.now(),
  });
}

// Startet mit `ready` und endet mit `close` wie der Verteiler; die Uhr ist die der App. Nur wenn der Zugriff an ist.
export function registerStaffAccessSweepLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  staffAccess: StaffAccessWiring | undefined,
  operatorSessions: SweptOperatorSessions | undefined,
): void {
  if (staffAccess === undefined) return;
  const { ticker, closeTimeoutMs } = staffAccess.sweep;
  const loop = createStaffAccessSweepLoop({
    intervalMs: staffAccess.sweep.intervalMs ?? DEFAULT_STAFF_ACCESS_SWEEP_INTERVAL_MS,
    store: staffAccess.store,
    now: () => deps.now(),
    ending: staffAccess.ending,
    checkAccount: staffAccess.checkAccount,
    log: app.log,
    report: staffAccess.report,
    ...(ticker === undefined ? {} : { ticker }),
    // Abgelaufene Betreiber-Sitzungen enden auch ohne Anfrage, und mit ihnen der Zugriff ihres Kontos.
    ...(operatorSessions === undefined
      ? {}
      : { beforePass: (now: Date) => operatorSessions.sweep(now) }),
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  // `preClose` statt `onClose`: Die Enden stehen im Protokoll, bevor auf laufende Anfragen gewartet wird und die
  // uebrigen Schleifen anhalten; die Datenbank ist dann noch erreichbar, der Meldeweg sendet erst danach.
  app.addHook('preClose', async () => {
    await shutDownStaffAccess({
      loop,
      store: staffAccess.store,
      ending: staffAccess.ending,
      log: app.log,
      report: staffAccess.report,
      timeoutMs: closeTimeoutMs ?? DEFAULT_STAFF_ACCESS_CLOSE_TIMEOUT_MS,
    });
  });
}
