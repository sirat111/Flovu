import { z } from 'zod';
import { SqlStateSchema } from './event-dispatch.js';

// Fehler-Meldeweg (ADR 0060): Server und Tablet-App melden Fehler an einen Meldepunkt im Server. Hinaus geht
// nur eine feste Liste von Feldern. Zwei Datenformen: die Eingangsform des Geraets (nur Werte aus festen
// Listen oder UUIDs, nie freie Zeichenketten) und die interne Meldung, die allein der Server baut.

// Fehlerarten (ADR 0060 Abschnitt 2). Eine Fehlerart ist eine Kennung, nie ein Text aus dem Fehler.
export const SERVER_ERROR_KINDS = [
  'server.unexpected',
  'server.db_idle_connection',
  'server.dispatch_failed',
  // Die taegliche Durchsicht der Loeschfristen braucht einen Menschen (ADR 0066 Abschnitt 6): Durchlauf oder Restaurant
  // gescheitert, offene Bestellung ueber der Frist behalten, offene Rueckruf-Zettel geloescht, kein Restaurant gefunden oder Gefundenes nicht geloescht.
  // Der Grund steht in `error_type`.
  'server.retention_failed',
  // Der Aufraeum-Takt der Angebote (ADR 0070) ist gescheitert, ganz oder fuer ein Restaurant, oder fand kein Restaurant;
  // der Grund steht in `error_type` (`pass_failed`, `tenant_failed`, `no_tenants`).
  'server.quote_cleanup_failed',
  'server.process_unhandled',
  // Ein Druckauftrag liess sich beim Abholen nicht drucken und ist endgueltig `failed`; der Bon kommt nie. Der Grund
  // steht als fester Code in `error_type`, nie die Meldung des Renderns (sie kann Bon-Inhalt tragen).
  'server.print_job_unprintable',
  // Ein Bon wartet zu lange auf den Drucker; die vermutliche Ursache steht in `error_type` (`PRINT_JOB_WAITING_TYPES`).
  // Jeder Auftrag wird einmal gemeldet.
  'server.print_job_waiting',
  // Der Waechter-Takt des Drucks ist gescheitert, ganz oder fuer ein Restaurant, oder hat kein Restaurant gefunden
  // (`PRINT_WATCH_FAILURE_TYPES`).
  'server.print_watch_failed',
  // Der Drucker hat einen abgeholten Bon als fehlgeschlagen bestaetigt; er ist endgueltig `failed`. `error_type` ist
  // fest (`printer_reported_failure`), nie der Statuscode oder Text des Druckers.
  'server.print_job_failed',
  // Ein geänderter Bon (FA-06 4e) oder ein Nachdruck (FA-06 4d) entfiel, weil kein aktiver Drucker da ist — je Ereignis
  // einmal; der Grund steht als fester Code (`no_printer`) in `error_type`. Keine Störung und deshalb nicht gemeldet:
  // eine stornierte oder beendete Bestellung (nur Warnzeile) und ein schon wartender Auftrag, der den heutigen Stand
  // ohnehin druckt.
  'server.print_changed_bon_skipped',
  'server.print_reprint_skipped',
  // Eine Bestellung wurde quittiert, aber ihr erster Bon entfiel, weil kein aktiver Drucker da ist — je Zustellung von
  // `order.acknowledged` einmal, `error_type` fest `no_printer`. Haelt die Ende-Regel den Bon zurueck (storniert oder
  // beendet), gibt es nur eine Info-Zeile.
  'server.print_first_bon_skipped',
  // Eine Bestellung hat niemand quittiert, und auch von selbst kam kein Bon (FA-06 2a): kein aktiver Drucker
  // (`no_printer`, je Vorfall einmal) oder ein gescheiterter Takt (`tenant_failed`, `scan_failed`, `pass_failed`).
  // Eigene Art, damit sie nicht in „quittiert, aber kein Drucker“ untergeht: Hier weiss im Laden niemand Bescheid.
  'server.print_unacknowledged_skipped',
  // Warnungen des Tuerstehers (ADR 0061): Anfrage von einem fremden Socket, unlesbare Absender-Angabe.
  'server.proxy_rejected_socket',
  'server.proxy_unreadable_sender',
  // Eingaenge der Telefon-KI: abgewiesene Signatur, Agent ohne Restaurant, signiertes, aber unbrauchbares
  // Anruf-Ereignis (Grund-Code in `error_type`) und eine Pruefung, die im Kern scheiterte (Fehlerklasse in
  // `error_type`). Jede einzeln gemeldet; der Meldeweg buendelt Wiederholungen mit ihrer Zahl.
  'server.voice_signature_rejected',
  'server.voice_agent_unknown',
  'server.voice_call_event_unusable',
  'server.voice_check_failed',
  // Ein Funktionsaufruf verpasste seine harte Frist und wurde an einen Menschen uebergeben; gedrosselt je Fenster.
  'server.voice_check_deadline',
  // Das Ende eines Anrufs fand das Gespraech gesperrt und wurde mit 503 `busy` abgewiesen, damit Retell es wiederholt;
  // gedrosselt je Fenster. Haeufig heisst: Ablegen und Ende behindern sich, Angebote bleiben womoeglich liegen.
  'server.voice_call_busy',
  // `create_order` konnte nicht rechtzeitig antworten (Frist abgelaufen oder Anruf gesperrt) und bekam 503, damit Retell
  // wiederholt; gedrosselt je Fenster und Restaurant. `error_type` ist ein fester Grund, nie ein Text.
  'server.voice_order_unavailable',
  // `escalate_to_human` bekam aus denselben Gruenden 503: Es steht womoeglich kein Rueckruf-Zettel. Getrennt von der
  // Bestellung, damit nicht die eine Meldung die andere im selben Fenster verdeckt.
  'server.voice_ticket_unavailable',
  // Auch der zweite Versuch von `escalate_to_human` im selben Anruf bekam 503: Die KI stellt dann ohne bestaetigten
  // Zettel durch, und niemand ruft von selbst zurueck. Ungedrosselt, je Anruf einmal; `error_type` wie oben.
  'server.voice_ticket_lost',
  // Ein Anruf endete ohne Bestellung und verwarf dabei mindestens ein noch gueltiges Angebot: Womoeglich ging eine
  // Bestellung verloren. Ungedrosselt, je Anruf einmal; `error_type` ist fest `quote_lost`.
  'server.voice_quote_lost',
  // Eine Anfrage an die Eingaenge der Telefon-KI kam von ausserhalb der Absender-Liste; gedrosselt je Fenster. Viele
  // davon heissen womoeglich, dass Retell seine Absender-Adressen geaendert hat.
  'server.voice_source_foreign',
  // Tuer des Website-Bereichs (ADR 0081 Punkt 2), beide gedrosselt je Fenster: ein fehlender oder falscher
  // Dienst-Schluessel, und ein richtiger ohne brauchbare Internet-Adresse des Gastes. Kommt die zweite von der eigenen
  // Website, ist sie falsch eingestellt, und niemand kann bestellen.
  'server.site_key_rejected',
  'server.site_guest_address_unusable',
  // Der Abgleich-Takt der Telefon-KI braucht einen Menschen: ein Abgleich ist aufgegeben (`failed`, beim Schritt dorthin
  // und einmal taeglich als Erinnerung), eine Sperre ging verloren, ein Restaurant oder der Rundblick scheiterte. In
  // `error_type` steht der Code des Anbieters oder der Grund, nie ein Text; der HTTP-Status steht nur in der Logzeile.
  'server.voice_sync_failed',
  // Der gemeinsame Deckel der Fehlversuche an der Betreiber-Anmeldung ist erreicht (ADR 0071 Punkt 4); bis zum Ende
  // der Minute bekommen alle 429. Ohne Herkunft, Kontoname und Konto-ID.
  'server.operator_sign_in_cap',
  // Fuenf falsche Codes in Folge haben ein Betreiber-Konto hart gesperrt (ADR 0071 Punkt 4); freigeben kann nur der
  // Befehl auf dem Server. Je Eintritt einmal, ohne Herkunft, Kontoname und Konto-ID.
  'server.operator_locked',
  // Das Ende eines Zugriffs auf den Betrieb eines Restaurants steht womoeglich nicht im Betreiber-Protokoll (ADR 0075
  // Punkt 4); der Zugriff ist trotzdem beendet. `error_type` ist fest: `customer_access_ended` (Schreiben gescheitert),
  // `customer_access_end_sink_failed` (eine Stelle nach dem Ende warf) und `customer_access_start_left_open` (ein Beginn
  // steht im Protokoll, und sein ausgleichendes Ende liess sich nicht schreiben oder die Sitzung liess sich danach nicht
  // anlegen), alle mit dem Restaurant, `operator_session_end_failed` (das Beenden des Zugriffs mit dem Ende der
  // Betreiber-Sitzung scheiterte) mit dem Restaurant, falls bekannt, oder `customer_access_shutdown_timed_out` (beim
  // Herunterfahren waren Enden nach der Frist noch nicht geschrieben) ohne sicheres Restaurant. Nie ein Konto.
  'server.operator_audit_failed',
  // Der Aufraeum-Takt der Zugriffe auf den Betrieb eines Restaurants (ADR 0075 Punkt 2) ist gestoert:
  // `account_check_failed` (die Kontopruefung im Takt warf; der Zugriff bleibt, bis sie wieder antwortet) oder
  // `pass_failed` (ein ganzer Durchlauf scheiterte). Je Art und Zeitfenster einmal, ohne Restaurant und Konto.
  'server.customer_access_sweep_failed',
  // Ein Zugriff auf den Betrieb eines Restaurants hat begonnen (ADR 0075 Punkt 6): Hinweis, kein Fehler. Je Beginn
  // einmal, nach dem geschriebenen Beginn; der Meldeweg buendelt und deckelt diese Art nicht, damit jeder Beginn sofort
  // ankommt. `error_type` ist fest `customer_access_started`, Route `none`. Das Restaurant steht nur in der Logzeile,
  // nie in der Nachricht; das Konto nirgends.
  'server.operator_customer_access_started',
  // Die Startprobe des Betreiber-Zugangs (fluvo_operator) fand die Datenbank abweisend oder stumm; der Server laeuft
  // fuer die Restaurants weiter, der Betreiber-Bereich nicht. Nur der SQLSTATE in `error_code`, nie der Fehlertext.
  'server.operator_db_unreachable',
  // Ein Anruf wurde von der Hoechstdauer beim Anbieter abgebrochen; je Anruf einmal, beim ersten festgehaltenen Ende.
  // `error_type` ist fest `max_duration`.
  'server.voice_max_duration',
  // Ein Fehler beim Anbieter oder seiner Telefonie hat einen Anruf beendet oder verhindert; je Anruf einmal, beim
  // ersten festgehaltenen Ende. `error_type` ist der feste neutrale Code (`VOICE_PROVIDER_ERROR_CODES`), nie ein Text.
  'server.voice_provider_error',
  // Der Abgleich der Anrufe mit der Liste des Anbieters fand eine Luecke in der Abrechnung, eine Luecke in seiner
  // eigenen Pruefung, oder er ist gescheitert. `error_type` ist ein fester Grund (`end_missing`, `call_missing`,
  // `end_unknown`, `entry_incomplete`, `entry_invalid`, `call_failed` (gescheiterte Anrufe, die nur der Anbieter kennt),
  // `foreign_call`, `book_failed`; zu einem nachgetragenen Ende wie
  // beim Ende-Ereignis `quote_lost`, `max_duration`, `provider_error`; zur Pruefung `window_gap`, `audit_stale`,
  // `no_progress`) oder der Code des Anbieters bzw. der Grund, aus dem der Takt scheiterte. Je Restaurant-Lauf jeder
  // Grund hoechstens einmal; wie oft er vorkam, steht nur im Log.
  'server.voice_metering_gap',
  // Die veroeffentlichte Einrichtung eines Agenten beim Anbieter weicht vom Soll-Stand ab, ihre Pruefung bleibt aus,
  // oder ihr Abgleich scheiterte. `error_type` ist ein fester Grund (`verify_mismatch`, `foreign_publish`, `not_found`;
  // `drift_overdue`, `publish_pending_stale`, `restored_version_stale`) oder der Code des Anbieters bzw. der Grund, aus dem der Takt scheiterte.
  // Nur gemeldet, nicht repariert.
  'server.voice_config_drift',
  // Der Notfall-Agent hob ab, ohne dass der Server ihn vor dem Abheben gewaehlt hatte: Unser Server antwortete nicht,
  // zu spaet oder leer (E20). Je Anruf einmal, beim ersten festgehaltenen Ende (beide Agenten melden nur `call_ended`),
  // mit Restaurant und ohne Rufnummer.
  'server.voice_webhook_fallback',
  // Das Entscheiden vor dem Abheben scheiterte unerwartet; der Anrufer bekam trotzdem eine leere Antwort. Gedrosselt je
  // Fenster; `error_type` ist die Fehlerklasse, bei einem Datenbankfehler steht der SQLSTATE in `error_code`. Nie Text
  // oder Rufnummer (Regel 8). Fest sind `deadline` (das Entscheiden dauerte laenger als die Frist) und
  // `agent_unpublished` (ein Agent wurde nie veroeffentlicht und nimmt nicht an) oder `agent_missing` (es gibt keinen);
  // beide je Restaurant einmal je Fenster.
  'server.voice_inbound_failed',
  // Eine signierte Frage vor dem Abheben war kein JSON oder hatte eine unbrauchbare Form; der Anrufer bekam die leere
  // Antwort. Gedrosselt je Fenster; `error_type` ist ein fester Grund (`unreadable`, `malformed`), nie ein Inhalt.
  'server.voice_inbound_unusable',
  // Der Telefon-Anbieter antwortet seit mindestens drei Proben in Folge nicht richtig; je Ausfall einmal, dann alle sechs
  // Stunden. `error_type` ist der Code des Anbieters (`unauthorized` heisst: der Schluessel gilt nicht mehr) oder
  // `probe_failed` (die Probe selbst warf), nie ein Text. Ohne Restaurant, denn der Ausfall trifft alle.
  'server.voice_provider_down',
  // Die lauschende Verbindung der Live-Meldung (ADR 0076 Punkt 3): `error_type` ist fest. `connection_lost` heisst, sie
  // steht nicht und verbindet sich selbst neu, je Ausfall einmal; die Tablets fragen so lange selbst nach.
  // `payload_unreadable` (ein Signal ohne lesbare Restaurant-Kennung) und `subscriber_failed` deuten auf einen Fehler im
  // Code. Nie mit Inhalt oder Zugangsdaten.
  'server.live_signals_failed',
] as const;
export const CLIENT_ERROR_KINDS = [
  'client.schema_mismatch',
  'client.unexpected',
  'client.transport_listener',
  'client.outage_snapshot',
  // Live-Meldung (ADR 0076): Das Tablet kann keinen Ton abspielen, neue Bestellungen klingeln dort nicht.
  'client.sound_unavailable',
  // Das Tablet haelt den Bildschirm nicht an (kann es nicht oder lehnt ab, etwa bei schwachem Akku).
  'client.wake_lock_failed',
  // Der Server nimmt das Lebenszeichen des Tablets trotz Verbindung nicht an. Haelt das an, gilt das Restaurant als
  // nicht erreichbar, und die Telefon-KI gibt jeden Anruf weiter, obwohl jemand da ist.
  'client.sign_of_life_failed',
] as const;

