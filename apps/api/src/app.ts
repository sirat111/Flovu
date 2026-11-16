import fastifyStatic from '@fastify/static';
import { ORDER_LIST_LIMIT, runDispatchPass, type EventRegistry } from '@fluvo/core';
import { setDatabaseErrorLog } from '@fluvo/db';
import { starCloudPrnt, type PrintProvider } from '@fluvo/module-printing';
import { fastify, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { createServer as createHttpsServer } from 'node:https';
import { defaultDeps, type ApiDeps } from './deps.js';
import { createDispatchLoop, type Ticker } from './dispatch-loop.js';
import { loggerOptions, type LogTarget } from './logger.js';
import { createModuleRegistry } from './modules.js';
import { createProxyGate, frameworkErrors, proxyTrust, type ProxyGate } from './proxy.js';
import { authPlugin } from './plugins/auth.js';
import { corsOriginsFromEnv, securityHeadersPlugin } from './plugins/security-headers.js';
import { nullMailProvider } from './mail/null-mail-provider.js';
import { authRoutes } from './routes/auth.js';
import { businessDayRoutes } from './routes/business-days.js';
import { cloudPrntRoutes } from './routes/cloudprnt.js';
import { invitationRoutes } from './routes/invitations.js';
import { deliveryRoutes } from './routes/delivery.js';
import { healthRoutes } from './routes/health.js';
import { menuRoutes } from './routes/menu.js';
import { orderRoutes } from './routes/orders.js';
import { menuItemRoutes } from './routes/menu-items.js';
import { ownerMenuRoutes } from './routes/owner-menu.js';
import { ownerDeliveryZoneRoutes } from './routes/owner-delivery-zones.js';
import { ownerTenantProfileRoutes } from './routes/owner-tenant-profile.js';
import { incompleteOrderRoutes } from './routes/incomplete-orders.js';
import { ownerLogRoutes } from './routes/owner-log.js';
import { ownerOpeningHoursRoutes } from './routes/owner-opening-hours.js';
import { sessionRoutes } from './routes/session.js';
import { staffAdminRoutes } from './routes/staff-admin.js';
import {
  createIpThrottle,
  createKeyedThrottle,
  createThrottle,
  createWindowGate,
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

// Takt des Outbox-Verteilers (ADR 0056 Punkt 2). `registry` und `listTenants` ersetzen Tests und die
// Vorfuehrung; ohne Angabe gelten die Module des Servers und der Rundblick ueber alle Tenants.
export interface DispatchOptions {
  readonly intervalMs: number;
  readonly ticker?: Ticker;
  readonly closeTimeoutMs?: number;
  readonly registry?: EventRegistry;
  readonly listTenants?: () => Promise<readonly string[]>;
}

export interface BuildAppOptions {
  readonly deps?: ApiDeps;
  readonly corsOrigins?: ReadonlySet<string>;
  // Ordner der gebauten Staff-App; gesetzt liefert der Server sie same-origin aus (ADR 0035 Punkt 2).
  readonly staticDir?: string;
  readonly log?: LogTarget;
  readonly tls?: { readonly key: Buffer; readonly cert: Buffer };
  // Betriebsart hinter dem Tuersteher (ADR 0061): seine eine Adresse. Gesetzt glaubt die App die
  // Absender-Angabe nur von ihm und nimmt sonst nur Loopback an; ohne Angabe wie bisher.
  readonly trustedProxy?: string;
  // Drossel fuer die oeffentlichen Anmelde-Lesewege (ADR 0036 D2). Ohne Angabe gilt der Standard unten.
  readonly throttle?: ThrottleConfig;
  // Stufe je Quell-IP vor dieser Drossel, ohne globalen Deckel. Ohne Angabe gilt der Standard unten.
  readonly signInIpThrottle?: IpThrottleConfig;
  // Drossel abgelehnter Betreiber-Schluessel je Quell-IP. Ohne Angabe gilt der Standard unten.
  readonly operatorKeyThrottle?: IpThrottleConfig;
  // Drossel der Rufnummern-Suche (ADR 0036 D2). Ohne Angabe gilt der Standard unten.
  readonly searchThrottle?: KeyedThrottleConfig;
  // Drossel der Bestell-Vorschau, eigene Instanz neben der Suche. Ohne Angabe gilt der Standard unten.
  readonly previewThrottle?: KeyedThrottleConfig;
  // Drossel des Stands für den Internetausfall; ohne Angabe `DEFAULT_OUTAGE_SNAPSHOT_THROTTLE`.
  readonly outageSnapshotThrottle?: KeyedThrottleConfig;
  // Drosseln von „Ändern“ und „Notiz“, je eine eigene Instanz; ohne Angabe `DEFAULT_ORDER_WRITE_THROTTLE`.
  readonly amendThrottle?: KeyedThrottleConfig;
  readonly noteThrottle?: KeyedThrottleConfig;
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
  // Obergrenze der Bestelllisten. Ohne Angabe gilt die des Kerns.
  readonly orderListLimit?: number;
  // Ohne Angabe laeuft kein Verteiler-Takt: inject()-Tests ziehen keine Hintergrund-Schleife mit.
  readonly dispatch?: DispatchOptions;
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

// Pflege-Hinweise der Karte je Tenant: genug fuer jede gepflegte Karte, gedeckelt gegen eine Flut.
const DEFAULT_MAINTENANCE_NOTES_PER_TENANT = 200;

// Unter /api antwortet nie die App: ein Tippfehler im API-Pfad soll ein 404 sein, kein HTML.
function isApiPath(url: string): boolean {
  const path = url.split('?', 1)[0] ?? '';
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`);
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
    requestIdHeader: false,
    trustProxy,
    frameworkErrors: frameworkErrors(gate),
  } as const;
  const tls = options.tls;
  if (tls === undefined) return base;
  // https.Server erfuellt den Typ von http.Server, Fastify bleibt dadurch beim Standard-Servertyp.
  return {
    ...base,
    serverFactory: (handler) => createHttpsServer({ key: tls.key, cert: tls.cert }, handler),
  };
}

function proxyGateFor(options: BuildAppOptions, now: () => Date): ProxyGate | undefined {
  return options.trustedProxy === undefined
    ? undefined
    : createProxyGate(options.trustedProxy, now);
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const deps = options.deps ?? defaultDeps();
  const allowedOrigins = options.corsOrigins ?? corsOriginsFromEnv(process.env.FLUVO_CORS_ORIGINS);
  const staticDir = options.staticDir;
  // Eine Drossel-Instanz je App: ihr Zustand lebt im Prozess und wird von allen Requests geteilt.
  const throttle = createThrottle(options.throttle ?? DEFAULT_THROTTLE);
  const searchThrottle = createKeyedThrottle(options.searchThrottle ?? DEFAULT_SEARCH_THROTTLE);
  const previewThrottle = createKeyedThrottle(options.previewThrottle ?? DEFAULT_PREVIEW_THROTTLE);
  const outageSnapshotThrottle = createKeyedThrottle(
    options.outageSnapshotThrottle ?? DEFAULT_OUTAGE_SNAPSHOT_THROTTLE,
  );
  const amendThrottle = createKeyedThrottle(options.amendThrottle ?? DEFAULT_ORDER_WRITE_THROTTLE);
  const noteThrottle = createKeyedThrottle(options.noteThrottle ?? DEFAULT_ORDER_WRITE_THROTTLE);
  const streetSearchThrottle = createKeyedThrottle(
    options.streetSearchThrottle ?? DEFAULT_STREET_SEARCH_THROTTLE,
  );
  const menuSearchThrottle = createKeyedThrottle(
    options.menuSearchThrottle ?? DEFAULT_MENU_SEARCH_THROTTLE,
  );
  const ownerMenuThrottle = createKeyedThrottle(
    options.ownerMenuThrottle ?? DEFAULT_OWNER_MENU_THROTTLE,
  );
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
  const gate = proxyGateFor(options, deps.now);
  const app = fastify(serverOptions(options, gate));

  // Vor allem anderen: im Betrieb hinter dem Tuersteher redet nur er (und die Sonde ueber Loopback) mit fluvo.
  if (gate !== undefined) app.addHook('onRequest', gate.onRequest);

  // Ohne Logziel bleibt die Zeile auf stderr, damit der Wegfall einer Verbindung nie unsichtbar ist.
  if (options.log !== undefined) {
    setDatabaseErrorLog((entry) => {
      app.log.error(entry, 'database connection error');
    });
  }

  // Fastify-eigene Client-Fehler behalten ihren Status und Code, aber nie Meldung oder Eingabe.
  app.setErrorHandler(async (error: unknown, request, reply) => {
    const client = clientError(error);
    if (client !== undefined) {
      return reply.code(client.status).send({ error: 'bad_request', code: client.code });
    }
    // Ohne diese Zeile bliebe ein Serverfehler im Betrieb unsichtbar; der Serializer kuerzt auf Typ/Code.
    request.log.error({ err: error }, 'request failed');
    return reply.code(500).send({ error: 'internal_error' });
  });
  // Der Standard-404 wuerde Methode und Pfad zurueckspiegeln. Mit ausgelieferter App bekommen
  // Seitenaufrufe ausserhalb /api die App-Huelle (SPA-Rueckfall); die App waehlt die Ansicht selbst.
  app.setNotFoundHandler(async (request, reply) => {
    const wantsApp =
      staticDir !== undefined &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      !isApiPath(request.url);
    if (wantsApp) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'not_found' });
  });

  app.register(securityHeadersPlugin, { allowedOrigins });
  app.register(authPlugin, { now: deps.now });

  if (staticDir !== undefined) {
    // `wildcard: false`: nur beim Start vorhandene Dateien bekommen eine Route, alles andere landet
    // im 404-Handler oben. Kein Dateisystem-Zugriff fuer beliebige Pfade.
    app.register(fastifyStatic, { root: staticDir, wildcard: false });
  }

  // Ein Star-Drucker fragt beim Start an der Wurzel nach Einstellungen vom Server. fluvo liefert keine; ohne diese
  // Route bekaeme er mit ausgelieferter App den SPA-Rueckfall (index.html) und laese HTML als Einstellungen.
  app.get('/cloudprnt-setting.json', async (_request, reply) =>
    reply.code(404).send({ error: 'not_found' }),
  );

  app.register(
    async (api) => {
      api.register(healthRoutes, { deps, throttle: healthThrottle });
      api.register(authRoutes, { deps, throttle, throttleByIp: throttleSignInByIp });
      api.register(sessionRoutes, { deps });
      api.register(invitationRoutes, {
        deps,
        mail: deps.mail ?? nullMailProvider,
        throttle,
        throttleByIp: throttleSignInByIp,
        rejectedOperatorKeys,
        rejectedOperatorKeyWarning,
      });
      api.register(orderRoutes, {
        deps,
        listLimit: options.orderListLimit ?? ORDER_LIST_LIMIT,
        searchThrottle,
        previewThrottle,
        outageSnapshotThrottle,
        amendThrottle,
        noteThrottle,
        readThrottle: orderReadThrottle,
      });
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
      api.register(ownerOpeningHoursRoutes, { deps, throttle: ownerMenuThrottle });
      api.register(ownerTenantProfileRoutes, { deps, throttle: ownerMenuThrottle });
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
    },
    { prefix: API_PREFIX },
  );

  if (options.dispatch !== undefined) registerDispatchLoop(app, deps, options.dispatch);

  return app;
}

// Startet mit `ready`, nicht beim Bauen, und endet mit `close`; die Uhr ist die der App.
function registerDispatchLoop(
  app: FastifyInstance,
  deps: ApiDeps,
  dispatch: DispatchOptions,
): void {
  const registry = dispatch.registry ?? createModuleRegistry();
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
  });
  app.addHook('onReady', async () => {
    loop.start();
  });
  app.addHook('onClose', async () => {
    await loop.stop();
  });
}
