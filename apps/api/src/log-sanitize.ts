import { types } from 'node:util';

// Bereinigung jedes Logwerts vor dem Schreiben (Regel 8). pino schwaerzt nach Pfaden nur in fester Tiefe und
// wirft oder blaeht sich auf, sobald es fremde Objekte (Puffer, URL, Netzobjekte) oder Zyklen durchlaeuft. Hier
// entsteht deshalb vorher eine reine Datenkopie: nur eigene Schluessel, kein Getter, kein `toJSON`, jeder
// Zugriff abgesichert, Feldnamen in jeder Tiefe geschwaerzt und Tiefe, Breite und Laenge begrenzt. Fremde
// Klassen erscheinen nur mit ihrem Typnamen, weil ihr Inhalt nicht als Daten gedacht ist.

export const REDACTED = '[redacted]';
const TRUNCATED = '[truncated]';
const CIRCULAR = '[circular]';
const UNREADABLE = '[unreadable]';
const GETTER = '[getter]';
const INVALID_DATE = '[invalid date]';
const MORE_KEY = '[more]';

// Die Schluessel des Logobjekts sind Ebene 1. Auf Ebene 6 bleibt ein einfacher Wert stehen und ein Personenfeld
// wird geschwaerzt; ein Objekt oder eine Liste dort wird nicht mehr geoeffnet, sondern zu `[truncated]`.
const MAX_DEPTH = 5;
const MAX_ENTRIES = 50;
const MAX_TEXT = 500;
// Je Aufruf, damit viele kleine Objekte oder Mehrfach-Verweise die Zeile nicht aufblaehen. Das Budget schaetzt
// die Laenge des spaeteren JSON in UTF-8-Bytes samt Escapes nur; die harte Grenze der fertigen Zeile setzt
// `streamWrite` im Logger (logger.ts).
const MAX_BYTES_PER_CALL = 8 * 1024;
// Bindungen stehen in jeder Zeile des Kind-Loggers neben dem Logobjekt; sie bekommen weniger.
export const MAX_BINDING_BYTES = 2 * 1024;
const MAX_NODES_PER_CALL = 200;