export const ServerErrorKindSchema = z.enum(SERVER_ERROR_KINDS);
export type ServerErrorKind = z.infer<typeof ServerErrorKindSchema>;
// Ursache eines zu lange wartenden Bons, aus dem Zustand seines Druckers: `job_waiting` bei einem Drucker ohne Fehler,
// `printer_revoked` wenn der Drucker inzwischen widerrufen ist.
export const PRINT_JOB_WAITING_TYPES = [
  'printer_silent',
  'paper_out',
  'cover_open',
  'printer_fault',
  'job_waiting',
  'printer_revoked',
] as const;
export const PrintJobWaitingTypeSchema = z.enum(PRINT_JOB_WAITING_TYPES);
export type PrintJobWaitingType = z.infer<typeof PrintJobWaitingTypeSchema>;

// `no_tenants`: Der Rundblick fand kein Restaurant; dann bewacht der Takt nichts.
export const PRINT_WATCH_FAILURE_TYPES = ['pass_failed', 'tenant_failed', 'no_tenants'] as const;
export const PrintWatchFailureTypeSchema = z.enum(PRINT_WATCH_FAILURE_TYPES);
export type PrintWatchFailureType = z.infer<typeof PrintWatchFailureTypeSchema>;

export const ClientErrorKindSchema = z.enum(CLIENT_ERROR_KINDS);
export type ClientErrorKind = z.infer<typeof ClientErrorKindSchema>;
export const ErrorKindSchema = z.enum([...SERVER_ERROR_KINDS, ...CLIENT_ERROR_KINDS]);
export type ErrorKind = z.infer<typeof ErrorKindSchema>;

