import type { FastifyServerOptions } from 'fastify';
import {
  MAX_BINDING_BYTES,
  REDACTED,
  REDACTED_FIELDS,
  className,
  collectErrorMessages,
  isErrorObject,
  newLogBudget,
  sanitizeLogValue,
  serializeError,
  shortenText,
  type LogBudget,
  type TopKeys,
} from './log-sanitize.js';

// Logger ohne Personendaten (Regel 8, ADR 0035 Punkt 5). Jeder Logaufruf aller Logger (auch die internen von
// Fastify und `request.log`) laeuft durch `hooks.logMethod`: Logobjekt, Meldung und Formatparameter werden zu
// einer reinen Datenkopie bereinigt (log-sanitize.ts), Personenfelder in jeder Tiefe geschwaerzt, und der
// Logaufruf wirft nie. Nur `err`, `req` und `res` ganz oben gehen unveraendert an die Serializer hier; die
// lassen nur Methode, Routen-MUSTER, Status, Fehlertyp/-code und Programmstellen durch. Fastifys
// Standard-Serializer wuerden URL, Host, IP und Port schreiben — die URL traegt Kennungen, die IP ist
// personenbezogen. Die Bindungen von Kind-Loggern laufen am Hook vorbei (pino macht sie in `child()` sofort
// zu Text); sie bereinigt `hardenLogger`.

export interface LogTarget {
  readonly level: string;
  readonly stream: { write(line: string): void };
}

// Ohne Treffer gibt es kein Muster; die echte URL waere ein Leck.
const UNMATCHED_ROUTE = '(unmatched)';
const UNKNOWN_METHOD = '[unknown]';
const HTTP_METHOD = /^[A-Z]{3,7}$/;
// Ein Routen-Muster der App (`/api/orders/:id`, `/*`). Ein Objekt der App unter `req` kann an dieser Stelle
// beliebigen Text tragen; was nicht wie ein Muster aussieht oder eine lange Ziffernfolge enthaelt (eher eine
// Rufnummer als ein Pfad), wird geschwaerzt.
const ROUTE_PATTERN = /^\/[A-Za-z0-9_\-/:.*]{0,200}$/;
const ROUTE_DIGIT_RUN = /\d{6,}/;

function routePattern(route: string): string {
  return ROUTE_PATTERN.test(route) && !ROUTE_DIGIT_RUN.test(route) ? route : REDACTED;
}

// Die Serializer duerfen nie werfen, auch nicht bei einem fremden Objekt unter `req` oder `res`; sonst ginge
// die Zeile verloren.
function serializeRequest(request: unknown): Record<string, string> {
  try {
    if (typeof request !== 'object' || request === null) {
      return { method: UNKNOWN_METHOD, route: UNMATCHED_ROUTE };
    }
    const method: unknown = Reflect.get(request, 'method');
    const routeOptions: unknown = Reflect.get(request, 'routeOptions');
    const route: unknown =
      typeof routeOptions === 'object' && routeOptions !== null
        ? Reflect.get(routeOptions, 'url')
        : undefined;
    return {
      method: typeof method === 'string' && HTTP_METHOD.test(method) ? method : UNKNOWN_METHOD,
      route: typeof route === 'string' ? routePattern(route) : UNMATCHED_ROUTE,
    };
  } catch {
    // Werfender Getter oder Proxy: Methode und Route bleiben unbekannt, die Zeile bleibt.
    return { method: UNKNOWN_METHOD, route: UNMATCHED_ROUTE };
  }
}

function serializeReply(reply: unknown): { statusCode?: number } {
  try {
    if (typeof reply !== 'object' || reply === null) return {};
    const status: unknown = Reflect.get(reply, 'statusCode');
    return typeof status === 'number' && Number.isInteger(status) ? { statusCode: status } : {};
  } catch {
    // Werfender Getter: ohne Status, die Zeile bleibt.
    return {};
  }
}