// Feldnamen mit Personendaten, Freitext, Anmeldedaten oder fremdem Inhalt. Verglichen wird in jeder Tiefe und
// unabhaengig von der Schreibweise (`contactPhone`, `Contact-Phone`). Dieselbe Liste speist die redact-Pfade
// von pino als Rueckfall; `delivery_*` steht deshalb einzeln, weil pino keine Praefixe kennt. Jeder Name, vor
// dem der Hook post-edit-checks warnt (.claude/hooks/lib/pii-names.mjs), muss hier geschwaerzt werden, auch mit
// Praefix ueber `REDACTED_ENDINGS` (Ausnahmen `ip` und `floor`); das prueft ein Test. Neue Personenfelder
// deshalb auch dort eintragen.
export const REDACTED_FIELDS = [
  // Personendaten
  'contact_name',
  'contact_phone',
  'contact_phone_key',
  'phone',
  'phone_display',
  'phone_key',
  'mobile',
  'mobile_number',
  'phone_e164',
  'tel',
  'caller',
  'caller_id',
  'caller_number',
  'handy',
  'handynummer',
  'rufnummer',
  'telefon',
  'telefonnummer',
  'name',
  'customer_name',
  'first_name',
  'last_name',
  'full_name',
  'vorname',
  'nachname',
  'surname',
  'given_name',
  'family_name',
  'customer',
  'recipient',
  'street',
  'strasse',
  'street_line',
  'street_name',
  'address_line1',
  'address_line2',
  'house_number',
  'hausnummer',
  'postleitzahl',
  'postal_code',
  'postcode',
  'zip',
  'zip_code',
  'plz',
  'city',
  'city_district',
  'ort',
  'stadt',
  'floor',
  'address',
  'adresse',
  'email',
  'delivery_street',
  'delivery_house_number',
  'delivery_postal_code',
  'delivery_city_district',
  'delivery_floor',
  'delivery_address',
  // Rechnungsdaten eines Kunden (ADR 0069, Nachtrag 2026-12-16); die uebrigen Felder stehen oben. `country` wie `city`
  // nur genau: ein Laendercode, keine Endung. Als Teil einer Kunden- oder Rechnungsanschrift gelten beide auch dort.
  'company_name',
  'country',
  'contact_city',
  'billing_city',
  'contact_country',
  'billing_country',
  'tax_number',
  'vat_id',
  // Standort
  'lat',
  'lng',
  'latitude',
  'longitude',
  'location',
  // Netzadressen
  'ip',
  'ips',
  'client_ip',
  'remote_ip',
  'real_ip',
  'x_forwarded_for',
  'forwarded_for',
  'forwarded',
  'x_real_ip',
  'cf_connecting_ip',
  // Internet-Adresse des Gastes, die die Website mitschickt (ADR 0081 Punkt 2)
  'guest_ip',
  'guest_address',
  'x_flovu_guest_address',
  // Anzeigenamen des Personals (ADR 0052): gehen nur an den Inhaber, nie ins Log; `name` deckt `actor.name` ab
  'display_name',
  'user_name',
  // Freitext mit moeglichem Personenbezug
  'note',
  'driver_hint',
  'comment',
  'discrepancy_reason',
  'end_reason_note',
  // Suchbegriff aus einer Rufnummer
  'phone_suffix',
  'prefix',
  // Rufnummern und Gespraechstext eines Anrufs der Telefon-KI (Felder von Retell und die neutrale Form)
  'caller_phone',
  'from_number',
  'to_number',
  'user_number',
  'agent_number',
  // Die zweite Nummer des Restaurants; sie kann ein privates Handy sein.
  'transfer_number',
  'transcript',
  'transcript_object',
  'transcript_with_tool_calls',
  'pre_session_transcript_object',
  'pre_session_transcript_with_tool_calls',
  'post_session_transcript_object',
  'post_session_transcript_with_tool_calls',
  // Auswertung, Variablen und Zugaenge eines Anrufs bei Retell: tragen Zusammenfassungen, Adressen und
  // Rufnummern (SIP-Kopfzeilen wie Diversion); `say` liest etwa die gespeicherte Adresse vor.
  'call_summary',
  'call_analysis',
  'custom_analysis_data',
  'retell_llm_dynamic_variables',
  'collected_dynamic_variables',
  'dynamic_variables',
  'metadata',
  'custom_sip_headers',
  'transfer_destination',
  'recording_url',
  'recording_multi_channel_url',
  'public_log_url',
  'access_token',
  'say',
  'contact_memory',
  // Der Entwurf eines Angebots (ADR 0070) traegt Name, Rufnummer und Adresse; er wird wie die Personenfelder nach dem
  // Namen geschwaerzt. Die erste Regel bleibt, keine Entwuerfe zu loggen.
  'draft',
  // Die Zusammenfassung eines Angebots nennt Name, Strasse und Hausnummer des Anrufers (ADR 0070).
  'summary',
  'quote_summary',
  // Anmeldung, Geheimnisse, Tokens und ihre Hashes
  'authorization',
  'cookie',
  'cookies',
  'set_cookie',
  'host_fluvo_session',
  'token',
  'pin',
  'password',
  'passwd',
  'credentials',
  'otp',
  'pin_code',
  'secret',
  'secret_key',
  'api_key',
  // Dienst-Schluessel der Website (ADR 0081 Punkt 2)
  'site_key',
  'x_flovu_site_key',
  'signature',
  'stripe_signature',
  'link',
  'session_token',
  'device_token',
  'email_token',
  'qr_token',
  'invitation_token',
  'token_hash',
  'auth_token_hash',
  'pin_hash',
  // Betreiber-Anmeldung (ADR 0071): eingetippter Kontoname, gespeicherter Hash und verschluesseltes Geheimnis;
  // `password` steht oben. `code` steht bewusst nicht hier: Unter diesem Namen loggen Fehler ihren SQLSTATE und
  // Pruefungen ihren Code, ohne die ein Fehler nicht auffindbar waere.
  'login',
  'password_hash',
  'totp_secret_enc',
  // Einmal-Ticket des Zugriffs auf den Betrieb eines Restaurants (ADR 0075): oeffnet ihn, solange es gilt. Nur der
  // genaue Name und seine Mehrzahl, keine Endung: Zaehler wie `callback_tickets` bleiben lesbar.
  'ticket',
  // Gesetztes Cookie einer Antwort, darin das Sitzungs-Token; die Schreibweise mit Bindestrich fuer pino.
  'set-cookie',
  // Behaelter mit fremdem Inhalt: Kopfzeilen, Rumpf, Argumente, Abfragewerte und Adressen einer Anfrage
  'headers',
  'raw_headers',
  'body',
  'raw_body',
  'payload',
  'args',
  'arguments',
  'params',
  'parameters',
  'values',
  'url',
  'href',
  'uri',
  // `path` fehlt bewusst: Prüffehler loggen darunter Feldpfade wie `contact_name`, keine Werte;
  // URL-Pfade tragen nach ADR 0038 keine Personendaten.
  'pathname',
  'querystring',
  'search',
  'instructions',
  // Freitext aus Fehlern (pg nennt in `detail` Schluessel und Werte)
  'detail',
  'hint',
  'message',
  // Meldungstext von pino; unter diesem Namen tiefer im Objekt ist er ungeprueft
  'msg',
] as const;

