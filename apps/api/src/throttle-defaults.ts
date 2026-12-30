import type { ThrottleProfile } from './server-env.js';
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

// Die Drosseln der App: ihre Einstellungen, ihre Standards mit Begruendung und die Instanzen, die sich ihre Wege teilen.
// Wie eine Drossel zaehlt, steht in `throttle.ts`.

export interface ThrottleOptions {
  // Drossel fuer die oeffentlichen Anmelde-Lesewege (ADR 0036 D2). Ohne Angabe gilt der Standard unten.
  readonly throttle?: ThrottleConfig;
  // Stufe je Quell-IP vor dieser Drossel, ohne globalen Deckel. Ohne Angabe gilt der Standard unten.
  readonly signInIpThrottle?: IpThrottleConfig;
  // Drossel abgelehnter Betreiber-Schluessel je Quell-IP. Ohne Angabe gilt der Standard unten.
  readonly operatorKeyThrottle?: IpThrottleConfig;
  // Drossel abgelehnter Dienst-Schluessel der Website je Absender. Ohne Angabe gilt der Standard unten.
  readonly siteRejectedKeyThrottle?: IpThrottleConfig;
  // Drossel der Vorschau der Website je Internet-Anschluss des Gastes. Ohne Angabe gilt der Standard unten.
  readonly sitePreviewGuestThrottle?: IpThrottleConfig;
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
  // Drossel des oeffentlichen Lesewegs der Karte fuer die Website je Quell-IP (ADR 0078 Punkt 6), eigene Instanz, ohne
  // globalen Deckel. Ohne Angabe gilt der Startwert der Route.
  readonly publicMenuIpThrottle?: IpThrottleConfig;
  // Drosseln der CloudPRNT-Route (ADR 0058): je Quell-IP fuer Abfrage/Abholen und eigens fuer die Bestaetigung,
  // Sperre je Paar aus Quelle und Geraete-ID und Deckel je Quelle auf abgelehnte Ausweise, je Drucker und Restaurant
  // fuer Abfrage/Abholen und eigens fuer die Bestaetigung. Ohne Angabe gelten die Standards unten.
  readonly cloudPrntIpThrottle?: IpThrottleConfig;
  readonly cloudPrntConfirmIpThrottle?: IpThrottleConfig;
  readonly cloudPrntRejectedPairThrottle?: IpThrottleConfig;
  readonly cloudPrntRejectedThrottle?: IpThrottleConfig;
  readonly cloudPrntDeviceThrottle?: KeyedThrottleConfig;
  readonly cloudPrntConfirmDeviceThrottle?: KeyedThrottleConfig;
  // Drossel der Fehlermeldungen der Tablet-App, zaehlt Meldungen. Ohne Angabe gilt der Standard unten.
  readonly clientErrorThrottle?: KeyedThrottleConfig;
  // Drossel des Lebenszeichens vom Annahme-Tablet, eigene Instanz. Ohne Angabe gilt der Standard unten.
  readonly signOfLifeThrottle?: KeyedThrottleConfig;
  // Drosseln dieser Eingaenge: je Quell-IP fuer beide, je Anruf und Restaurant fuer die Funktionsaufrufe, dort die
  // Uebergabe an einen Menschen eigens. Ohne Angabe gelten die Standards der Route.
  readonly voiceIpThrottle?: IpThrottleConfig;
  readonly voiceTenantThrottle?: KeyedThrottleConfig;
  readonly voiceEscalationThrottle?: KeyedThrottleConfig;
}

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