// Bei pino kommt heute nur Bereinigtes an: Logaufrufe ueber `logMethod`, Bindungen ueber `hardenLogger`. Die
// redact-Pfade bleiben trotzdem bewusst als zweite Sicherung fuer kuenftige Wege, die an der Bereinigung
// vorbeifuehren koennten: pino schwaerzt dann dieselben Feldnamen nach Pfad, oben und eine Ebene tiefer. `msg`
// fehlt dort: ein Pfad `msg` schwaerzte bei pino den Meldungstext der Zeile selbst. Ein Name mit Bindestrich
// (`set-cookie`) braucht in pino die Klammer-Schreibweise.
const redactPathsOf = (field: string): string[] =>
  /^[a-z0-9_]+$/.test(field) ? [field, `*.${field}`] : [`["${field}"]`, `*["${field}"]`];

const REDACT_PATHS = REDACTED_FIELDS.filter((field) => field !== 'msg').flatMap(redactPathsOf);

// Statt der Meldung eines Fehlers (pg nennt darin Werte) steht dieser feste Text in der Zeile.
const WITHHELD_MESSAGE = 'error (message withheld)';
// Kuerzere Meldungen kommen zu leicht zufaellig in einem festen Text der App vor.
const MIN_EMBEDDED_MESSAGE = 8;
// Eine feste Ereignis-Kennung der App; nur sie darf in eine Ersatzzeile.
const SAFE_EVENT = /^[a-z0-9_.]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeEvent(fields: unknown): string | undefined {
  const event = isRecord(fields) ? ownValue(fields, 'event') : undefined;
  return typeof event === 'string' && SAFE_EVENT.test(event) ? event : undefined;
}

// pino macht aus einem Logobjekt mit `method`, `headers` und `socket` ein `{ req }` und verwirft den Rest
// (`mapHttpRequest` in lib/tools.js). `socket` wird deshalb dann umbenannt.
function avoidRequestMapping(fields: Record<string, unknown>): Record<string, unknown> {
  if (!fields['method'] || !fields['headers'] || !fields['socket']) return fields;
  const { socket, ...rest } = fields;
  return { ...rest, '[socket]': socket };
}

// Das erste Argument als Logobjekt. Ein Fehler wird zu `{ err }`, damit er durch den Serializer geht; alles,
// was kein einfaches Objekt ist (Klasse, Liste, Proxy, `IncomingMessage`), steht unter `value`. So kommt nie
// ein Netzobjekt an `mapHttpRequest` von pino.
function cleanFields(
  first: unknown,
  budget: LogBudget,
  topKeys: TopKeys,
  errorMessages: string[],
): Record<string, unknown> {
  if (isErrorObject(first)) {
    collectErrorMessages(first, errorMessages);
    return { err: first };
  }
  if (typeof first !== 'object' || first === null) return { value: `[${typeof first}]` };
  const cleaned = sanitizeLogValue(first, { budget, topKeys, errorMessages });
  return isRecord(cleaned) ? avoidRequestMapping(cleaned) : { value: cleaned };
}

// Liest einen obersten Eintrag nur ueber seinen Deskriptor; unlesbar heisst: nicht vorhanden.
function ownValue(source: object, key: string | symbol): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    // Proxy-Falle: fuer diese Pruefung gibt es den Eintrag nicht.
    return undefined;
  }
}

function revealsMessage(text: string, messages: readonly string[]): boolean {
  return messages.some(
    (message) =>
      text === message || (message.length >= MIN_EMBEDDED_MESSAGE && text.includes(message)),
  );
}

// Fehlt der Text neben `err`, setzte pino die Meldung des Fehlers ein; wiederholt er die Meldung eines
// Fehlers aus dem Aufruf, gilt dasselbe.
function cleanMessage(
  fields: Record<string, unknown>,
  msg: unknown,
  messages: readonly string[],
  budget: LogBudget,
): unknown {
  const missing = msg === undefined || msg === null || msg === '';
  if (fields['err'] !== undefined && missing) return WITHHELD_MESSAGE;
  if (typeof msg === 'string') {
    return revealsMessage(msg, messages) ? WITHHELD_MESSAGE : shortenText(msg);
  }
  return msg === undefined ? msg : sanitizeLogValue(msg, { budget });
}