// Wessen Name es ist: unter diesen Endungen auf `name` steht eine Person (`created_by_name`, `order_contact_name`,
// `actor_display_name`, `staff_name`). `name` selbst ist keine Endung, damit `item_name`, `error_name` und
// `function_name` lesbar bleiben.
const PERSON_NAME_OWNERS = [
  'by',
  'contact',
  'customer',
  'display',
  'user',
  'first',
  'last',
  'full',
  'given',
  'family',
  'sur',
  'vor',
  'nach',
  'street',
  'staff',
  'driver',
  'actor',
  'owner',
  'employee',
  // Firma eines Kunden: bei einem Einzelunternehmen der Name der Person.
  'company',
] as const;

// Endungen, die fast immer Personendaten, Zugaenge oder fremden Inhalt tragen (`billing_address`, `refreshToken`,
// `kitchen_note`, `customer_street`, `owner_pin_hash`, `tool_args`), auch in der Mehrzahl (`phones`, `addresses`,
// `phoneNumbers`). Die Liste ist bewusst breit: jeder Name, vor dem der Hook warnt, gilt hier auch mit Praefix,
// und ein harmloses Feld mit gleicher Endung (`webhook_url`, `retry_hint`) erscheint lieber geschwaerzt. Keine
// Endungen sind `name`, `number`, `id`, `ip` und `floor`: der Vergleich sieht keine Wortgrenze, `order_number`,
// `item_name`, `tenant_id`, `skip` und `price_floor` bleiben deshalb lesbar.
const REDACTED_ENDINGS = [
  // Rufnummern
  'phone',
  'phonenumber',
  'phonee164',
  'phonekey',
  'phonedisplay',
  'phonesuffix',
  'mobile',
  'mobilenumber',
  'tel',
  'handy',
  'handynummer',
  'rufnummer',
  'telefon',
  'telefonnummer',
  'caller',
  'callerid',
  'callernumber',
  'fromnumber',
  'tonumber',
  'usernumber',
  'transfernumber',
  // Namen und Empfaenger
  ...PERSON_NAME_OWNERS.map((owner) => `${owner}name`),
  'recipient',
  // Steuernummer und USt-ID
  'taxnumber',
  'vatid',
  // Adressen
  'address',
  'addressline1',
  'addressline2',
  'adresse',
  'street',
  'streetline',
  'strasse',
  'housenumber',
  'hausnummer',
  'postalcode',
  'postcode',
  'postleitzahl',
  'zip',
  'zipcode',
  'plz',
  'citydistrict',
  'contactcity',
  'billingcity',
  'contactcountry',
  'billingcountry',
  'email',
  'forwardedfor',
  // Freitext und Gespraechsinhalte
  'note',
  'comment',
  'hint',
  'detail',
  'message',
  'discrepancyreason',
  'draft',
  'summary',
  'transcript',
  'transcriptobject',
  'transcriptwithtoolcalls',
  'callsummary',
  'callanalysis',
  'customanalysisdata',
  'dynamicvariables',
  'transferdestination',
  'contactmemory',
  'say',
  // Anmeldung, Geheimnisse und Tokens
  'token',
  'tokenhash',
  'pin',
  'pincode',
  'pinhash',
  'otp',
  'secret',
  'secretkey',
  'password',
  'passwd',
  'credentials',
  'authorization',
  'apikey',
  'sitekey',
  'privatekey',
  'signature',
  'cookie',
  'session',
  'sessionid',
  // Behaelter mit fremdem Inhalt und Adressen einer Anfrage
  'args',
  'arguments',
  'payload',
  'body',
  'headers',
  'url',
  'link',
  'query',
] as const;
// Mehrzahl gilt fuer die ganze Liste und fuer die Endungen (`customers`, `pins`, `apiKeys`, `addresses`).
const PLURAL_SUFFIXES = ['', 's', 'es'] as const;