export const ErrorSourceSchema = z.enum(['server', 'client']);
export type ErrorSource = z.infer<typeof ErrorSourceSchema>;

// Fehlertypen, die das Geraet nennen darf: Namen eingebauter Fehlerklassen des Browsers und der App.
// Alles andere meldet die App als `other`; der Name eines fremden Fehlers geht nie hinaus.
export const CLIENT_ERROR_TYPES = [
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'URIError',
  'EvalError',
  'AggregateError',
  'ZodError',
  'AbortError',
  'TimeoutError',
  'NetworkError',
  'QuotaExceededError',
  'InvalidStateError',
  'NotFoundError',
  'NotAllowedError',
  'SecurityError',
  'DataError',
  'DataCloneError',
  'ConstraintError',
  'TransactionInactiveError',
  'ReadOnlyError',
  'VersionError',
  'UnknownError',
  'other',
] as const;
export const ClientErrorTypeSchema = z.enum(CLIENT_ERROR_TYPES);
export type ClientErrorType = z.infer<typeof ClientErrorTypeSchema>;

// Ohne passendes Muster steht dieser feste Wert statt der echten Adresse (die Kennungen tragen koennte).
export const UNMATCHED_ROUTE = 'unmatched';
// Fehler ausserhalb einer Anfrage (Ereignis-Weg, Datenbank-Pool, Prozess) haben keine Route.
export const NO_ROUTE = 'none';
// Fehler der Tablet-App ausserhalb eines API-Aufrufs (Ansicht, Service Worker, Speicher).
export const APP_ROUTE = 'app';