function cleanParam(param: unknown, messages: readonly string[], budget: LogBudget): unknown {
  if (typeof param === 'string' && revealsMessage(param, messages)) return WITHHELD_MESSAGE;
  return sanitizeLogValue(param, { budget, topKeys: 'param' });
}

// Erste Argumente dieser Typen (und `null`) sind kein Logobjekt; sie gehen unveraendert an pino.
const MESSAGE_TYPES: ReadonlySet<string> = new Set(['string', 'number', 'boolean', 'undefined']);

function cleanArgs(args: readonly unknown[]): unknown[] {
  const budget = newLogBudget();
  const [first, ...rest] = args;
  // Eine Meldung als erstes Argument bleibt, Text gekuerzt.
  if (first === null || MESSAGE_TYPES.has(typeof first)) {
    const message = typeof first === 'string' ? shortenText(first) : first;
    return [message, ...rest.map((param) => cleanParam(param, [], budget))];
  }
  const messages: string[] = [];
  const fields = cleanFields(first, budget, 'object', messages);
  const [msg, ...params] = rest;
  const message = cleanMessage(fields, msg, messages, budget);
  if (message === undefined) return [fields];
  return [fields, message, ...params.map((param) => cleanParam(param, messages, budget))];
}

// Ersatz, falls die Bereinigung selbst scheitert: die Zeile fehlt nicht, der Fehlschlag ist sichtbar, und eine
// feste Ereignis-Kennung sowie der Fehler (durch seinen Serializer) bleiben erhalten.
function sanitizeFailedArgs(args: readonly unknown[], failure: unknown): unknown[] {
  const [first] = args;
  const source = typeof first === 'object' && first !== null ? first : {};
  const err = isErrorObject(first) ? first : ownValue(source, 'err');
  const fields: Record<string, unknown> = {
    event: safeEvent(source) ?? 'log_sanitize_failed',
    sanitize_error_type: failureType(failure),
  };
  if (err !== undefined) fields['err'] = err;
  return [fields, 'log sanitize failed'];
}

function failureType(failure: unknown): string {
  return typeof failure === 'object' && failure !== null ? className(failure) : typeof failure;
}

type LogCall = (...params: never[]) => unknown;

// Schreibt die bereinigte Zeile. Wirft pino oder der Ziel-Strom trotzdem, folgt eine feste Zeile, die nur die
// Ereignis-Kennung behaelt; scheitert auch sie, meldet der Prozess eine Warnung ohne Inhalt statt zu werfen.
function writeLine(self: unknown, method: LogCall, cleaned: readonly unknown[]): void {
  try {
    Reflect.apply(method, self, cleaned);
  } catch (failure) {
    try {
      Reflect.apply(method, self, [
        {
          event: safeEvent(cleaned[0]) ?? 'log_write_failed',
          log_write_failed: true,
          write_error_type: failureType(failure),
        },
        'log write failed',
      ]);
    } catch {
      process.emitWarning('log line could not be written', { code: 'LOG_WRITE_FAILED' });
    }
  }
}

// Die Signatur von pino nennt `LogFn` mit Ueberladungen; aufgerufen wird es nur ueber `Reflect.apply`.
function logMethod(this: unknown, args: readonly unknown[], method: LogCall): void {
  let cleaned: unknown[];
  try {
    cleaned = cleanArgs(args);
  } catch (failure) {
    // Die Bereinigung faengt jeden Zugriff selbst ab; scheitert sie trotzdem, steht eine Ersatzzeile da.
    cleaned = sanitizeFailedArgs(args, failure);
  }
  writeLine(this, method, cleaned);
}