// Retell liefert bereinigte Fassungen mit diesem Praefix; sie gelten wie das Feld ohne Praefix.
const SCRUBBED_PREFIX = 'scrubbed';

function normalizeFieldName(key: string): string {
  return key
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[\s._-]/g, '');
}

const NORMALIZED_FIELDS: ReadonlySet<string> = new Set(REDACTED_FIELDS.map(normalizeFieldName));

function hasRedactedEnding(name: string): boolean {
  return REDACTED_ENDINGS.some((ending) =>
    PLURAL_SUFFIXES.some((suffix) => name.endsWith(ending + suffix)),
  );
}

function isListedField(name: string): boolean {
  return PLURAL_SUFFIXES.some(
    (suffix) =>
      name.endsWith(suffix) && NORMALIZED_FIELDS.has(name.slice(0, name.length - suffix.length)),
  );
}

export function isRedactedField(key: string): boolean {
  const normalized = normalizeFieldName(key);
  const name = normalized.startsWith(SCRUBBED_PREFIX)
    ? normalized.slice(SCRUBBED_PREFIX.length)
    : normalized;
  return isListedField(name) || hasRedactedEnding(name);
}

// Verbleibendes Budget eines Logaufrufs; Logobjekt, Meldung und Formatparameter teilen es sich.
export interface LogBudget {
  bytes: number;
  nodes: number;
}

export function newLogBudget(bytes: number = MAX_BYTES_PER_CALL): LogBudget {
  return { bytes, nodes: MAX_NODES_PER_CALL };
}

// Wie die obersten Schluessel behandelt werden: `object` ist das Logobjekt, `bindings` eine Bindung der App,
// `fastify-bindings` die Bindung, mit der Fastify `request.log` anlegt (nur sie darf `reqId` setzen). `param`
// ist ein Formatparameter: quick-format macht ihn mit `String` oder `Number` zu Text, bei einer Liste auch jedes
// Element; ein eigener Schluessel `toString` oder `valueOf` ohne Funktion liesse das werfen.
export type TopKeys = 'value' | 'object' | 'bindings' | 'fastify-bindings' | 'param';

interface SanitizeOptions {
  readonly budget?: LogBudget;
  readonly topKeys?: TopKeys;
  // Sammelt die Meldungen aller Fehler, die die Bereinigung sieht, samt ihrer `cause`-Kette; der Logger
  // prueft damit, ob Meldungstext oder Formatparameter eine davon wiederholen.
  readonly errorMessages?: string[];
}

interface Walk {
  readonly ancestors: Set<object>;
  readonly budget: LogBudget;
  readonly topKeys: TopKeys;
  readonly errorMessages: string[];
}

// Diese Schluessel ganz oben gehen unveraendert an die eigenen Serializer von pino.
const SERIALIZED_KEYS: ReadonlySet<string> = new Set(['err', 'req', 'res']);
// Felder, die pino selbst schreibt (oder Fastify als Bindung); ein gleichnamiger Schluessel der App stuende
// doppelt in der Zeile, und `JSON.parse` behielte still den letzten.
const RESERVED_KEYS: ReadonlySet<string> = new Set([
  'level',
  'time',
  'pid',
  'hostname',
  'reqId',
  'msg',
]);
const FASTIFY_BOUND_KEY = 'reqId';
// pino schreibt die obersten Schluessel einer Bindung ohne Maskierung in die Zeile.
const SAFE_BINDING_KEY = /^[A-Za-z0-9_.$-]{1,64}$/;
const UNSAFE_KEY = '[key]';