// Routen-Muster, die die Tablet-App melden darf: die API-Wege, die sie aufruft. Ein Test haelt die Liste
// gegen die registrierten Routen des Servers.
export const CLIENT_API_ROUTES = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/people',
  '/api/business-days/close',
  '/api/business-days/closing',
  '/api/business-days/today',
  '/api/callback-tickets',
  '/api/callback-tickets/:id/resolve',
  '/api/closures',
  '/api/closures/:id/remove',
  '/api/customers/search',
  '/api/delivery-places',
  '/api/delivery-zones',
  '/api/delivery-zones/:id',
  '/api/delivery-zones/:id/archive',
  '/api/devices',
  '/api/devices/:id/revoke',
  '/api/devices/sign-of-life',
  '/api/health',
  '/api/incomplete-orders/review',
  '/api/invitations/redeem',
  '/api/live/state',
  '/api/live/stream',
  '/api/menu',
  '/api/menu/categories',
  '/api/menu/categories/:id/archive',
  '/api/menu/categories/:id/name',
  '/api/menu/categories/:id/position',
  '/api/menu/categories/:id/sizes',
  '/api/menu/choice-groups/:id/archive',
  '/api/menu/choice-groups/:id/choices',
  '/api/menu/choice-groups/:id/name',
  '/api/menu/choices/:id',
  '/api/menu/choices/:id/archive',
  '/api/menu/ingredients/:id',
  '/api/menu/ingredients/:id/archive',
  '/api/menu/items',
  '/api/menu/items/:id/archive',
  '/api/menu/items/:id/availability',
  '/api/menu/items/:id/choice-groups',
  '/api/menu/items/:id/choice-groups/copy',
  '/api/menu/items/:id/details',
  '/api/menu/items/:id/ingredients',
  '/api/menu/items/:id/legal',
  '/api/menu/items/:id/options',
  '/api/menu/items/:id/prices',
  '/api/menu/items/:id/restore',
  '/api/menu/items/:id/single-price',
  '/api/menu/items/:id/single-price/size',
  '/api/menu/items/:id/size-price',
  '/api/menu/items/:id/size-price/remove',
  '/api/menu/maintenance',
  '/api/menu/options/:id/prices',
  '/api/menu/search',
  '/api/menu/sizes/:id/archive',
  '/api/menu/sizes/:id/name',
  '/api/menu/sizes/:id/position',
  '/api/offer-holidays',
  '/api/offer-holidays/:id/archive',
  '/api/offers',
  '/api/offers/combos',
  '/api/offers/combos/:id',
  '/api/offers/combos/toppings',
  '/api/offers/:id',
  '/api/offers/:id/active',
  '/api/offers/:id/archive',
  '/api/opening-hours',
  '/api/opening-hours/:weekday',
  '/api/orders',
  '/api/orders/:id',
  '/api/orders/:id/acknowledge',
  '/api/orders/:id/advance',
  '/api/orders/:id/amend',
  '/api/orders/:id/cancel',
  '/api/orders/:id/delivery-address',
  '/api/orders/:id/history',
  '/api/orders/:id/note',
  '/api/orders/:id/print-copies',
  '/api/orders/:id/time',
  '/api/orders/outage-snapshot',
  '/api/orders/preview',
  '/api/orders/search',
  '/api/owner-log',
  '/api/owner-log/orders/:id',
  '/api/owner/retention',
  '/api/pickup-time',
  '/api/printing/status',
  '/api/privacy/erase',
  '/api/privacy/search',
  '/api/session',
  '/api/streets/search',
  '/api/tenant-profile',
  '/api/users',
  '/api/users/:id/deactivate',
  '/api/users/:id/pin',
] as const;
export const ClientErrorRouteSchema = z.enum([APP_ROUTE, UNMATCHED_ROUTE, ...CLIENT_API_ROUTES]);
export type ClientErrorRoute = z.infer<typeof ClientErrorRouteSchema>;