// Standard-Drossel abgelehnter Dienst-Schluessel der Website (ADR 0081 Punkt 2): 10 Ablehnungen je Minute und Absender.
// Die Website selbst schickt den richtigen Schluessel, und der zaehlt nie mit; hier kommt nur an, wer ihn nicht hat.
export const DEFAULT_SITE_REJECTED_KEY_THROTTLE: IpThrottleConfig = {
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Startwerte je Internet-Anschluss des Gastes (ADR 0081 Punkt 6), nachzustellen nach den ersten Wochen: 5 Bestellungen
// und 120 Vorschauen in 10 Minuten. Hinter einem Anschluss sitzt oft ein Haushalt oder ein Buero; die Vorschau rechnet
// bei jeder Aenderung am Warenkorb neu.
export const DEFAULT_SITE_ORDER_GUEST_THROTTLE: IpThrottleConfig = {
  limit: 5,
  windowMs: 600_000,
  maxKeys: 10_000,
};
export const DEFAULT_SITE_PREVIEW_GUEST_THROTTLE: IpThrottleConfig = {
  limit: 120,
  windowMs: 600_000,
  maxKeys: 10_000,
};

// Standard-Drossel des Einloese-Wegs der Zugriffs-Sitzung: 10 je Minute und Adresse. Der Betreiber loest je Besuch
// eines Restaurants ein Ticket ein; ein Ticket hat 256 Bit und gilt eine Minute, die Drossel haelt nur Last fern.
export const DEFAULT_STAFF_ACCESS_REDEEM_IP_THROTTLE: IpThrottleConfig = {
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Standard-Drossel von „Zugriff beenden“: 60 je Minute und Adresse. Der Weg laeuft ohne Sitzungs-Hook und ist damit
// oeffentlich. Ein Mensch beendet seinen Zugriff einmal je Besuch, auch mehrere Geraete hinter einer Adresse bleiben weit
// darunter; die Drossel haelt nur Last fern.
export const DEFAULT_STAFF_ACCESS_END_IP_THROTTLE: IpThrottleConfig = {
  limit: 60,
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

function createPrivacyThrottle(options: ThrottleOptions) {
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
function createOrderWriteThrottles(options: ThrottleOptions) {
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

function createReadThrottles(options: ThrottleOptions) {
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
function createOwnerThrottles(options: ThrottleOptions) {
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
export const DEFAULT_CLOUDPRNT_IP_THROTTLE: IpThrottleConfig = {
  limit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Stufe je Quell-IP fuer die Bestaetigung, eigenes Budget so gross wie das obere: Ein Drucker bestaetigt nie oefter,
// als er abholt, er schoepft es also nie aus — und ein verbrauchtes Abfrage-Budget weist nie eine Bestaetigung ab
// (sonst Doppeldruck). Falsche Ausweise per DELETE bleiben trotzdem je Quelle begrenzt.
export const DEFAULT_CLOUDPRNT_CONFIRM_IP_THROTTLE: IpThrottleConfig = {
  limit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Sperre je Paar aus Quelle und angegebener Geraete-ID: nach 10 Ablehnungen in einer Minute wird dieses Paar bis zum
// Fensterende ohne Nachschlagen abgewiesen, auch mit dem richtigen Schluessel. Das bremst das Raten gegen einen
// Drucker von einer Quelle aus. Ein falsch eingestellter Drucker (12 Versuche je Minute) sperrt nur sich selbst; wer
// von anderswo eine fremde ID beschiesst, sperrt nur sein eigenes Paar, nie den echten Drucker an dessen Adresse.
export const DEFAULT_CLOUDPRNT_REJECTED_PAIR_THROTTLE: IpThrottleConfig = {
  limit: 10,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Deckel je Quelle ueber alle Ablehnungen: nach 60 in einer Minute schlaegt die Route von dieser Quelle bis zum
// Fensterende nichts mehr nach. Das bremst das Raten mit vielen verschiedenen IDs. Was schon an der Paar-Sperre
// scheitert, zaehlt nicht mit: Ein falsch eingestellter Drucker traegt hoechstens die 10 seines Paars bei, erst
// sechs zugleich hinter einer Adresse erreichten den Deckel.
export const DEFAULT_CLOUDPRNT_REJECTED_THROTTLE: IpThrottleConfig = {
  limit: 60,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Je Drucker und Restaurant fuer Abfrage und Abholen: 60 je Minute und Drucker sind das Doppelte der Spitze; 300 je
// Restaurant lassen fuenf Drucker voll arbeiten. Die Stufe begrenzt einen Drucker in einer Schleife, nicht das
// Raten. Der globale Deckel liegt hoeher als bei den Lesewegen der Tablets, weil jeder Drucker dauernd abfragt:
// 30.000 je Minute tragen rund 2.000 Drucker in einem Prozess (ADR 0035).
export const DEFAULT_CLOUDPRNT_DEVICE_THROTTLE: KeyedThrottleConfig = {
  limit: 60,
  tenantLimit: 300,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 30_000,
};

// Je Drucker und Restaurant fuer die Bestaetigung, eigene Instanz mit doppeltem Budget: Ein echter Drucker bestaetigt
// hoechstens so oft, wie er abholt, und erreicht sie nie; ein gueltiger Drucker in einer Schleife hat trotzdem keinen
// ungebremsten Lastweg.
export const DEFAULT_CLOUDPRNT_CONFIRM_DEVICE_THROTTLE: KeyedThrottleConfig = {
  limit: 120,
  tenantLimit: 600,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 60_000,
};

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

// Standard-Drossel des Lebenszeichens vom Annahme-Tablet: Es meldet sich zweimal je Minute und dazu bei jeder Rueckkehr
// in die App, auch mit mehreren Fenstern. 20 je Minute und Geraet liegen weit darueber; jedes Zeichen schreibt eine
// Zeile, mehr ist eine Schleife. Eigener Topf, damit nichts anderes das Tablet fuer die Telefon-KI still macht.
// Schluessel- und globaler Deckel wie oben (Speicher eines Prozesses, ADR 0035).
const DEFAULT_SIGN_OF_LIFE_THROTTLE: KeyedThrottleConfig = {
  limit: 20,
  tenantLimit: 200,
  windowMs: 60_000,
  maxKeys: 10_000,
  globalLimit: 6_000,
};

// Profil `e2e` (`FLOVU_THROTTLE_PROFILE`, nur ohne TLS auf Loopback, siehe server-env.ts): Im Ende-zu-Ende-Lauf
// laufen Hunderte Faelle nacheinander ueber ein Geraet und eine Adresse; jeder laedt die Seite neu und meldet sich
// an. So schoepften sie die Budgets eines Tablets in Sekunden aus, und ein Fall scheiterte am Zufall, wie schnell die
// Faelle davor waren. Hier gelten dieselben Fenster und Speichergrenzen, aber hundertmal so viele Treffer. Was die
// Bremsen selbst tun, pruefen die Datenbank-Tests mit eigenen Grenzen. Drucker, Telefon-KI und Betreiber-Schluessel
// bleiben beim Standard: Kein Fall des Laufs spricht sie an. Ohne Profil setzt diese Funktion nichts.
export const E2E_THROTTLE_FACTOR = 100;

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
  ThrottleOptions,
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
  | 'signOfLifeThrottle'
>;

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
    signOfLifeThrottle: widenKeyed(DEFAULT_SIGN_OF_LIFE_THROTTLE),
  };
}

// Alle Drosseln der Wege unter `/api`, gebaut mit der App und nicht erst mit der ersten Anfrage. Drucker und Telefon-KI
// bauen ihre Instanzen in der Route aus den Einstellungen oben.
export function createApiThrottles(options: ThrottleOptions, now: () => Date) {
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
    now,
    'throttle.ip_cap',
  );
  const operatorKeyThrottle = options.operatorKeyThrottle ?? DEFAULT_OPERATOR_KEY_THROTTLE;
  // Die Warnung haengt an einer eigenen Fenster-Schranke, nicht an der des Zaehlers: der meldet erst die
  // Bremsung, hier soll aber schon die ERSTE Ablehnung eines Fensters auffallen — auch ein langsames
  // Durchprobieren unter der Grenze oder eines ueber viele Adressen verteilt.
  const rejectedOperatorKeys = createIpThrottle(operatorKeyThrottle);
  const rejectedOperatorKeyWarning = createWindowGate(operatorKeyThrottle.windowMs);
  const clientErrorThrottle = createKeyedThrottle(
    options.clientErrorThrottle ?? DEFAULT_CLIENT_ERROR_THROTTLE,
  );
  const signOfLifeThrottle = createKeyedThrottle(
    options.signOfLifeThrottle ?? DEFAULT_SIGN_OF_LIFE_THROTTLE,
  );
  return {
    throttle,
    throttleSignInByIp,
    rejectedOperatorKeys,
    rejectedOperatorKeyWarning,
    searchThrottle,
    customerSearchThrottle,
    privacyThrottle,
    previewThrottle,
    outageSnapshotThrottle,
    writeThrottles,
    streetSearchThrottle,
    menuSearchThrottle,
    ownerMenuThrottle,
    aiIntakeThrottles,
    orderReadThrottle,
    masterDataThrottle,
    healthThrottle,
    clientErrorThrottle,
    signOfLifeThrottle,
  };
}

export type ApiThrottles = ReturnType<typeof createApiThrottles>;