// Liefert eine reine Datenkopie von `value`; wirft nie. `undefined` heisst: Wert entfaellt (Funktion,
// `undefined`).
export function sanitizeLogValue(value: unknown, options: SanitizeOptions = {}): unknown {
  const walk: Walk = {
    ancestors: new Set(),
    budget: options.budget ?? newLogBudget(),
    topKeys: options.topKeys ?? 'value',
    errorMessages: options.errorMessages ?? [],
  };
  return cleanValue(value, 0, walk);
}

function exhausted(budget: LogBudget): boolean {
  return budget.bytes <= 0 || budget.nodes <= 0;
}

const JSON_ESCAPED = /[\u0000-\u001f"\\]/g;

// Laenge als JSON in UTF-8: Steuerzeichen werden zu `\uXXXX` (6 Bytes), Anfuehrungszeichen und Rueckstrich
// bekommen einen Rueckstrich dazu.
function jsonBytes(text: string): number {
  let escapes = 0;
  for (const match of text.matchAll(JSON_ESCAPED)) escapes += match[0] < ' ' ? 5 : 1;
  return Buffer.byteLength(text, 'utf8') + escapes + 2;
}

// Jeder geschriebene Wert kostet, auch `null`, Zahlen und Platzhalter; sonst blaehten viele kleine Werte die
// Zeile unbemerkt auf.
function charge(budget: LogBudget, value: unknown): unknown {
  if (typeof value === 'string') budget.bytes -= jsonBytes(value);
  else if (typeof value === 'number') budget.bytes -= String(value).length;
  else if (typeof value === 'boolean' || value === null) budget.bytes -= 5;
  return value;
}

function cleanValue(value: unknown, level: number, walk: Walk): unknown {
  switch (typeof value) {
    case 'string':
      return exhausted(walk.budget) ? TRUNCATED : charge(walk.budget, shortenText(value));
    case 'number':
    case 'boolean':
      return charge(walk.budget, value);
    case 'bigint':
      return charge(walk.budget, '[bigint]');
    case 'symbol':
      return charge(walk.budget, '[symbol]');
    case 'object':
      return charge(walk.budget, value === null ? null : cleanObject(value, level, walk));
    default:
      // `undefined` und Funktionen entfallen wie bei JSON.
      return undefined;
  }
}

// Kuerzt hinter Zeichen 500, ohne ein Ersatzzeichen-Paar zu zerschneiden.
export function shortenText(text: string, limit: number = MAX_TEXT): string {
  if (text.length <= limit) return text;
  const code = text.charCodeAt(limit - 1);
  const end = code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit;
  return `${text.slice(0, end)}${TRUNCATED}`;
}

function cleanObject(value: object, level: number, walk: Walk): unknown {
  try {
    return cleanKnownObject(value, level, walk);
  } catch {
    // Widerrufene Proxys und werfende Fallen landen hier; der Wert wird zum Platzhalter statt zum Wurf.
    return UNREADABLE;
  }
}

function cleanKnownObject(value: object, level: number, walk: Walk): unknown {
  if (ArrayBuffer.isView(value)) return `[binary ${value.byteLength}]`;
  if (types.isAnyArrayBuffer(value)) return `[binary ${value.byteLength}]`;
  if (Array.isArray(value)) return openContainer(value, level, walk, cleanArray);
  if (isErrorObject(value)) {
    collectErrorMessages(value, walk.errorMessages);
    return openContainer(serializeError(value), level, walk, cleanRecord);
  }
  if (types.isDate(value)) return isoDate(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype === Object.prototype || prototype === null) {
    return openContainer(value, level, walk, cleanRecord);
  }
  return `[${className(value)}]`;
}

function isoDate(value: Date): string {
  const time = Date.prototype.getTime.call(value);
  return Number.isNaN(time) ? INVALID_DATE : Date.prototype.toISOString.call(value);
}

type ContainerCleaner<T extends object> = (source: T, level: number, walk: Walk) => unknown;

// Gemeinsame Pforte fuer Listen und einfache Objekte: Tiefe, Zyklus und Budget, dann die Vorfahren-Menge.
// Nur Vorfahren zaehlen als Zyklus; dasselbe Objekt an zwei Stellen wird an beiden bereinigt.
function openContainer<T extends object>(
  source: T,
  level: number,
  walk: Walk,
  clean: ContainerCleaner<T>,
): unknown {
  if (level > MAX_DEPTH || exhausted(walk.budget)) return TRUNCATED;
  if (walk.ancestors.has(source)) return CIRCULAR;
  walk.budget.nodes -= 1;
  walk.budget.bytes -= 2;
  walk.ancestors.add(source);
  try {
    return clean(source, level, walk);
  } finally {
    walk.ancestors.delete(source);
  }
}

function cleanArray(source: readonly unknown[], level: number, walk: Walk): unknown[] {
  const length = ownLength(source);
  const shown = Math.min(length, MAX_ENTRIES);
  const items: unknown[] = [];
  for (let index = 0; index < shown; index += 1) {
    if (exhausted(walk.budget)) {
      items.push(TRUNCATED);
      return items;
    }
    walk.budget.bytes -= 1;
    items.push(cleanSlot(source, String(index), level + 1, walk) ?? null);
  }
  if (length > MAX_ENTRIES) items.push(`[${length - MAX_ENTRIES} more]`);
  return items;
}

function ownLength(source: readonly unknown[]): number {
  const length: unknown = Object.getOwnPropertyDescriptor(source, 'length')?.value;
  return typeof length === 'number' && Number.isInteger(length) && length > 0 ? length : 0;
}

function cleanRecord(source: object, level: number, walk: Walk): Record<string, unknown> {
  const keys = Object.keys(source);
  const shown = Math.min(keys.length, MAX_ENTRIES);
  const entries: [string, unknown][] = [];
  for (let index = 0; index < shown; index += 1) {
    const key = keys[index] ?? '';
    if (exhausted(walk.budget)) {
      entries.push([TRUNCATED, keys.length - index]);
      break;
    }
    walk.budget.bytes -= jsonBytes(key) + 2;
    const value = cleanEntry(source, key, level + 1, walk);
    const renames = level === 0 || walk.topKeys === 'param';
    const outputKey = renames ? cleanTopKey(key, walk.topKeys) : shortenText(key);
    if (value !== undefined) entries.push([outputKey, value]);
  }
  if (keys.length > MAX_ENTRIES && !exhausted(walk.budget)) {
    entries.push([MORE_KEY, keys.length - MAX_ENTRIES]);
  }
  // Ein normales Objekt mit Prototyp: ohne ihn werfen `%s` und `%d` in quick-format von pino.
  return Object.fromEntries(entries);
}

// pino schlaegt jeden obersten Schluessel in Serializer- und redact-Verzeichnissen nach, die von
// `Object.prototype` erben, und fragt Bindungen mit `hasOwnProperty`; ein Schluessel wie `toString` oder
// `__proto__` traefe dort eine geerbte Funktion. Felder, die pino selbst schreibt, stuenden doppelt. Beides
// wird deshalb umbenannt. Bindungs-Schluessel schreibt pino ungeschuetzt, sie muessen harmlos aussehen.
function cleanTopKey(key: string, topKeys: TopKeys): string {
  if (topKeys === 'value') return shortenText(key);
  if (topKeys === 'param') return key in Object.prototype ? `[${key}]` : shortenText(key);
  const keepsReqId = topKeys === 'fastify-bindings' && key === FASTIFY_BOUND_KEY;
  if (!keepsReqId && (RESERVED_KEYS.has(key) || key in Object.prototype)) return `[${key}]`;
  if (topKeys === 'object') return shortenText(key);
  return SAFE_BINDING_KEY.test(key) ? key : UNSAFE_KEY;
}

// Nur Logobjekt und Bindungen landen bei den Serializern von pino; ein Formatparameter wird zu Text.
function passesToSerializers(topKeys: TopKeys): boolean {
  return topKeys !== 'value' && topKeys !== 'param';
}

function cleanEntry(source: object, key: string, level: number, walk: Walk): unknown {
  if (level === 1 && passesToSerializers(walk.topKeys) && SERIALIZED_KEYS.has(key)) {
    const raw = cleanSlot(source, key, level, walk, true);
    if (isErrorObject(raw)) collectErrorMessages(raw, walk.errorMessages);
    return raw;
  }
  if (isRedactedField(key)) return charge(walk.budget, redactSlot(source, key));
  return cleanSlot(source, key, level, walk);
}

// Ein Wahrheitswert sagt nur, ob es etwas gibt (`has_phone`), nie was; er bleibt auch unter einem
// geschwaerzten Namen stehen.
function redactSlot(source: object, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (descriptor === undefined) return undefined;
    if (!('value' in descriptor)) return REDACTED;
    const value: unknown = descriptor.value;
    if (value === undefined || typeof value === 'boolean') return value;
    return REDACTED;
  } catch {
    // Ein unlesbares Feld mit geschwaerztem Namen erscheint trotzdem als geschwaerzt.
    return REDACTED;
  }
}