// Build-Kennung der App bzw. des Servers (dieselbe Form wie `FLOVU_APP_VERSION` beim Bau).
export const AppVersionSchema = z.string().regex(/^[0-9A-Za-z][0-9A-Za-z._-]{0,39}$/);
export const UNKNOWN_VERSION = 'unknown';

// Obergrenzen der Eingangsform: Meldungen je Anfrage und die vom Geraet genannte Anzahl.
export const MAX_CLIENT_REPORTS_PER_REQUEST = 5;
export const MAX_CLIENT_REPORT_COUNT = 1_000;

// Eingangsform einer Meldung des Geraets (ADR 0060 Abschnitt 3). Tenant, Geraet, Quelle und Zeit kann das
// Geraet nicht schicken; der Server setzt sie aus der Anmeldung und seiner Uhr. Die Fassung wird nur
// angenommen, wenn sie dem Server bekannt ist, sonst gilt `unknown`.
export const ClientErrorReportSchema = z.strictObject({
  kind: ClientErrorKindSchema,
  error_type: ClientErrorTypeSchema,
  route: ClientErrorRouteSchema,
  version: AppVersionSchema,
  order_id: z.uuid().optional(),
  // Nur ein Hinweis: zaehlt nie fuer Drossel, Deckel oder die Haeufigkeit eines Buendels.
  count: z.number().int().min(1).max(MAX_CLIENT_REPORT_COUNT),
});
export type ClientErrorReport = z.infer<typeof ClientErrorReportSchema>;