// Harte Grenze der fertigen Zeile: Das Budget der Bereinigung (log-sanitize.ts) schaetzt die Laenge nur. Ist
// die fertige Zeile trotzdem zu lang, steht statt ihrer eine kurze Zeile da. Aus der fertigen Zeile werden dafuer nur Stufe, Zeit und `reqId` an ihrer
// festen Stelle und die oberste Ereignis-Kennung gelesen.
const MAX_LINE_BYTES = 16 * 1024;
// Ein UTF-16-Zeichen wird zu hoechstens 3 UTF-8-Bytes; kuerzere Zeilen muessen nicht gezaehlt werden.
const MAX_BYTES_PER_UNIT = 3;
const LINE_LEVEL = /^\{"level":(\d{1,3})[,}]/;
const LINE_TIME = /^\{"level":\d{1,3},"time":(\d{1,16})[,}]/;
// pino schreibt die Bindungen direkt hinter die Zeit, die von Fastify zuerst. Nur an dieser Stelle ist `reqId`
// die Kennung der Anfrage; ein gleichnamiges Feld tiefer in der Zeile hat die App geschrieben.
const LINE_REQ_ID = /^\{"level":\d{1,3},"time":\d{1,16},"reqId":"([A-Za-z0-9_.-]{1,64})"[,}]/;

// Das oberste `event` der Zeile; ein gleichnamiges Feld tiefer in der Zeile zaehlt nicht. Steht es doppelt
// (Bindung und Logobjekt), gilt wie bei JSON.parse das letzte, also das des Logobjekts.
function topEvent(line: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(line);
    return safeEvent(parsed);
  } catch {
    // Keine gueltige Zeile: die Ersatzzeile kommt ohne Ereignis-Kennung aus.
    return undefined;
  }
}

function boundedLine(line: string): string {
  if (line.length * MAX_BYTES_PER_UNIT < MAX_LINE_BYTES) return line;
  const bytes = Buffer.byteLength(line, 'utf8');
  if (bytes < MAX_LINE_BYTES) return line;
  const level = LINE_LEVEL.exec(line)?.[1];
  const time = LINE_TIME.exec(line)?.[1];
  const event = topEvent(line);
  const reqId = LINE_REQ_ID.exec(line)?.[1];
  const replacement = {
    level: level === undefined ? 50 : Number(level),
    ...(time === undefined ? {} : { time: Number(time) }),
    event: 'log_line_too_long',
    ...(event === undefined ? {} : { original_event: event }),
    ...(reqId === undefined ? {} : { reqId }),
    bytes,
    msg: 'log line too long',
  };
  return `${JSON.stringify(replacement)}\n`;
}

export function loggerOptions(target: LogTarget): NonNullable<FastifyServerOptions['logger']> {
  return {
    level: target.level,
    stream: target.stream,
    // Ohne `base` kein Rechnername und keine Prozess-ID in jeder Zeile.
    base: null,
    serializers: { req: serializeRequest, res: serializeReply, err: serializeError },
    redact: { paths: REDACT_PATHS, censor: REDACTED },
    hooks: { logMethod, streamWrite: boundedLine },
  };
}

// Kennzeichnet die Bindung, mit der Fastify `request.log` anlegt. Nur sie darf `reqId` setzen; ein Symbol,
// das ausserhalb dieser Datei niemand kennt, laesst sich von einer Bindung der App nicht nachmachen.
const FASTIFY_BINDINGS = Symbol('fastify-bindings');

function trustFastifyBindings<T extends object>(bindings: T): T {
  return { ...bindings, [FASTIFY_BINDINGS]: true };
}