// Liest einen Eintrag nur ueber seinen Deskriptor: ein Getter wird nie aufgerufen.
function cleanSlot(source: object, key: string, level: number, walk: Walk, raw = false): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (descriptor === undefined) return undefined;
    if (!('value' in descriptor)) return charge(walk.budget, GETTER);
    const value: unknown = descriptor.value;
    return raw ? value : cleanValue(value, level, walk);
  } catch {
    // Eine werfende Proxy-Falle trifft nur diesen Eintrag, die Zeile bleibt.
    return charge(walk.budget, UNREADABLE);
  }
}

// Fehler erkennt die Bereinigung auch aus einem anderen Realm; ein Proxy, der beim Pruefen wirft, ist keiner.
export function isErrorObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  try {
    return types.isNativeError(value) || value instanceof Error;
  } catch {
    // Widerrufener Proxy: `instanceof` fragt den Prototyp ab und wirft.
    return false;
  }
}

const TYPE_NAME = /^[A-Za-z_$][\w$]{0,63}$/;

// Typname eines Objekts aus `constructor.name` seines Prototyps, nur ueber Deskriptoren gelesen: ein Getter
// koennte werfen oder statt eines Namens Daten liefern. Ohne lesbaren Namen heisst es `Object`.
export function className(value: object): string {
  try {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (typeof prototype !== 'object' || prototype === null) return 'Object';
    const ctor: unknown = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
    if (typeof ctor !== 'function') return 'Object';
    const name: unknown = Object.getOwnPropertyDescriptor(ctor, 'name')?.value;
    return typeof name === 'string' && TYPE_NAME.test(name) ? name : 'Object';
  } catch {
    // Unlesbarer Prototyp (Proxy-Falle): der Name ist unbekannt, die Zeile bleibt.
    return 'Object';
  }
}