export const ClientErrorReportBatchSchema = z.strictObject({
  reports: z.array(ClientErrorReportSchema).min(1).max(MAX_CLIENT_REPORTS_PER_REQUEST),
});
export type ClientErrorReportBatch = z.infer<typeof ClientErrorReportBatchSchema>;

// Fehlertyp einer Meldung: bei Quelle `client` ein Wert aus der Liste oben, bei Quelle `server` der Name der
// Fehlerklasse aus dem Code — Buchstabe am Anfang, kurz, ohne lange Ziffernfolgen (die koennten eine
// Rufnummer oder Kennung tragen).
export const ErrorTypeSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine((value) => !/\d{4}/.test(value));
export const UNKNOWN_ERROR_TYPE = 'unknown';

// Routen-Muster aus dem Code (`/api/orders/:id`), nie eine echte Adresse; sonst ein fester Wert.
export const ErrorRouteSchema = z.union([
  z.literal(UNMATCHED_ROUTE),
  z.literal(NO_ROUTE),
  z.literal(APP_ROUTE),
  z.string().regex(/^\/[A-Za-z0-9:_.*/-]{0,199}$/),
]);

// Kennung eines Moduls im Ereignis-Weg (wie bei der Anmeldung eines Moduls geprueft).
export const ErrorModuleSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);