// Mit dieser Fabrik legt Fastify `request.log` an. Sie gehoert in die Optionen von `fastify()`: den Kontext
// seiner Fehlerwege (kaputte URL, zu langer Parameter) baut Fastify schon dort und merkt sich die Fabrik, die
// dann gilt; ein spaeteres `setChildLoggerFactory` erreicht diese Wege nicht.
export const fastifyChildLoggerFactory: NonNullable<FastifyServerOptions['childLoggerFactory']> = (
  logger,
  bindings,
  childOptions,
) => logger.child(trustFastifyBindings(bindings), childOptions);

function topKeysOf(bindings: object): TopKeys {
  return ownValue(bindings, FASTIFY_BINDINGS) === true ? 'fastify-bindings' : 'bindings';
}

// Optionen eines Kind-Loggers, die eigene Serializer, redact-Regeln oder Formatierer setzen, gingen an der
// Bereinigung vorbei; ein Meldungs-Praefix steht ungeprueft vor jeder Meldung. Sie entfallen. Alles andere
// (etwa `level`) geht unveraendert an pino, das ungueltige Werte selbst ablehnt.
const DROPPED_CHILD_OPTIONS: ReadonlySet<string> = new Set([
  'serializers',
  'redact',
  'formatters',
  'msgPrefix',
]);

function cleanChildOptions(options: unknown): unknown {
  if (typeof options !== 'object' || options === null) return options;
  const kept = Object.keys(options)
    .filter((key) => !DROPPED_CHILD_OPTIONS.has(key))
    .map((key) => [key, ownValue(options, key)] as const);
  return Object.fromEntries(kept);
}

function reportBindFailure(self: unknown, failure: unknown): void {
  try {
    const error: unknown =
      typeof self === 'object' && self !== null ? Reflect.get(self, 'error') : undefined;
    if (typeof error !== 'function') {
      process.emitWarning('log bindings could not be cleaned', { code: 'LOG_BIND_FAILED' });
      return;
    }
    Reflect.apply(error, self, [
      { event: 'log_bind_failed', bind_error_type: failureType(failure) },
      'log bind failed',
    ]);
  } catch {
    process.emitWarning('log bindings could not be cleaned', { code: 'LOG_BIND_FAILED' });
  }
}

// Die Argumente fuer `child`/`setBindings` von pino. Abgesichert ist nur die Bereinigung; scheitert sie, steht
// sofort eine eigene Zeile da, und gebunden wird nur ein Hinweis.
function bindingArgs(self: unknown, bindings: unknown, rest: readonly unknown[]): unknown[] {
  try {
    const source: unknown = bindings ?? {};
    const topKeys = typeof source === 'object' && source !== null ? topKeysOf(source) : 'bindings';
    const cleaned = cleanFields(source, newLogBudget(MAX_BINDING_BYTES), topKeys, []);
    const [options, ...others] = rest;
    return options === undefined ? [cleaned] : [cleaned, cleanChildOptions(options), ...others];
  } catch (failure) {
    reportBindFailure(self, failure);
    return [{ log_bind_failed: true }];
  }
}

function wrapBindingMethod(log: object, name: 'child' | 'setBindings'): void {
  const original: unknown = Reflect.get(log, name);
  if (typeof original !== 'function') return;
  // Fehler aus der Pruefung der Optionen durch pino (etwa ein unbekanntes `level`) gehen an den Aufrufer.
  const hardened = function (this: unknown, bindings: unknown, ...rest: unknown[]): unknown {
    return Reflect.apply(original, this, bindingArgs(this, bindings, rest));
  };
  Reflect.set(log, name, hardened);
}

// pino macht Bindungen in `child()` und `setBindings()` sofort zu Text, ohne den Hook zu fragen, und setzt
// `formatters.bindings` fuer Kinder zurueck. Darum werden beide Methoden am Wurzel-Logger umhuellt; Kinder
// und Kindeskinder erben die Huelle ueber die Prototypkette von pino, `this` bleibt das jeweilige Kind.
export function hardenLogger(log: object): void {
  wrapBindingMethod(log, 'child');
  wrapBindingMethod(log, 'setBindings');
}