// Liest ein Feld eines Fehlers; ein werfender Getter trifft nur dieses Feld. `stack` ist in V8 ein Accessor,
// deshalb hier ueber `Reflect.get` statt ueber den Deskriptor.
function readErrorField(error: object, key: string): unknown {
  try {
    return Reflect.get(error, key);
  } catch {
    // Unlesbar: das Feld fehlt in der Zeile, Typ und Code bleiben.
    return undefined;
  }
}

// Wie viele Ebenen von `cause` durchsucht werden: `DrizzleQueryError` → pg-Fehler, `fetch failed` →
// Netzfehler.
const MAX_CAUSE_DEPTH = 2;

// Meldungen eines Fehlers und seiner `cause`-Kette; der Logger verbirgt sie im Meldungstext.
export function collectErrorMessages(error: object, into: string[]): void {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (typeof current !== 'object' || current === null) return;
    const message = readErrorField(current, 'message');
    if (typeof message === 'string' && message !== '') into.push(message);
    current = readErrorField(current, 'cause');
  }
}

// Codes nur als kurze Kennung (SQLSTATE `23505`, `ECONNREFUSED`, `FST_ERR_…`); Freitext unter `code` kann
// Werte tragen.
const SAFE_CODE = /^[A-Za-z0-9_.-]{1,32}$/;

// Mehr als fuenf Ziffern sind eher eine Rufnummer als ein Code, auch mit Trennzeichen dazwischen
// (`030-23125-123`); SQLSTATE hat fuenf Zeichen (`23505`, `P0001`).
const MAX_CODE_DIGITS = 5;
const NON_DIGIT = /\D/g;

function safeCode(error: object): string | undefined {
  const code = readErrorField(error, 'code');
  if (code === undefined) return undefined;
  const safe =
    typeof code === 'string' &&
    SAFE_CODE.test(code) &&
    code.replace(NON_DIGIT, '').length <= MAX_CODE_DIGITS;
  return safe ? code : REDACTED;
}