// Die interne Meldung (ADR 0060 Abschnitt 3), gebaut allein vom Meldepunkt im Server. Die Logzeile traegt
// alle Felder; die Nachricht an den Waechter nur die technischen (`WatcherMessageSchema`).
export const ErrorReportSchema = z.strictObject({
  report_id: z.uuid(),
  source: ErrorSourceSchema,
  kind: ErrorKindSchema,
  error_type: ErrorTypeSchema,
  error_code: SqlStateSchema.optional(),
  route: ErrorRouteSchema,
  version: z.union([AppVersionSchema, z.literal(UNKNOWN_VERSION)]),
  at: z.iso.datetime(),
  tenant_id: z.uuid().optional(),
  order_id: z.uuid().optional(),
  // Vom Geraet genannt, nur auf Form geprueft, nie nachgeschlagen.
  reported_order_id: z.uuid().optional(),
  event_id: z.uuid().optional(),
  module: ErrorModuleSchema.optional(),
  device_id: z.uuid().optional(),
  // Vom Geraet genannte Anzahl („laut Geraet“), nie vom Server gezaehlt.
  device_count: z.number().int().min(1).max(MAX_CLIENT_REPORT_COUNT).optional(),
});
export type ErrorReport = z.infer<typeof ErrorReportSchema>;

// Was die Nachricht an den Waechter tragen darf (ADR 0060 Abschnitt 8, Weg b): nur technische Kennungen,
// nie Tenant-, Bestell-, Ereignis- oder Geraete-ID. `probe` ist eine von Hand ausgeloeste Probe-Meldung, die nur
// den Meldeweg prueft und keinen Fehler meldet.
export const WatcherMessageSchema = z.strictObject({
  report_id: z.uuid(),
  message: z.enum(['error', 'repeated', 'withheld', 'probe']),
  source: ErrorSourceSchema.optional(),
  kind: ErrorKindSchema.optional(),
  error_type: ErrorTypeSchema.optional(),
  error_code: SqlStateSchema.optional(),
  route: ErrorRouteSchema.optional(),
  version: z.union([AppVersionSchema, z.literal(UNKNOWN_VERSION)]).optional(),
  first_at: z.iso.datetime(),
  last_at: z.iso.datetime(),
  count: z.number().int().min(0),
  // Nur bei `withheld`: zurueckgehaltene Meldungen je Quelle.
  withheld_server: z.number().int().min(0).optional(),
  withheld_client: z.number().int().min(0).optional(),
});
export type WatcherMessage = z.infer<typeof WatcherMessageSchema>;

// Inhalt der Nachricht an den Waechter: `technical` feste technische Kennungen (Weg b, Standard), `status_only`
// nur Status und Zeit (Rueckfall, falls der Waechter keinen Text weitergibt).
export const WatcherContentSchema = z.enum(['technical', 'status_only']);
export type WatcherContent = z.infer<typeof WatcherContentSchema>;

// Nachricht an den Waechter bei Inhalt `status_only` (Rueckfall): nur Status und Zeit.
export const WatcherStatusBodySchema = z.strictObject({
  status: z.enum(['error', 'probe']),
  at: z.iso.datetime(),
});
export type WatcherStatusBody = z.infer<typeof WatcherStatusBodySchema>;

// Anschlussstelle des Meldewegs (Regel 10): nimmt eine fertige Meldung an, gibt nichts zurueck, wirft nie und
// wird nie abgewartet. Umsetzungen: nur Protokoll, Protokoll plus Waechter; spaeter ein anderer Dienst.
export interface ErrorReporter {
  report(report: ErrorReport): void;
}
