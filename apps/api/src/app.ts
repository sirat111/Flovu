import fastifyStatic from '@fastify/static';
import {
  ORDER_LIST_LIMIT,
  runDispatchPass,
  runOrderQuoteCleanup,
  runRetentionPass,
  runTimerPass,
  type EventRegistry,
} from '@fluvo/core';
import { setDatabaseErrorLog } from '@fluvo/db';
import { starCloudPrnt, type PrintProvider } from '@fluvo/module-printing';
import {
  NO_ROUTE,
  STAFF_ACCESS_PAGE_PATHS,
  UNMATCHED_ROUTE,
  type ErrorReporter,
  type ServerErrorKind,
} from '@fluvo/schemas';
import {
  fastify,
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { createServer as createHttpsServer } from 'node:https';
import { defaultDeps, type ApiDeps } from './deps.js';
import { createDispatchLoop, type Ticker } from './dispatch-loop.js';
import { InvalidReplyError } from './http-result.js';
import { createQuoteCleanupLoop } from './quote-cleanup-loop.js';
import { createRetentionLoop } from './retention-loop.js';
import { createPrintWatchLoop } from './print-watch-loop.js';
import { createTimerLoop, type TimerOptions } from './timer-loop.js';
import { runPrintWatchPass } from './print-watch-pass.js';
import { createLogReporter } from './error-report/log-reporter.js';
import {
  createErrorReportPoint,
  type ErrorReportPoint,
  type ServerErrorContext,
} from './error-report/point.js';
import {
  fastifyChildLoggerFactory,
  hardenLogger,
  loggerOptions,
  type LogTarget,
} from './logger.js';
import { registerLiveLines, type LiveOptions } from './live-signals.js';
import type { KeyConflictWatchConfig } from './key-conflict-watch.js';
import { createModuleRegistry } from './modules.js';
import {
  createHostGate,
  createProxyGate,
  frameworkErrors,
  proxyTrust,
  type ProxyGate,
  type ProxyWarningReport,
} from './proxy.js';
import {
  AREA_CONSTRAINT,
  areaConstraint,
  createOperatorHostSplit,
  isApiPath,
  isOperatorHost,
  pathOf,
  type Area,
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
import { authPlugin, type AuthPluginOptions } from './plugins/auth.js';
import { collectOperatorPermissions } from './plugins/operator-permissions.js';
import {
  corsOriginsFromEnv,
  securityHeadersPlugin,
  type SecurityHeadersOptions,
} from './plugins/security-headers.js';
import { nullMailProvider } from './mail/null-mail-provider.js';
import { pairedAccessAudit, writeRestaurantAccessLog } from './restaurant-access-log.js';
import { authRoutes, type AuthRoutesOptions } from './routes/auth.js';
import { businessDayRoutes } from './routes/business-days.js';
import { clientErrorRoutes } from './routes/client-errors.js';
import { cloudPrntRoutes } from './routes/cloudprnt.js';
import { invitationRoutes } from './routes/invitations.js';
import { deliveryRoutes } from './routes/delivery.js';
import { healthRoutes } from './routes/health.js';
import { menuRoutes } from './routes/menu.js';
import { orderRoutes } from './routes/orders.js';
import { orderChangedBonRoutes } from './routes/order-changed-bon.js';
import { orderReprintRoutes } from './routes/order-reprint.js';
import { orderReprintDecisionRoutes } from './routes/order-reprint-decision.js';
import { printingStatusRoutes } from './routes/printing-status.js';
import { callbackTicketRoutes } from './routes/callback-tickets.js';
import { LIVE_STREAM_ROUTE, liveRoutes } from './routes/live.js';
import { customerRoutes } from './routes/customers.js';
import { privacyRoutes } from './routes/privacy.js';
import { menuItemRoutes } from './routes/menu-items.js';
import { ownerMenuRoutes } from './routes/owner-menu.js';
import { ownerDeliveryZoneRoutes } from './routes/owner-delivery-zones.js';
import { ownerOfferRoutes } from './routes/owner-offers.js';
import { ownerTenantProfileRoutes } from './routes/owner-tenant-profile.js';
import { ownerRetentionRoutes } from './routes/owner-retention.js';
import { aiIntakeRoutes } from './routes/ai-intake.js';
import { ownerTransferPhoneRoutes } from './routes/owner-transfer-phone.js';
import { incompleteOrderRoutes } from './routes/incomplete-orders.js';
import { ownerLogRoutes } from './routes/owner-log.js';
import { ownerOpeningHoursRoutes } from './routes/owner-opening-hours.js';
import { sessionRoutes, type SessionRoutesOptions } from './routes/session.js';
import { staffAdminRoutes } from './routes/staff-admin.js';
import {
  DEFAULT_VOICE_IP_THROTTLE,
  DEFAULT_VOICE_TENANT_THROTTLE,
  voiceRetellRoutes,
  type VoiceOptions,
  type VoiceRetellRoutesOptions,
} from './routes/voice-retell.js';
import {
  createVoiceProviderWatch,
  type VoiceProviderWatchSettings,
} from './voice-provider-watch.js';
import type { ThrottleProfile } from './server-env.js';
import {
  createStaffAccessEndWriter,
  type StaffAccessAuditWrite,
} from './staff-access/access-audit.js';
import {
  guardBeforeAccessCheck,
  type BeforeAccessCheck,
} from './staff-access/before-access-check.js';
import { createStaffAccessEnding, type StaffAccessEnding } from './staff-access/end-of-access.js';
import { staffAccessEndRoute } from './staff-access/end-route.js';
import { createLeaveStaffAccess } from './staff-access/leave-access.js';
import { liveStaffAccess } from './staff-access/live-access.js';
import { createOperatorSessionGoneEnd } from './staff-access/operator-session-gone.js';
import {
  createForbiddenOriginWarning,
  type ForbiddenOriginWarning,
  STAFF_ACCESS_PREFIX,
  STAFF_ACCESS_REDEEM_PATH,
  staffAccessRedeemRoute,
} from './staff-access/redeem-route.js';
import { createStaffAccessStore, type StaffAccessStore } from './staff-access/session-store.js';
import { shutDownStaffAccess } from './staff-access/shutdown-end.js';
import {
  createStaffAccessSweepLoop,
  DEFAULT_STAFF_ACCESS_CLOSE_TIMEOUT_MS,
} from './staff-access/sweep-loop.js';
import {
  createIpThrottle,
  createKeyedThrottle,
  createThrottle,
  createWindowGate,
  DEFAULT_KEYED_TENANT_LIMIT,
  ipThrottlePreHandler,
  type IpThrottleConfig,
  type KeyedThrottleConfig,
  type ThrottleConfig,
} from './throttle.js';

// Baut die App ohne zu lauschen, damit Tests ueber inject() ohne Netz laufen. Der Logger ist nur an,
// wenn ein Ziel hereingereicht wird; seine Serializer lassen keine Personendaten durch (logger.ts).
// Fehlerantworten tragen nie etwas aus dem Request, damit keine Personendaten zurueckgespiegelt werden.
function clientError(
  error: unknown,
): { readonly status: number; readonly code: string } | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if (!('statusCode' in error) || typeof error.statusCode !== 'number') return undefined;
  if (error.statusCode < 400 || error.statusCode >= 500) return undefined;
  const code = 'code' in error && typeof error.code === 'string' ? error.code : 'unknown';
  return { status: error.statusCode, code };
}

// Takt des Outbox-Verteilers (ADR 0056 Punkt 2). `listTenants` ersetzen Tests und die Vorfuehrung; ohne Angabe gilt
// der Rundblick ueber alle Tenants. Die Module kommen aus dem Modulverzeichnis der App.
export interface DispatchOptions {
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

// Takt der Loeschfrist (ADR 0066 Abschnitt 6). `listTenants` ersetzen Tests; ohne Angabe gilt der Rundblick ueber alle
// Restaurants.
export interface RetentionOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

// Aufraeum-Takt der Angebote (ADR 0070, Abschnitt „Loeschweg“). `listTenants` ersetzen Tests; ohne Angabe gilt der
// Rundblick ueber alle Restaurants.
export interface QuoteCleanupOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

// Waechter-Takt des Drucks. `listTenants` ersetzen Tests; ohne Angabe gilt der Rundblick ueber alle Restaurants.
export interface PrintWatchOptions {
  readonly initialDelayMs: number;
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly listTenants?: () => Promise<readonly string[]>;
}

export interface BuildAppOptions {
  readonly deps?: ApiDeps;
  readonly corsOrigins?: ReadonlySet<string>;
  // Ordner der gebauten Staff-App; gesetzt liefert der Server sie same-origin aus (ADR 0035 Punkt 2).
  readonly staticDir?: string;
  readonly log?: LogTarget;
  readonly tls?: { readonly key: Buffer; readonly cert: Buffer };
  // `NODE_ENV` aus der beim Start geprueften Umgebung; in `production` erwartet der Betreiber-Bereich immer `https`.
  readonly nodeEnv?: string;
  // Betriebsart hinter dem Tuersteher (ADR 0061): seine eine Adresse. Gesetzt glaubt die App die
  // Absender-Angabe nur von ihm und nimmt sonst nur Loopback an; ohne Angabe wie bisher.
  readonly trustedProxy?: string;
  // Rechnername hinter dem Tuersteher: gesetzt beantwortet die App nur Anfragen, deren rohe `Host`-Kopfzeile
  // ihm entspricht (ausser der Sonde ueber Loopback). Der Server setzt ihn genau mit `trustedProxy`.
  readonly publicHost?: string;
  // Drossel fuer die oeffentlichen Anmelde-Lesewege (ADR 0036 D2). Ohne Angabe gilt der Standard unten.
  readonly throttle?: ThrottleConfig;
  // Stufe je Quell-IP vor dieser Drossel, ohne globalen Deckel. Ohne Angabe gilt der Standard unten.
  readonly signInIpThrottle?: IpThrottleConfig;
  // Drossel abgelehnter Betreiber-Schluessel je Quell-IP. Ohne Angabe gilt der Standard unten.
  readonly operatorKeyThrottle?: IpThrottleConfig;
  // Drossel der Rufnummern-Suche (ADR 0036 D2). Ohne Angabe gilt der Standard unten.
  readonly searchThrottle?: KeyedThrottleConfig;
  // Drossel der Suche nach einem gemerkten Kunden, eigene Instanz neben der Rufnummern-Suche.
  readonly customerSearchThrottle?: KeyedThrottleConfig;
  // Drossel von Auskunft und Loeschung des Inhabers, eigene strenge Instanz. Ohne Angabe gilt der Standard unten.
  readonly privacyThrottle?: KeyedThrottleConfig;
  // Drossel der Bestell-Vorschau, eigene Instanz neben der Suche. Ohne Angabe gilt der Standard unten.
  readonly previewThrottle?: KeyedThrottleConfig;
  // Drossel des Stands für den Internetausfall; ohne Angabe `DEFAULT_OUTAGE_SNAPSHOT_THROTTLE`.
  readonly outageSnapshotThrottle?: KeyedThrottleConfig;
  // Drosseln von „Ändern“ und „Notiz“, je eine eigene Instanz; ohne Angabe `DEFAULT_ORDER_WRITE_THROTTLE`.
  readonly amendThrottle?: KeyedThrottleConfig;
  readonly noteThrottle?: KeyedThrottleConfig;
  // Drossel des Nachdrucks, eigene Instanz neben „Ändern“ und „Notiz“; ohne Angabe `DEFAULT_ORDER_WRITE_THROTTLE`.
  readonly reprintThrottle?: KeyedThrottleConfig;
  // Drossel des geänderten Bons, eigene Instanz neben dem Nachdruck; ohne Angabe `DEFAULT_ORDER_WRITE_THROTTLE`.
  readonly changedBonThrottle?: KeyedThrottleConfig;
  // Drossel der Wahl aus dem Pflicht-Hinweis, eigene Instanz; ohne Angabe `DEFAULT_ORDER_WRITE_THROTTLE`.
  readonly reprintDecisionThrottle?: KeyedThrottleConfig;
  // Drossel der Artikelsuche, eigene Instanz neben Rufnummernsuche und Vorschau. Ohne Angabe gilt der
  // Standard unten.
  readonly menuSearchThrottle?: KeyedThrottleConfig;
  // Drossel der Strassensuche, eigene Instanz. Ohne Angabe gilt der Standard unten.
  readonly streetSearchThrottle?: KeyedThrottleConfig;
  // Drossel der Lesewege der Uebersicht (Liste, Detail, Verlauf) und der Stammdaten (Karte, Orte), je ein Topf
  // fuer seine Wege (ADR 0061 Punkt 8). Ohne Angabe gelten die Standards unten.
  readonly orderReadThrottle?: KeyedThrottleConfig;
  readonly masterDataThrottle?: KeyedThrottleConfig;
  // Drossel der Zutatenpflege des Inhabers, eigene Instanz. Ohne Angabe gilt der Standard unten.
  readonly ownerMenuThrottle?: KeyedThrottleConfig;
  // Drossel von Lesen und Einschalten der KI-Annahme, eigene Instanz. Ohne Angabe gilt der Standard unten.
  readonly aiIntakeThrottle?: KeyedThrottleConfig;
  // Drossel nur des Ausschaltens der KI-Annahme, eigene Instanz. Ohne Angabe gilt der Standard unten.
  readonly aiIntakeOffThrottle?: KeyedThrottleConfig;
  // Drossel der oeffentlichen Erreichbarkeitspruefung je IP, eigene Instanz, ohne globalen Deckel. Ohne
  // Angabe gilt der Standard unten.
  readonly healthThrottle?: HealthThrottleConfig;
  // Drosseln der CloudPRNT-Route (ADR 0058): je Quell-IP fuer Abfrage/Abholen und eigens fuer die Bestaetigung,
  // Sperre je Paar aus Quelle und Geraete-ID und Deckel je Quelle auf abgelehnte Ausweise, je Drucker und Restaurant
  // fuer Abfrage/Abholen und eigens fuer die Bestaetigung. Ohne Angabe gelten die Standards unten.
  readonly cloudPrntIpThrottle?: IpThrottleConfig;
  readonly cloudPrntConfirmIpThrottle?: IpThrottleConfig;
  readonly cloudPrntRejectedPairThrottle?: IpThrottleConfig;
  readonly cloudPrntRejectedThrottle?: IpThrottleConfig;
  readonly cloudPrntDeviceThrottle?: KeyedThrottleConfig;
  readonly cloudPrntConfirmDeviceThrottle?: KeyedThrottleConfig;
  // Adapter des Druckers (Regel 10). Ohne Angabe Star CloudPRNT.
  readonly printProvider?: PrintProvider;
  // Pflege-Hinweise je Tenant und Leseweg (Karte, Orte), je einmal geloggt. Ohne Angabe 200.
  readonly maintenanceNotesPerTenant?: number;
  // Ab wann ein wiederkehrender Schluessel-Konflikt der Angebotspflege gemeldet wird; ohne Angabe der Standard der Route.
  readonly offerKeyConflictWatch?: KeyConflictWatchConfig;
  // Obergrenze der Bestelllisten. Ohne Angabe gilt die des Kerns.
  readonly orderListLimit?: number;
  // Ohne Angabe laeuft kein Verteiler-Takt: inject()-Tests ziehen keine Hintergrund-Schleife mit.
  readonly dispatch?: DispatchOptions;
  // Ohne Angabe laeuft keine Loeschfrist-Durchsicht, aus demselben Grund.
  readonly retention?: RetentionOptions;
  // Ohne Angabe laeuft kein Aufraeum-Takt der Angebote, aus demselben Grund.
  readonly quoteCleanup?: QuoteCleanupOptions;
  // Ohne Angabe laeuft kein Waechter-Takt des Drucks, aus demselben Grund.
  readonly printWatch?: PrintWatchOptions;
  // Ohne Angabe laeuft kein Waechter ueber den Telefon-Anbieter, aus demselben Grund.
  readonly voiceProviderWatch?: VoiceProviderWatchSettings;
  // Live-Meldung (ADR 0076). Ohne Angabe lauscht niemand, und die offene Leitung antwortet 503, aus demselben Grund.
  readonly live?: LiveOptions;
  // Takte der Module (ADR 0056 Punkt 5). Ohne Angabe laeuft keiner, aus demselben Grund.
  readonly timers?: TimerOptions;
  // Das eine Modulverzeichnis fuer Verteiler und Takte. Ohne Angabe die Module des Servers ohne Abgleich-Takt der
  // Telefon-KI, mit dem Meldeweg und der Uhr der App, gebaut nur, wenn eine der beiden Schleifen laeuft.
  readonly registry?: EventRegistry;
  // Anschlussstelle des Meldewegs (ADR 0060), gebaut am Logger der App. Ohne Angabe „nur Protokoll“.
  readonly errorReporter?: (log: FastifyBaseLogger) => ReportingOutlet;
  // Build-Kennung des Servers und die vorige; nur diese Fassungen nimmt der Meldeweg von Geraeten an.
  readonly appVersion?: { readonly current: string; readonly previous?: string };
  // Drossel der Fehlermeldungen der Tablet-App, zaehlt Meldungen. Ohne Angabe gilt der Standard unten.
  readonly clientErrorThrottle?: KeyedThrottleConfig;
  // Eingaenge der Telefon-KI von Retell; ohne Angabe abgeschaltet (404).
  readonly voice?: VoiceOptions;
  // Drosseln dieser Eingaenge: je Quell-IP fuer beide, je Anruf und Restaurant fuer die Funktionsaufrufe. Ohne Angabe
  // gelten die Standards unten.
  readonly voiceIpThrottle?: IpThrottleConfig;
  readonly voiceTenantThrottle?: KeyedThrottleConfig;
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

export interface OperatorCustomerAccessOptions {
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
  // Ersetzt das Schreiben der Anfrage nach einem Zugriff ins Betreiber-Protokoll; nur fuer Tests.
  readonly recordRequest?: CustomerAccessOptions['recordRequest'];
  // Aufraeum-Takt der abgelaufenen Zugriffs-Sitzungen. Er gehoert zum Schalter und laeuft immer, wenn der Zugriff an
  // ist; ohne Angabe mit `DEFAULT_STAFF_ACCESS_SWEEP_INTERVAL_MS`.
  readonly sweep?: StaffAccessSweepOptions;
}

export interface StaffAccessSweepOptions {
  readonly ticker?: Ticker;
  readonly intervalMs?: number;
  // Frist beim Herunterfahren fuer Halt des Takts und Schreiben der Enden zusammen; Vorgabe 2000.
  readonly closeTimeoutMs?: number;
}

// Eine Anschlussstelle mit Buendelung braucht einen Takt fuer faellige Sammelnachrichten und wartet beim
// Herunterfahren auf laufende Sendungen: mit `close` in eigener Frist, sonst mit einem letzten `flush` und `idle`.
export type ReportingOutlet = ErrorReporter & {
  readonly flush?: () => void;
  readonly idle?: () => Promise<void>;
  readonly close?: () => Promise<void>;
};

declare module 'fastify' {
  interface FastifyInstance {
    // Meldepunkt fuer Fehler ausserhalb einer Route (Prozess, Pool, Ereignis-Weg).
    errorReport: ErrorReportPoint;
  }
}

export const API_PREFIX = '/api';

// Standard-Drossel (ein Serverprozess, ADR 0035): grosszuegig genug fuer legitime Anmeldefolgen am
// selben Geraet, aber ein Deckel gegen automatisiertes Raten. Der globale Deckel und die
// Schluessel-Obergrenze begrenzen den Speicher (ADR 0036 D2).
const DEFAULT_THROTTLE: ThrottleConfig = {
  limit: 60,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard der Stufe je Quell-IP vor der Anmelde-Drossel: 120 je Minute und Adresse fuer Anmeldung,
// Personenliste und Einloesen zusammen. Ein Tablet meldet sich selten an, und selbst mehrere hinter einer
// Adresse bleiben weit darunter; eine einzelne flutende Quelle belegt so hoechstens 120 der 6.000 Plaetze
// des geteilten Deckels oben. Kein Deckel ueber alle Adressen — den Speicher begrenzt die
// Schluessel-Obergrenze.
//
// Die Quell-IP ist im LAN-Betrieb die des Sockets, hinter dem Tuersteher die echte Absender-Adresse aus
// dessen Angabe (ADR 0061); die Bremse am Netzrand ergaenzt diese Stufe, sie ersetzt sie nicht.
const DEFAULT_SIGN_IN_IP_THROTTLE: IpThrottleConfig = {
  limit: 120,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Standard-Drossel abgelehnter Betreiber-Schluessel: 10 Ablehnungen je Minute und Adresse. Ein Mensch
// vertippt sich seltener; wer durchprobiert, wird gebremst. Der richtige Schluessel zaehlt nie mit.
const DEFAULT_OPERATOR_KEY_THROTTLE: IpThrottleConfig = {
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Standard-Drossel des Einloese-Wegs der Zugriffs-Sitzung: 10 je Minute und Adresse. Der Betreiber loest je Besuch
// eines Restaurants ein Ticket ein; ein Ticket hat 256 Bit und gilt eine Minute, die Drossel haelt nur Last fern.
const DEFAULT_STAFF_ACCESS_REDEEM_IP_THROTTLE: IpThrottleConfig = {
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Standard-Drossel von „Zugriff beenden“: 60 je Minute und Adresse. Der Weg laeuft ohne Sitzungs-Hook und ist damit
// oeffentlich. Ein Mensch beendet seinen Zugriff einmal je Besuch, auch mehrere Geraete hinter einer Adresse bleiben weit
// darunter; die Drossel haelt nur Last fern.
const DEFAULT_STAFF_ACCESS_END_IP_THROTTLE: IpThrottleConfig = {
  limit: 60,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Ein abgelaufener Zugriff soll spaetestens nach einer Minute als beendet im Betreiber-Protokoll stehen. Der Durchlauf
// sieht nur den Arbeitsspeicher an und kostet nichts, solange nichts abgelaufen ist.
const DEFAULT_STAFF_ACCESS_SWEEP_INTERVAL_MS = 30_000;

// Standard-Drossel der Rufnummern-Suche (ADR 0036 D2): 30 je Minute und Geraet reichen fuer eine
// Annahme, die beim Tippen sucht (die App entprellt), bremsen aber das Abfragen der Tagesmenge Ziffer
// fuer Ziffer. 300 je Tenant lassen zehn Geraete eines Restaurants voll suchen, ohne dass eines alle
// anderen Restaurants ausbremst. Schluessel- und globaler Deckel wie bei der Anmelde-Drossel: sie
// begrenzen den Speicher eines Prozesses (ADR 0035, eine Instanz), nicht den einzelnen Nutzer.
const DEFAULT_SEARCH_THROTTLE: KeyedThrottleConfig = {
  limit: 30,
  tenantLimit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard-Drossel der Suche nach einem gemerkten Kunden (ADR 0066 Abschnitt 3a): Die Annahme fragt einmal je
// vollstaendiger Rufnummer, nicht bei jedem Tastendruck — 20 je Minute und Geraet lassen Raum fuer Tippfehler und
// mehrere Anrufe, halten aber das Abfragen des Kundenstamms Nummer fuer Nummer enger als die Suche der Seite „Heute".
// 200 je Tenant lassen zehn Geraete eines Restaurants voll suchen. Schluessel- und globaler Deckel wie oben.
const DEFAULT_CUSTOMER_SEARCH_THROTTLE: KeyedThrottleConfig = {
  limit: 20,
  tenantLimit: 200,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 4_000,
};

// Standard-Drossel von Auskunft und Loeschung (ADR 0066 Abschnitt 9): Der Inhaber sucht selten, nur auf Anfrage eines
// Kunden, und loescht danach. 10 je Minute und Geraet reichen fuer Tippfehler, eine Suche per Bestellnummer und die
// Loeschung; der Kundenbestand ueber alle Zeitraeume laesst sich so nicht Nummer fuer Nummer abfragen. 20 je Tenant,
// 1.000 global; Schluessel-Deckel wie oben.
const DEFAULT_PRIVACY_THROTTLE: KeyedThrottleConfig = {
  limit: 10,
  tenantLimit: 20,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 1_000,
};

function createPrivacyThrottle(options: BuildAppOptions) {
  return createKeyedThrottle(options.privacyThrottle ?? DEFAULT_PRIVACY_THROTTLE);
}

// Standard-Drossel der Bestell-Vorschau: Die Annahme fragt beim Tippen nach (die App entprellt), also
// doppelt so viel wie die Suche — 60 je Minute und Geraet, 600 je Tenant. Die Vorschau gibt keine
// Personendaten heraus; die Bremse schuetzt die Datenbank vor einem Geraet, das in einer Schleife
// fragt. Schluessel- und globaler Deckel wie oben (Speicher eines Prozesses, ADR 0035).
const DEFAULT_PREVIEW_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard-Drossel von „Ändern“ und „Notiz“ (je Route eine eigene Instanz): 60 je Minute und Geraet wie bei
// Suche und Vorschau. Kein Mensch speichert so oft; die Bremse schuetzt die Datenbank vor einem Geraet, das in
// einer Schleife schreibt. Tenant-, Schluessel- und globaler Deckel wie bei der Vorschau.
const DEFAULT_ORDER_WRITE_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard-Drossel des Stands für den Internetausfall: Er läuft nach jedem Neuladen der Übersicht und im Takt der
// Sitzungsprüfung mit, also höchstens so oft wie die Annahme arbeitet — 60 je Minute und Geraet, 600 je Tenant.
// Die Bremse schuetzt die Datenbank vor einem Geraet, das in einer Schleife fragt. Schluessel- und globaler
// Deckel wie oben (Speicher eines Prozesses, ADR 0035).
const DEFAULT_OUTAGE_SNAPSHOT_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard-Drossel der Artikelsuche: Die Annahme sucht beim Tippen (die App entprellt), also doppelt so
// viel wie die Rufnummernsuche — 60 je Minute und Geraet, 600 je Tenant. Die Karte ist kein
// Personendatum; die Bremse schuetzt die Datenbank vor einem Geraet, das in einer Schleife fragt.
// Schluessel- und globaler Deckel wie oben (Speicher eines Prozesses, ADR 0035).
const DEFAULT_MENU_SEARCH_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard-Drossel der Strassensuche: wie die Artikelsuche — die Annahme sucht beim Tippen (die App
// entprellt), 60 je Minute und Geraet, 600 je Tenant. Der Praefix ist Teil einer Kundenadresse; die
// Bremse schuetzt vor dem Abfragen der Strassenliste in einer Schleife.
const DEFAULT_STREET_SEARCH_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Startwerte der Lesewege (ADR 0061 Punkt 8, Q52), am Testserver nachzustellen. Liste, Detail und Verlauf teilen
// sich einen Topf: Die Uebersicht laedt laufend neu und oeffnet Bestellungen, also doppelt so viel wie die Suche —
// 120 je Minute und Geraet, 1.200 je Tenant, 12.000 global. Die Bremse trifft ein Geraet, das in einer Schleife
// liest, nicht die Arbeit am Tresen.
const DEFAULT_ORDER_READ_THROTTLE: KeyedThrottleConfig = {
  limit: 120,
  tenantLimit: 1_200,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 12_000,
};

// Karte und Orte des Liefergebiets teilen sich einen Topf: Die App laedt sie beim Start und nach Pflege neu,
// selten im Vergleich zur Uebersicht — 60 je Minute und Geraet, 600 je Tenant, 6.000 global. Startwerte wie
// oben (ADR 0061 Punkt 8).
const DEFAULT_MASTER_DATA_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Je Topf eine Instanz, die sich seine Wege teilen.
// Je schreibender Bestell-Route („Ändern“, „Notiz“, „Nachdruck“, „Geänderter Bon“) eine eigene Instanz: Ein Gerät, das eine Route
// ausschoepft, bremst die anderen nicht.
function createOrderWriteThrottles(options: BuildAppOptions) {
  return {
    amendThrottle: createKeyedThrottle(options.amendThrottle ?? DEFAULT_ORDER_WRITE_THROTTLE),
    noteThrottle: createKeyedThrottle(options.noteThrottle ?? DEFAULT_ORDER_WRITE_THROTTLE),
    reprintThrottle: createKeyedThrottle(options.reprintThrottle ?? DEFAULT_ORDER_WRITE_THROTTLE),
    changedBonThrottle: createKeyedThrottle(
      options.changedBonThrottle ?? DEFAULT_ORDER_WRITE_THROTTLE,
    ),
    reprintDecisionThrottle: createKeyedThrottle(
      options.reprintDecisionThrottle ?? DEFAULT_ORDER_WRITE_THROTTLE,
    ),
  };
}

// Wünsche an den Drucker von Hand (Nachdruck, geänderter Bon, Wahl aus dem Pflicht-Hinweis), je mit eigener Drossel.
function registerBonRequestRoutes(
  api: FastifyInstance,
  deps: ApiDeps,
  throttles: ReturnType<typeof createOrderWriteThrottles>,
): void {
  api.register(orderReprintRoutes, { deps, throttle: throttles.reprintThrottle });
  api.register(orderChangedBonRoutes, { deps, throttle: throttles.changedBonThrottle });
  api.register(orderReprintDecisionRoutes, { deps, throttle: throttles.reprintDecisionThrottle });
}

function createReadThrottles(options: BuildAppOptions) {
  return {
    orderReadThrottle: createKeyedThrottle(
      options.orderReadThrottle ?? DEFAULT_ORDER_READ_THROTTLE,
    ),
    masterDataThrottle: createKeyedThrottle(
      options.masterDataThrottle ?? DEFAULT_MASTER_DATA_THROTTLE,
    ),
  };
}

// Standard-Drossel der Zutatenpflege: Der Inhaber speichert von Hand, jede Aenderung einzeln. 60 je Minute und
// Geraet reichen auch fuer eine ganze Karte am Stueck; die Bremse trifft ein Geraet, das in einer Schleife
// schreibt und das Protokoll fuellt. Schluessel- und globaler Deckel wie oben (Speicher eines Prozesses, ADR 0035).
const DEFAULT_OWNER_MENU_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard-Drossel der KI-Annahme (Lesen und Einschalten): Die Seite liest beim Oeffnen und nach jedem Schalten, die
// Annahme fragt nach. 60 je Minute und Geraet, Deckel wie bei der Pflege. Ausschalten laeuft an ihr vorbei.
const DEFAULT_AI_INTAKE_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Standard-Drossel des Ausschaltens der KI-Annahme: Es aendert hoechstens einmal etwas, danach ist die KI aus. 30 je
// Minute und Geraet reichen fuer jedes Hin und Her am Tablet und begrenzen doch eine Flut auf die Datenbank.
const DEFAULT_AI_INTAKE_OFF_THROTTLE: KeyedThrottleConfig = {
  limit: 30,
  tenantLimit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 3_000,
};

// Pflege, KI-Schalter und sein Ausschalten je mit eigener Instanz: Wer einen Topf ausschoepft, bremst die anderen
// nicht.
function createOwnerThrottles(options: BuildAppOptions) {
  return {
    ownerMenuThrottle: createKeyedThrottle(
      options.ownerMenuThrottle ?? DEFAULT_OWNER_MENU_THROTTLE,
    ),
    // So, wie die Route der KI-Annahme sie erwartet.
    aiIntakeThrottles: {
      throttle: createKeyedThrottle(options.aiIntakeThrottle ?? DEFAULT_AI_INTAKE_THROTTLE),
      switchOffThrottle: createKeyedThrottle(
        options.aiIntakeOffThrottle ?? DEFAULT_AI_INTAKE_OFF_THROTTLE,
      ),
    },
  };
}

// Drossel der Erreichbarkeitspruefung ohne globalen Deckel: ein Deckel ueber alle IPs liesse eine Flut
// fremder Abrufer die Tablets aller Restaurants aussperren. Den Speicher begrenzt die
// Schluessel-Obergrenze, die Last auf der Datenbank die Buendelung der Route (eine Pruefung je Prozess).
export type HealthThrottleConfig = IpThrottleConfig;

// Standard-Drossel der Erreichbarkeitspruefung: grosszuegig, je IP 120 je Minute. Ein Tablet prueft
// offline alle 10 s und bei jedem Anlass (Fokus, Rueckkehr in den Tab), mehrere Tablets eines Restaurants
// teilen sich oft eine IP. Die Schluessel-Obergrenze begrenzt den Speicher eines Prozesses (ADR 0035).
// Eine gebremste Anfrage bekommt das zuletzt gemerkte Pruefergebnis statt 429 (routes/health.ts).
const DEFAULT_HEALTH_THROTTLE: HealthThrottleConfig = {
  limit: 120,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Standards der CloudPRNT-Route (ADR 0058). Massstab: Ein Drucker fragt alle 5 s ab (12 je Minute) und holt und
// bestaetigt je Bon einmal; selbst zur Spitze bleibt er unter 30 Anfragen je Minute. Mehrere Drucker eines Restaurants
// teilen sich oft eine Adresse. Alle Stufen haengen an der Quell-IP (hinter dem Tuersteher die echte Absender-
// Adresse aus dessen Angabe, ADR 0061). Was jede Bremse je Quelle nicht verhindert: Wer hinter derselben
// Adresse wie ein Drucker sitzt, kann dessen Paar sperren oder das Budget der Adresse verbrauchen — das liegt in der
// Natur einer Bremse je Quelle. Trifft eine solche Sperre eine Bestaetigung, bleibt der Auftrag abgeholt und druckt
// beim naechsten Abholen noch einmal.

// Stufe je Quell-IP fuer Abfrage und Abholen: 300 je Minute lassen zehn Drucker hinter einer Adresse voll arbeiten.
// Sie begrenzt die Last je Quelle vor Hash und Datenbank, nicht das Raten. Kein Deckel ueber alle Adressen, den
// Speicher begrenzt die Schluessel-Obergrenze (wie bei der Anmeldung).
const DEFAULT_CLOUDPRNT_IP_THROTTLE: IpThrottleConfig = {
  limit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Stufe je Quell-IP fuer die Bestaetigung, eigenes Budget so gross wie das obere: Ein Drucker bestaetigt nie oefter,
// als er abholt, er schoepft es also nie aus — und ein verbrauchtes Abfrage-Budget weist nie eine Bestaetigung ab
// (sonst Doppeldruck). Falsche Ausweise per DELETE bleiben trotzdem je Quelle begrenzt.
const DEFAULT_CLOUDPRNT_CONFIRM_IP_THROTTLE: IpThrottleConfig = {
  limit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Sperre je Paar aus Quelle und angegebener Geraete-ID: nach 10 Ablehnungen in einer Minute wird dieses Paar bis zum
// Fensterende ohne Nachschlagen abgewiesen, auch mit dem richtigen Schluessel. Das bremst das Raten gegen einen
// Drucker von einer Quelle aus. Ein falsch eingestellter Drucker (12 Versuche je Minute) sperrt nur sich selbst; wer
// von anderswo eine fremde ID beschiesst, sperrt nur sein eigenes Paar, nie den echten Drucker an dessen Adresse.
const DEFAULT_CLOUDPRNT_REJECTED_PAIR_THROTTLE: IpThrottleConfig = {
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Deckel je Quelle ueber alle Ablehnungen: nach 60 in einer Minute schlaegt die Route von dieser Quelle bis zum
// Fensterende nichts mehr nach. Das bremst das Raten mit vielen verschiedenen IDs. Was schon an der Paar-Sperre
// scheitert, zaehlt nicht mit: Ein falsch eingestellter Drucker traegt hoechstens die 10 seines Paars bei, erst
// sechs zugleich hinter einer Adresse erreichten den Deckel.
const DEFAULT_CLOUDPRNT_REJECTED_THROTTLE: IpThrottleConfig = {
  limit: 60,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Je Drucker und Restaurant fuer Abfrage und Abholen: 60 je Minute und Drucker sind das Doppelte der Spitze; 300 je
// Restaurant lassen fuenf Drucker voll arbeiten. Die Stufe begrenzt einen Drucker in einer Schleife, nicht das
// Raten. Der globale Deckel liegt hoeher als bei den Lesewegen der Tablets, weil jeder Drucker dauernd abfragt:
// 30.000 je Minute tragen rund 2.000 Drucker in einem Prozess (ADR 0035).
const DEFAULT_CLOUDPRNT_DEVICE_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 30_000,
};

// Je Drucker und Restaurant fuer die Bestaetigung, eigene Instanz mit doppeltem Budget: Ein echter Drucker bestaetigt
// hoechstens so oft, wie er abholt, und erreicht sie nie; ein gueltiger Drucker in einer Schleife hat trotzdem keinen
// ungebremsten Lastweg.
const DEFAULT_CLOUDPRNT_CONFIRM_DEVICE_THROTTLE: KeyedThrottleConfig = {
  limit: 120,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 60_000,
};

// Standards der Eingaenge von Retell und ihre Begruendung stehen bei der Route (`routes/voice-retell.ts`).
function voiceRoutesOptions(options: BuildAppOptions, deps: ApiDeps): VoiceRetellRoutesOptions {
  return {
    deps,
    voice: options.voice,
    ipThrottle: options.voiceIpThrottle ?? DEFAULT_VOICE_IP_THROTTLE,
    tenantThrottle: options.voiceTenantThrottle ?? DEFAULT_VOICE_TENANT_THROTTLE,
  };
}

// Standard-Drossel der Fehlermeldungen der Tablet-App (ADR 0060 Abschnitt 4), gezaehlt in Meldungen: Eine App
// schickt gleiche Fehler gesammelt und begrenzt sich selbst auf 20 je zehn Minuten; 30 je Minute und Geraet
// liegen darueber, 120 je Tenant lassen vier fehlerhafte Geraete eines Restaurants melden. Mehr ist eine Flut,
// keine neue Auskunft. Schluessel- und globaler Deckel wie oben (Speicher eines Prozesses, ADR 0035).
const DEFAULT_CLIENT_ERROR_THROTTLE: KeyedThrottleConfig = {
  limit: 30,
  tenantLimit: 120,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 1_200,
};

// Profil `e2e` (`FLOVU_THROTTLE_PROFILE`, nur ohne TLS auf Loopback, siehe server-env.ts): Im Ende-zu-Ende-Lauf
// laufen Hunderte Faelle nacheinander ueber ein Geraet und eine Adresse; jeder laedt die Seite neu und meldet sich
// an. So schoepften sie die Budgets eines Tablets in Sekunden aus, und ein Fall scheiterte am Zufall, wie schnell die
// Faelle davor waren. Hier gelten dieselben Fenster und Speichergrenzen, aber hundertmal so viele Treffer. Was die
// Bremsen selbst tun, pruefen die Datenbank-Tests mit eigenen Grenzen. Drucker, Telefon-KI und Betreiber-Schluessel
// bleiben beim Standard: Kein Fall des Laufs spricht sie an. Ohne Profil setzt diese Funktion nichts.
const E2E_THROTTLE_FACTOR = 100;

function widenIp(config: IpThrottleConfig): IpThrottleConfig {
  return { ...config, limit: config.limit * E2E_THROTTLE_FACTOR };
}

function widen(config: ThrottleConfig): ThrottleConfig {
  return {
    ...config,
    limit: config.limit * E2E_THROTTLE_FACTOR,
    globalLimit: config.globalLimit * E2E_THROTTLE_FACTOR,
  };
}

function widenKeyed(config: KeyedThrottleConfig): KeyedThrottleConfig {
  return {
    ...widen(config),
    tenantLimit: (config.tenantLimit ?? DEFAULT_KEYED_TENANT_LIMIT) * E2E_THROTTLE_FACTOR,
  };
}

type WidenedThrottles = Pick<
  BuildAppOptions,
  | 'throttle'
  | 'signInIpThrottle'
  | 'searchThrottle'
  | 'customerSearchThrottle'
  | 'privacyThrottle'
  | 'previewThrottle'
  | 'outageSnapshotThrottle'
  | 'amendThrottle'
  | 'noteThrottle'
  | 'reprintThrottle'
  | 'changedBonThrottle'
  | 'reprintDecisionThrottle'
  | 'menuSearchThrottle'
  | 'streetSearchThrottle'
  | 'orderReadThrottle'
  | 'masterDataThrottle'
  | 'ownerMenuThrottle'
  | 'aiIntakeThrottle'
  | 'aiIntakeOffThrottle'
  | 'clientErrorThrottle'
>;

// Im selben Profil meldet sich jeder Betreiber-Fall an; der Deckel je Adresse liefe in einer schnellen Minute voll.
// Nur er wird angehoben: Der gemeinsame Deckel fuer Fehlversuche und das Fenster bleiben beim Standard.
export function operatorSignInLimitsFor(profile: ThrottleProfile): Partial<OperatorSignInLimits> {
  if (profile === 'standard') return {};
  return { perSourceLimit: DEFAULT_OPERATOR_SIGN_IN_LIMITS.perSourceLimit * E2E_THROTTLE_FACTOR };
}

export function throttleOptionsFor(profile: ThrottleProfile): WidenedThrottles {
  if (profile === 'standard') return {};
  return {
    throttle: widen(DEFAULT_THROTTLE),
    signInIpThrottle: widenIp(DEFAULT_SIGN_IN_IP_THROTTLE),
    searchThrottle: widenKeyed(DEFAULT_SEARCH_THROTTLE),
    customerSearchThrottle: widenKeyed(DEFAULT_CUSTOMER_SEARCH_THROTTLE),
    privacyThrottle: widenKeyed(DEFAULT_PRIVACY_THROTTLE),
    previewThrottle: widenKeyed(DEFAULT_PREVIEW_THROTTLE),
    outageSnapshotThrottle: widenKeyed(DEFAULT_OUTAGE_SNAPSHOT_THROTTLE),
    amendThrottle: widenKeyed(DEFAULT_ORDER_WRITE_THROTTLE),
    noteThrottle: widenKeyed(DEFAULT_ORDER_WRITE_THROTTLE),
    reprintThrottle: widenKeyed(DEFAULT_ORDER_WRITE_THROTTLE),
    changedBonThrottle: widenKeyed(DEFAULT_ORDER_WRITE_THROTTLE),
    reprintDecisionThrottle: widenKeyed(DEFAULT_ORDER_WRITE_THROTTLE),
    menuSearchThrottle: widenKeyed(DEFAULT_MENU_SEARCH_THROTTLE),
    streetSearchThrottle: widenKeyed(DEFAULT_STREET_SEARCH_THROTTLE),
    orderReadThrottle: widenKeyed(DEFAULT_ORDER_READ_THROTTLE),
    masterDataThrottle: widenKeyed(DEFAULT_MASTER_DATA_THROTTLE),
    ownerMenuThrottle: widenKeyed(DEFAULT_OWNER_MENU_THROTTLE),
    aiIntakeThrottle: widenKeyed(DEFAULT_AI_INTAKE_THROTTLE),
    aiIntakeOffThrottle: widenKeyed(DEFAULT_AI_INTAKE_OFF_THROTTLE),
    clientErrorThrottle: widenKeyed(DEFAULT_CLIENT_ERROR_THROTTLE),
  };
}

// Takt, in dem faellige Sammelnachrichten und Zeilen „weitere vom Geraet“ geschrieben werden.
const ERROR_REPORT_FLUSH_MS = 60_000;

// Bestell-ID eines 500ers nur aus Bestell-Routen und erst nach UUID-Pruefung (ADR 0060 Abschnitt 3).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function orderIdOf(request: FastifyRequest): string | undefined {
  const route = request.routeOptions.url ?? '';
  const orderRoute =
    route.startsWith(`${API_PREFIX}/orders/:id`) || route === `${API_PREFIX}/owner-log/orders/:id`;
  if (!orderRoute) return undefined;
  const params: unknown = request.params;
  if (typeof params !== 'object' || params === null) return undefined;
  const id: unknown = Reflect.get(params, 'id');
  return typeof id === 'string' && UUID.test(id) ? id : undefined;
}

// Pflege-Hinweise der Karte je Tenant: genug fuer jede gepflegte Karte, gedeckelt gegen eine Flut.
const DEFAULT_MAINTENANCE_NOTES_PER_TENANT = 200;

// Anfragen an die offene Leitung stehen nicht im Anfrage-Protokoll: Beginn und Dauer einer Verbindung zeigten, wann an
// einem Tablet gearbeitet wird (ADR 0076 Punkt 4). Was dort schiefgeht, protokolliert die Route selbst.
function requestLogging(): LogController {
  return new LogController({
    disableRequestLogging: (request) => request.routeOptions.url === LIVE_STREAM_ROUTE,
  });
}

function serverOptions(
  options: BuildAppOptions,
  gate: ProxyGate | undefined,
): FastifyServerOptions {
  const logger = options.log === undefined ? false : loggerOptions(options.log);
  // Ausdruecklich, nicht nur Fastify-5-Standard: ein Client-Header darf nie die reqId jeder Logzeile
  // bestimmen (Regel 8).
  // Hinter dem Tuersteher glaubt `request.ip` nur dessen Eintrag (ADR 0061 Punkt 2); sonst die Socket-Adresse.
  const trustProxy = options.trustedProxy === undefined ? false : proxyTrust(options.trustedProxy);
  // Fastifys eigene Antworten auf kaputte URLs: durch die Sperre und ohne Echo des Pfads.
  const base = {
    logger,
    ...(logger === false ? {} : { childLoggerFactory: fastifyChildLoggerFactory }),
    requestIdHeader: false,
    logController: requestLogging(),
    trustProxy,
    frameworkErrors: frameworkErrors(gate),
    // In den Router-Einstellungen: dieselbe Wirkung wie auf oberster Ebene, die Fastify als veraltet meldet (FSTDEP022).
    ...(options.operator === undefined
      ? {}
      : {
          routerOptions: {
            constraints: { [AREA_CONSTRAINT]: areaConstraint(options.operator.host) },
          },
        }),
  } as const;
  const tls = options.tls;
  if (tls === undefined) return base;
  // https.Server erfuellt den Typ von http.Server, Fastify bleibt dadurch beim Standard-Servertyp.
  return {
    ...base,
    serverFactory: (handler) => createHttpsServer({ key: tls.key, cert: tls.cert }, handler),
  };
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

const STAFF_ACCESS_REDEEM_URL_PATH = `${API_PREFIX}${STAFF_ACCESS_PREFIX}${STAFF_ACCESS_REDEEM_PATH}`;

// Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Nachtrag 2026-12-14 Punkt 5): Ein Speicher fuer
// Einloese-Weg, Sitzungs-Hook, Aufraeum-Takt und das Ende der Betreiber-Sitzung. Kontopruefung und Schreiben ins
// Betreiber-Protokoll stammen aus dem Betreiber-Ordner und gehen von hier als Funktionen weiter; Hook, Speicher und
// Takt importieren keinen Betreiber-Code. Wer eine Sitzung aus dem Speicher nimmt, reicht sie an `ending`; weil der
// Speicher jede nur einmal herausgibt, steht jedes Ende genau einmal im Protokoll.
interface StaffAccessWiring {
  readonly store: StaffAccessStore;
  readonly audit: StaffAccessAuditWrite;
  readonly ending: StaffAccessEnding;
  readonly checkAccount: OperatorAccountCheck;
  readonly report: ErrorReportPoint;
  readonly sweep: StaffAccessSweepOptions;
  readonly operatorOrigin: string;
  readonly restaurantOrigin: string;
  readonly redeemIpThrottle: IpThrottleConfig;
  readonly endIpThrottle: IpThrottleConfig;
  readonly warnForbiddenOrigin: ForbiddenOriginWarning;
}

function staffAccessFor(
  app: FastifyInstance,
  options: BuildAppOptions,
  deps: ApiDeps,
  errorReport: ErrorReportPoint,
): StaffAccessWiring | undefined {
  const operator = options.operator;
  const customerAccess = operator?.customerAccess;
  if (operator === undefined || customerAccess === undefined) return undefined;
  const store =
    customerAccess.store ??
    createStaffAccessStore({ randomBytes: (size) => deps.randomBytes(size) });
  const audit =
    customerAccess.audit ?? pairedAccessAudit(writeCustomerAccessAudit, writeRestaurantAccessLog);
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
  const checkAccount = operatorAccountCheck(operator.checkSession);
  return {
    store,
    audit,
    ending,
    checkAccount,
    report: errorReport,
    sweep: customerAccess.sweep ?? {},
    operatorOrigin: operatorOriginOf(options, operator),
    restaurantOrigin: customerAccess.restaurantOrigin,
    redeemIpThrottle: customerAccess.redeemIpThrottle ?? DEFAULT_STAFF_ACCESS_REDEEM_IP_THROTTLE,
    endIpThrottle: customerAccess.endIpThrottle ?? DEFAULT_STAFF_ACCESS_END_IP_THROTTLE,
    warnForbiddenOrigin: createForbiddenOriginWarning(() => deps.now()),
  };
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

// Vor jeder Pruefung eines Zugriffs (Einloesen, Anfrage im Zugriff, Beenden) raeumt die App die abgelaufenen Betreiber-Sitzungen
// weg; deren Ende nimmt Zugriff und offenes Ticket des Kontos aus dem Speicher (`operatorSessionsFor`). So ueberlebt
// kein Zugriff eine still abgelaufene Betreiber-Sitzung bis zum naechsten Takt, und kein Ticket wird danach noch
// eingeloest. Die Kopplung je Konto steht allein hier und im Rueckruf des Sitzungsspeichers; die Aufrufstellen kennen
// nur den Schritt. Das Aufraeumen beruehrt keine lebende Sitzung: Der Zugriff haelt die Betreiber-Sitzung nicht wach.
function beforeAccessCheckFor(
  app: FastifyInstance,
  staffAccess: StaffAccessWiring | undefined,
  operatorSessions: OperatorSessions | undefined,
): BeforeAccessCheck | undefined {
  if (staffAccess === undefined || operatorSessions === undefined) return undefined;
  return guardBeforeAccessCheck({
    step: (now) => operatorSessions.sweep(now),
    log: app.log,
    report: staffAccess.report,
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

// Der Sitzungs-Hook liest das Zugriffs-Cookie nur, wenn der Zugriff an ist.
function authPluginOptions(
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
function sessionRoutesOptions(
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
function registerStaffAccessRedeem(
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
function authRoutesOptions(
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
function registerStaffAccessEnd(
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
function registerStaffAccessSweepLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  staffAccess: StaffAccessWiring | undefined,
  operatorSessions: OperatorSessions | undefined,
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

// Ist der Betreiber-Bereich an, traegt jede Datei-Route die Bereichs-Bedingung: Beide Apps haben `/`, `/index.html`
// und `/assets/…`, und jede Datei trifft nur unter ihrem Namen. `wildcard: false`: nur beim Start vorhandene Dateien
// bekommen eine Route, Dateien mit Punkt am Anfang keine; alles andere landet im 404-Handler. Kein
// Dateisystem-Zugriff fuer beliebige Pfade.
//
// Verdichtet wird nichts im Lauf: Beim Bau der Restaurant-App liegen `.br` und `.gz` neben jeder Textdatei
// (`apps/web-staff/vite.config.ts`), und nur dieser Weg liefert sie aus. Antworten der API und die Live-Meldung (ADR 0076)
// bleiben so immer unverdichtet und ungepuffert (ADR 0035, Nachtrag).
function registerStaticApps(app: FastifyInstance, options: BuildAppOptions): void {
  const operator = options.operator;
  const area = (value: Area) =>
    operator === undefined ? {} : { constraints: { [AREA_CONSTRAINT]: value } };
  if (options.staticDir !== undefined) {
    app.register(fastifyStatic, {
      root: options.staticDir,
      wildcard: false,
      preCompressed: true,
      // Die verdichteten Fassungen haben keine eigene Adresse.
      globIgnore: ['**/*.br', '**/*.gz'],
      ...area('restaurant'),
    });
  }
  if (operator?.staticDir !== undefined) {
    // `sendFile` gibt es nur einmal je App; den Rueckfall bedient es mit ausdruecklichem Ordner.
    app.register(fastifyStatic, {
      root: operator.staticDir,
      wildcard: false,
      decorateReply: options.staticDir === undefined,
      ...area('operator'),
    });
  }
}

// `hasRoute` liest einen Pfad als Routen-Muster und wirft bei einem ungueltigen. Keine gebaute Datei traegt diese Zeichen
// im Namen.
const ROUTE_PATTERN_CHARS = /[:*]/;

// Unter diesem Pfad legt der Bau die Teil-Dateien der App ab; eine Seite der App beginnt nie so.
const APP_PARTS_PATH = '/assets/';

// Ordner, dessen App-Huelle ein unbekannter Seitenaufruf bekommt, oder `undefined` fuer 404. Der Betreiber-Name bekommt
// nie die Restaurant-App und nur fuer Pfade ohne Dateiendung die Huelle: eine fehlende Datei bleibt 404, statt als
// HTML zu antworten. Der Restaurant-Name bekommt nie die Betreiber-App; eine Datei der Betreiber-App ist dort 404,
// erkannt an ihrer Route, nicht an der Endung. Eine fehlende Teil-Datei der App ist auch dort 404: Als HTML mit Status
// 200 speicherte ein Service Worker sie mitten in einer Auslieferung als Programmteil ab, und die App bliebe leer.
function appShellDir(
  app: FastifyInstance,
  options: BuildAppOptions,
  request: FastifyRequest,
): string | undefined {
  if ((request.method !== 'GET' && request.method !== 'HEAD') || isApiPath(request.url)) {
    return undefined;
  }
  const operator = options.operator;
  const path = pathOf(request.url);
  if (operator !== undefined && isOperatorHost(request, operator.host)) {
    const last = path.slice(path.lastIndexOf('/') + 1);
    return last.includes('.') ? undefined : operator.staticDir;
  }
  if (options.staticDir === undefined || path.startsWith(APP_PARTS_PATH)) return undefined;
  const operatorFile =
    operator?.staticDir !== undefined &&
    !ROUTE_PATTERN_CHARS.test(path) &&
    app.hasRoute({ method: 'GET', url: path, constraints: { [AREA_CONSTRAINT]: 'operator' } });
  return operatorFile ? undefined : options.staticDir;
}

// Die Bindungen von Kind-Loggern (auch `request.log`) laufen am Hook des Loggers vorbei; ohne eingerichteten
// Logger gibt es nichts zu bereinigen. Fastify legt `request.log` mit `reqId` an; nur diese Bindung darf das
// Feld setzen, eine gleichnamige Bindung der App wird umbenannt. Die Fabrik, die diese Bindung kennzeichnet,
// steht deshalb schon in `serverOptions`.
function withHardenedLogger(app: FastifyInstance, options: BuildAppOptions): FastifyInstance {
  if (options.log !== undefined) hardenLogger(app.log);
  return app;
}

function registerErrorHandler(app: FastifyInstance, errorReport: ErrorReportPoint): void {
  // Fastify-eigene Client-Fehler behalten ihren Status und Code, aber nie Meldung oder Eingabe.
  app.setErrorHandler(async (error: unknown, request, reply) => {
    const client = clientError(error);
    if (client !== undefined) {
      return reply.code(client.status).send({ error: 'bad_request', code: client.code });
    }
    // Eine Antwort, die ihr Schema verletzt: aufklaerbar ueber Routen-Muster, Feldpfad und Zod-Code, nie ueber einen
    // Wert.
    if (error instanceof InvalidReplyError) {
      request.log.error(
        { event: 'invalid_reply', route: request.routeOptions.url, issues: error.issues },
        'reply does not match its schema',
      );
    }
    // Ohne diese Zeile bliebe ein Serverfehler im Betrieb unsichtbar; der Serializer kuerzt auf Typ/Code.
    request.log.error({ event: 'request_failed', err: error }, 'request failed');
    reportUnexpected(errorReport, request, error);
    return reply.code(500).send({ error: 'internal_error' });
  });
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const deps = options.deps ?? defaultDeps();
  // Eine Drossel-Instanz je App: ihr Zustand lebt im Prozess und wird von allen Requests geteilt.
  const throttle = createThrottle(options.throttle ?? DEFAULT_THROTTLE);
  const searchThrottle = createKeyedThrottle(options.searchThrottle ?? DEFAULT_SEARCH_THROTTLE);
  const customerSearchThrottle = createKeyedThrottle(
    options.customerSearchThrottle ?? DEFAULT_CUSTOMER_SEARCH_THROTTLE,
  );
  const privacyThrottle = createPrivacyThrottle(options);
  const previewThrottle = createKeyedThrottle(options.previewThrottle ?? DEFAULT_PREVIEW_THROTTLE);
  const outageSnapshotThrottle = createKeyedThrottle(
    options.outageSnapshotThrottle ?? DEFAULT_OUTAGE_SNAPSHOT_THROTTLE,
  );
  const writeThrottles = createOrderWriteThrottles(options);
  const streetSearchThrottle = createKeyedThrottle(
    options.streetSearchThrottle ?? DEFAULT_STREET_SEARCH_THROTTLE,
  );
  const menuSearchThrottle = createKeyedThrottle(
    options.menuSearchThrottle ?? DEFAULT_MENU_SEARCH_THROTTLE,
  );
  const { ownerMenuThrottle, aiIntakeThrottles } = createOwnerThrottles(options);
  const { orderReadThrottle, masterDataThrottle } = createReadThrottles(options);
  const healthThrottle = createIpThrottle(options.healthThrottle ?? DEFAULT_HEALTH_THROTTLE);
  // Eine Instanz fuer Anmeldung, Personenliste und Einloesen: ein Budget je Quell-IP ueber alle drei Wege.
  const throttleSignInByIp = ipThrottlePreHandler(
    createIpThrottle(options.signInIpThrottle ?? DEFAULT_SIGN_IN_IP_THROTTLE),
    deps.now,
    'throttle.ip_cap',
  );
  const operatorKeyThrottle = options.operatorKeyThrottle ?? DEFAULT_OPERATOR_KEY_THROTTLE;
  // Die Warnung haengt an einer eigenen Fenster-Schranke, nicht an der des Zaehlers: der meldet erst die
  // Bremsung, hier soll aber schon die ERSTE Ablehnung eines Fensters auffallen — auch ein langsames
  // Durchprobieren unter der Grenze oder eines ueber viele Adressen verteilt.
  const rejectedOperatorKeys = createIpThrottle(operatorKeyThrottle);
  const rejectedOperatorKeyWarning = createWindowGate(operatorKeyThrottle.windowMs);
  // Die Sperre entsteht vor der App (Fastify braucht sie fuer die eigenen Fehlerwege), der Meldepunkt erst mit
  // ihr; bis dahin kann keine Anfrage ankommen.
  let reportProxyWarning: ProxyWarningReport = () => undefined;
  const gate = proxyGateFor(options, deps.now, (kind) => reportProxyWarning(kind));
  const app = withHardenedLogger(fastify(serverOptions(options, gate)), options);

  registerProxyGates(app, options, gate, deps.now);

  const clientErrorThrottle = createKeyedThrottle(
    options.clientErrorThrottle ?? DEFAULT_CLIENT_ERROR_THROTTLE,
  );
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
      api.register(healthRoutes, { deps, throttle: healthThrottle });
      const signIn = { deps, throttle, throttleByIp: throttleSignInByIp };
      api.register(authRoutes, authRoutesOptions(signIn, staffAccess, beforeAccessCheck));
      api.register(sessionRoutes, sessionRoutesOptions(api, deps, staffAccess));
      api.register(clientErrorRoutes, { deps, throttle: clientErrorThrottle, point: errorReport });
      api.register(invitationRoutes, {
        ...signIn,
        mail: deps.mail ?? nullMailProvider,
        rejectedOperatorKeys,
        rejectedOperatorKeyWarning,
      });
      api.register(orderRoutes, {
        deps,
        listLimit: options.orderListLimit ?? ORDER_LIST_LIMIT,
        searchThrottle,
        previewThrottle,
        outageSnapshotThrottle,
        amendThrottle: writeThrottles.amendThrottle,
        noteThrottle: writeThrottles.noteThrottle,
        readThrottle: orderReadThrottle,
      });
      registerBonRequestRoutes(api, deps, writeThrottles);
      // Druckzustand: dieselbe Drossel-Instanz wie die Lesewege der Uebersicht, ein Budget je Geraet.
      api.register(printingStatusRoutes, { deps, throttle: orderReadThrottle });
      api.register(callbackTicketRoutes, { deps, throttle: orderReadThrottle });
      api.register(liveRoutes, {
        deps,
        throttle: orderReadThrottle,
        lines: liveLines,
        allowedOrigins: securityHeaders.allowedOrigins,
      });
      api.register(customerRoutes, { deps, searchThrottle: customerSearchThrottle });
      api.register(privacyRoutes, { deps, throttle: privacyThrottle });
      // Schicht- und Abschluss-Routen (routes/shifts.ts, routes/settlements.ts) sind stillgelegt
      // (ADR 0033, fluvo kassiert nicht) und bewusst nicht registriert; Rueckkehr = hier wieder
      // registrieren.
      api.register(deliveryRoutes, {
        deps,
        searchThrottle: streetSearchThrottle,
        masterDataThrottle,
        notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
      });
      api.register(menuRoutes, {
        deps,
        searchThrottle: menuSearchThrottle,
        masterDataThrottle,
        notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
      });
      api.register(ownerMenuRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(menuItemRoutes, { deps, throttle: ownerMenuThrottle });
      // Lieferzonen teilen sich die Drossel der Pflege mit der Karte: ein Budget je Geraet fuer alles Pflegen.
      api.register(ownerDeliveryZoneRoutes, {
        deps,
        throttle: ownerMenuThrottle,
        notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
      });
      api.register(ownerOfferRoutes, {
        deps,
        throttle: ownerMenuThrottle,
        notesPerTenant: options.maintenanceNotesPerTenant ?? DEFAULT_MAINTENANCE_NOTES_PER_TENANT,
        ...(options.offerKeyConflictWatch === undefined
          ? {}
          : { keyConflictWatch: options.offerKeyConflictWatch }),
      });
      api.register(ownerOpeningHoursRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(ownerTenantProfileRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(ownerRetentionRoutes, { deps, throttle: ownerMenuThrottle });
      // Der Schalter der KI-Annahme hat eigene Toepfe, getrennt von der Pflege: einen fuer Lesen und Einschalten,
      // einen nur fuer das Ausschalten, damit nichts anderes den Notausschalter aussperrt.
      api.register(aiIntakeRoutes, { deps, ...aiIntakeThrottles });
      api.register(ownerTransferPhoneRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(incompleteOrderRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(ownerLogRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(businessDayRoutes, { deps });
      api.register(staffAdminRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(cloudPrntRoutes, {
        deps,
        provider: options.printProvider ?? starCloudPrnt,
        ipThrottle: options.cloudPrntIpThrottle ?? DEFAULT_CLOUDPRNT_IP_THROTTLE,
        confirmIpThrottle:
          options.cloudPrntConfirmIpThrottle ?? DEFAULT_CLOUDPRNT_CONFIRM_IP_THROTTLE,
        rejectedPairThrottle:
          options.cloudPrntRejectedPairThrottle ?? DEFAULT_CLOUDPRNT_REJECTED_PAIR_THROTTLE,
        rejectedThrottle: options.cloudPrntRejectedThrottle ?? DEFAULT_CLOUDPRNT_REJECTED_THROTTLE,
        deviceThrottle: options.cloudPrntDeviceThrottle ?? DEFAULT_CLOUDPRNT_DEVICE_THROTTLE,
        confirmDeviceThrottle:
          options.cloudPrntConfirmDeviceThrottle ?? DEFAULT_CLOUDPRNT_CONFIRM_DEVICE_THROTTLE,
      });
      api.register(voiceRetellRoutes, voiceRoutesOptions(options, deps));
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

// Die Hintergrund-Schleifen im Serverprozess, je nur mit ihrer Option: Verteiler, Loeschfrist-Durchsicht,
// Aufraeum-Takt der Angebote, Waechter ueber Druck und Telefon-Anbieter und die Takte der Module. Verteiler und Takte teilen sich das
// Modulverzeichnis der App.
function registerBackgroundLoops(
  app: FastifyInstance,
  deps: ApiDeps,
  options: BuildAppOptions,
  errorReport: ErrorReportPoint,
): void {
  let shared = options.registry;
  const registry = (): EventRegistry =>
    (shared ??= createModuleRegistry({ report: errorReport, now: () => deps.now() }));
  if (options.dispatch !== undefined) {
    registerDispatchLoop(app, deps, options.dispatch, errorReport, registry());
  }
  if (options.timers !== undefined) {
    registerTimerLoops(app, deps, options.timers, errorReport, registry());
  }
  if (options.retention !== undefined) {
    registerRetentionLoop(app, deps, options.retention, errorReport);
  }
  if (options.quoteCleanup !== undefined) {
    registerQuoteCleanupLoop(app, deps, options.quoteCleanup, errorReport);
  }
  if (options.printWatch !== undefined) {
    registerPrintWatchLoop(app, deps, options.printWatch, errorReport);
  }
  if (options.voiceProviderWatch !== undefined) {
    registerVoiceProviderWatch(app, deps, options.voiceProviderWatch, errorReport);
  }
}

// Startet mit `ready` und endet mit `close` wie der Verteiler; die Uhr ist die der App. Die Meldungen baut der Takt
// selbst, nur aus IDs und festen Werten.
function registerPrintWatchLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  printWatch: PrintWatchOptions,
  errorReport: ErrorReportPoint,
): void {
  const listTenants = printWatch.listTenants;
  const loop = createPrintWatchLoop({
    initialDelayMs: printWatch.initialDelayMs,
    intervalMs: printWatch.intervalMs,
    log: app.log,
    report: errorReport,
    runPass: () =>
      runPrintWatchPass({
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(printWatch.ticker === undefined ? {} : { ticker: printWatch.ticker }),
    ...(printWatch.closeTimeoutMs === undefined
      ? {}
      : { closeTimeoutMs: printWatch.closeTimeoutMs }),
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}

// Startet mit `ready` und endet mit `close`; die Uhr ist die der App.
function registerVoiceProviderWatch(
  app: FastifyInstance,
  deps: ApiDeps,
  settings: VoiceProviderWatchSettings,
  errorReport: ErrorReportPoint,
): void {
  const watch = createVoiceProviderWatch({
    ...settings,
    now: () => deps.now(),
    log: app.log,
    report: errorReport,
  });
  app.addHook('onReady', async () => {
    watch.start();
  });
  app.addHook('onClose', async () => {
    watch.stop();
  });
}

// Startet mit `ready`, nicht beim Bauen, und endet mit `close`; die Uhr ist die der App.
function registerDispatchLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  dispatch: DispatchOptions,
  errorReport: ErrorReportPoint,
  registry: EventRegistry,
): void {
  const listTenants = dispatch.listTenants;
  const loop = createDispatchLoop({
    intervalMs: dispatch.intervalMs,
    log: app.log,
    runPass: () =>
      runDispatchPass(registry, {
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(dispatch.ticker === undefined ? {} : { ticker: dispatch.ticker }),
    ...(dispatch.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: dispatch.closeTimeoutMs }),
    onFinalFailure: (failure) => {
      errorReport.server('server.dispatch_failed', null, {
        route: NO_ROUTE,
        tenantId: failure.tenantId,
        eventId: failure.eventId,
        ...(failure.orderId === null ? {} : { orderId: failure.orderId }),
        ...(failure.moduleKey === null ? {} : { module: failure.moduleKey }),
        errorType: failure.errorClass ?? failure.reason,
        ...('sqlstate' in failure ? { errorCode: failure.sqlstate } : {}),
      });
    },
    onPassFailure: (failure) => {
      errorReport.server('server.dispatch_failed', null, {
        route: NO_ROUTE,
        errorType: failure.reason,
        ...(failure.reason === 'tenant_failed' ? { tenantId: failure.tenantId } : {}),
        ...(failure.sqlstate === undefined ? {} : { errorCode: failure.sqlstate }),
      });
    },
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}

// Meldungsart je Takt (Takt-Namen sind ueber alle Module eindeutig): Mehrere Takte eines Moduls melden so getrennt.
// Meldungen, gescheiterte Restaurants und gescheiterte Durchlaeufe eines Takts gehen unter derselben Art; ein Takt ohne
// eigene Art steht nur im Log.
const TIMER_REPORT_KINDS: Readonly<Partial<Record<string, ServerErrorKind>>> = {
  print_timeout: 'server.print_unacknowledged_skipped',
  voice_sync: 'server.voice_sync_failed',
  voice_fallback_sync: 'server.voice_sync_failed',
  voice_call_audit: 'server.voice_metering_gap',
  voice_drift: 'server.voice_config_drift',
  voice_fallback_drift: 'server.voice_config_drift',
};

// Je Takt eine Schleife in seinem eigenen Abstand; startet mit `ready` und endet mit `close` wie der Verteiler, die Uhr
// ist die der App. Gemeldet werden nur Restaurant, Modul, Code oder Grund und SQLSTATE; der HTTP-Status steht nur im Log.
function registerTimerLoops(
  app: FastifyInstance,
  deps: ApiDeps,
  timers: TimerOptions,
  errorReport: ErrorReportPoint,
  registry: EventRegistry,
): void {
  const loops = registry.timers().map((timer) => {
    const kind = TIMER_REPORT_KINDS[timer.name];
    const report = (context: ServerErrorContext): void => {
      if (kind === undefined) return;
      errorReport.server(kind, null, { route: NO_ROUTE, module: timer.moduleKey, ...context });
    };
    return createTimerLoop({
      intervalMs: timer.intervalMs,
      log: app.log,
      runPass: (deliver) =>
        runTimerPass(registry, {
          now: () => deps.now(),
          names: [timer.name],
          onNotice: deliver.notice,
          onLog: deliver.log,
          onFailure: deliver.failure,
        }),
      ...(timers.ticker === undefined ? {} : { ticker: timers.ticker }),
      ...(timers.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: timers.closeTimeoutMs }),
      onNotice: (notice) => {
        report({ tenantId: notice.tenantId, errorType: notice.code });
      },
      onFailure: (failure) => {
        report({
          errorType: failure.reason,
          ...('tenantId' in failure ? { tenantId: failure.tenantId } : {}),
          ...(failure.sqlstate === undefined ? {} : { errorCode: failure.sqlstate }),
        });
      },
    });
  });
  app.addHook('onReady', async () => {
    for (const loop of loops) loop.start();
  });
  app.addHook('onClose', async () => {
    for (const loop of loops) await loop.stop();
  });
}

// Startet mit `ready` und endet mit `close` wie der Verteiler; die Uhr ist die der App.
function registerRetentionLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  retention: RetentionOptions,
  errorReport: ErrorReportPoint,
): void {
  const listTenants = retention.listTenants;
  const loop = createRetentionLoop({
    initialDelayMs: retention.initialDelayMs,
    intervalMs: retention.intervalMs,
    log: app.log,
    runPass: () =>
      runRetentionPass({
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(retention.ticker === undefined ? {} : { ticker: retention.ticker }),
    ...(retention.closeTimeoutMs === undefined ? {} : { closeTimeoutMs: retention.closeTimeoutMs }),
    onFailure: (failure) => {
      errorReport.server('server.retention_failed', null, {
        route: NO_ROUTE,
        errorType: failure.reason,
        ...('tenantId' in failure ? { tenantId: failure.tenantId } : {}),
        ...('sqlstate' in failure && failure.sqlstate !== undefined
          ? { errorCode: failure.sqlstate }
          : {}),
      });
    },
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}

// Startet mit `ready` und endet mit `close` wie die Loeschfrist-Durchsicht; die Uhr ist die der App.
function registerQuoteCleanupLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  quoteCleanup: QuoteCleanupOptions,
  errorReport: ErrorReportPoint,
): void {
  const listTenants = quoteCleanup.listTenants;
  const loop = createQuoteCleanupLoop({
    initialDelayMs: quoteCleanup.initialDelayMs,
    intervalMs: quoteCleanup.intervalMs,
    log: app.log,
    report: errorReport,
    runPass: () =>
      runOrderQuoteCleanup({
        now: () => deps.now(),
        ...(listTenants === undefined ? {} : { listTenants }),
      }),
    ...(quoteCleanup.ticker === undefined ? {} : { ticker: quoteCleanup.ticker }),
    ...(quoteCleanup.closeTimeoutMs === undefined
      ? {}
      : { closeTimeoutMs: quoteCleanup.closeTimeoutMs }),
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}

// Meldeweg (ADR 0060): Anschlussstelle am Logger der App, Meldepunkt als Dekoration, Takt fuer Sammelnachrichten.
// Faellt eine ruhende Datenbank-Verbindung weg, meldet der Pool das zusaetzlich zur Logzeile. Ohne Logziel bleibt
// diese Zeile auf stderr, damit der Wegfall einer Verbindung nie unsichtbar ist.
function registerErrorReporting(
  app: FastifyInstance,
  options: BuildAppOptions,
  deps: ApiDeps,
): ErrorReportPoint {
  const reporter =
    options.errorReporter?.(app.log) ?? createLogReporter({ log: app.log, now: deps.now });
  const previous = options.appVersion?.previous;
  const errorReport = createErrorReportPoint({
    reporter,
    log: app.log,
    now: () => deps.now(),
    newId: () => deps.newId(),
    version: options.appVersion?.current ?? 'dev',
    ...(previous === undefined ? {} : { previousVersion: previous }),
  });
  app.decorate('errorReport', errorReport);
  registerErrorReportFlush(app, reporter);
  if (options.log !== undefined) {
    setDatabaseErrorLog((entry) => {
      // `name` ist die Fehlerklasse, kein Personenname; unter diesem Feldnamen schwaerzte der Logger sie.
      const { name, ...rest } = entry;
      app.log.error({ ...rest, error_name: name }, 'database connection error');
      if (entry.event !== 'db_pool_idle_error') return;
      errorReport.server('server.db_idle_connection', null, {
        errorType: entry.name,
        ...(entry.code === undefined ? {} : { errorCode: entry.code }),
      });
    });
  }
  return errorReport;
}

// Nur feste Felder an den Meldeweg; ein Scheitern dort aendert die Antwort nie (ADR 0060 Abschnitt 6). Die
// Geraete-ID bleibt bei Serverfehlern draussen: sie steht nur in den Zeilen der Geraete-Meldungen (ADR 0036
// bleibt sonst unberuehrt).
function reportUnexpected(
  errorReport: ErrorReportPoint,
  request: FastifyRequest,
  error: unknown,
): void {
  const orderId = orderIdOf(request);
  errorReport.server('server.unexpected', error, {
    route: request.routeOptions.url ?? UNMATCHED_ROUTE,
    ...(request.auth === null ? {} : { tenantId: request.auth.tenantId }),
    ...(orderId === undefined ? {} : { orderId }),
  });
}

// Faellige Sammelnachrichten im Minutentakt; beim Herunterfahren noch laufende Sendungen abwarten. Der Takt haelt
// den Prozess nicht am Leben.
function registerErrorReportFlush(app: FastifyInstance, reporter: ReportingOutlet): void {
  const { flush, idle, close } = reporter;
  let timer: ReturnType<typeof setInterval> | undefined;
  if (flush !== undefined) {
    app.addHook('onReady', async () => {
      timer = setInterval(() => flush(), ERROR_REPORT_FLUSH_MS);
      timer.unref();
    });
  }
  // Beim Herunterfahren gehen faellige Sammelnachrichten und Zurueckgehalten-Zahlen noch hinaus.
  app.addHook('onClose', async () => {
    clearInterval(timer);
    if (close !== undefined) {
      await close();
      return;
    }
    flush?.();
    if (idle !== undefined) await idle();
  });
}