const MAX_FRAMES = 20;
const MAX_FRAME_LENGTH = 200;
// Nur die beiden Formen einer V8-Programmstelle: `at name (ort)` und `at pfad:zeile:spalte`. Der Pfad ist
// absolut (`/`, `file:`, `node:`, Laufwerk) oder `<anonymous>`/`native`; ein Name traegt keine lange
// Ziffernfolge. Eine umgeschriebene Zeile mit beliebigem Text nach `at` faellt heraus.
const PATH = String.raw`(?:/|file:|node:|[A-Za-z]:[\\/])[^\s()]*:\d+:\d+`;
const FRAME_WITH_NAME = new RegExp(
  String.raw`^at (?:async |new )?([^\s()]+)(?: \[as ([^\s()[\]]+)\])? \((?:${PATH}|<anonymous>|native)\)$`,
);
const FRAME_WITHOUT_NAME = new RegExp(String.raw`^at (?:async )?${PATH}$`);
const DIGIT_RUN = /\d{6,}/;

function isFrame(line: string): boolean {
  if (line.length > MAX_FRAME_LENGTH) return false;
  if (FRAME_WITHOUT_NAME.test(line)) return true;
  const named = FRAME_WITH_NAME.exec(line);
  if (named === null) return false;
  return !DIGIT_RUN.test(named[1] ?? '') && !DIGIT_RUN.test(named[2] ?? '');
}

// Ein V8-Stack beginnt mit „Name: Meldung" (die Meldung kann mehrzeilig sein) und listet danach
// Programmstellen („    at fn (datei:zeile)"). Nur hoechstens 20 Programmstellen bleiben: sie machen einen
// 500er auffindbar und tragen keine Werte. Die Kopfzeilen werden anhand der Zeilenzahl der Meldung
// uebersprungen, damit eine Meldung mit eingeschmuggeltem „at" nicht durchrutscht.
function stackFrames(error: object): string {
  const stack = readErrorField(error, 'stack');
  const message = readErrorField(error, 'message');
  if (typeof stack !== 'string') return REDACTED;
  const headerLines = typeof message === 'string' ? message.split('\n').length : 1;
  const frames: string[] = [];
  let line = 0;
  for (let start = 0; start < stack.length && frames.length < MAX_FRAMES; line += 1) {
    const newline = stack.indexOf('\n', start);
    const end = newline === -1 ? stack.length : newline;
    const frame = stack.slice(start, end).trim();
    if (line >= headerLines && isFrame(frame)) frames.push(frame);
    start = end + 1;
  }
  return frames.length === 0 ? REDACTED : frames.join('\n');
}

interface SerializedError {
  readonly [key: string]: unknown;
  readonly type: string;
  readonly code?: string;
  readonly cause_type?: string;
  readonly cause_code?: string;
  readonly message: string;
  readonly stack: string;
}

// Typ der direkten Ursache und der erste Code der Kette, nie Meldung, SQL oder Parameter.
function causeParts(error: object): { cause_type?: string; cause_code?: string } {
  const cause = readErrorField(error, 'cause');
  if (typeof cause !== 'object' || cause === null) return {};
  let code: string | undefined;
  let current: unknown = cause;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && code === undefined; depth += 1) {
    if (typeof current !== 'object' || current === null) break;
    code = safeCode(current);
    current = readErrorField(current, 'cause');
  }
  const causeType = className(cause);
  return code === undefined
    ? { cause_type: causeType }
    : { cause_type: causeType, cause_code: code };
}

// Fehlermeldungen tragen oft Eingabewerte (pg nennt Schluessel und Werte) — deshalb nur Typ, Code, Ursache und
// Programmstellen. Der Serializer darf nie selbst werfen, sonst ginge genau diese Fehlerzeile verloren; jedes
// Feld ist deshalb einzeln abgesichert.
export function serializeError(error: unknown): SerializedError {
  if (typeof error !== 'object' || error === null) {
    return { type: typeof error, message: REDACTED, stack: REDACTED };
  }
  const type = className(error);
  const code = safeCode(error);
  const stack = stackFrames(error);
  return {
    type,
    ...(code === undefined ? {} : { code }),
    ...causeParts(error),
    message: REDACTED,
    stack,
  };
}
