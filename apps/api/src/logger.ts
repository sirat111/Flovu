import type { FastifyRequest, FastifyServerOptions } from 'fastify';

// Logger ohne Personendaten (Regel 8, ADR 0035 Punkt 5). Fastifys Standard-Serializer schreiben URL,
// Host, IP und Port — die URL traegt Kennungen, die IP ist personenbezogen. Diese Serializer lassen nur
// Methode, Routen-MUSTER, Status, Fehlertyp/-code und Programmstellen des Stacks durch. Body, Header und Cookies erreichen den
// Logger nie, weil kein Serializer sie liest.

export interface LogTarget {
  readonly level: string;
  readonly stream: { write(line: string): void };
}

// Ohne Treffer gibt es kein Muster; die echte URL waere ein Leck.
const UNMATCHED_ROUTE = '(unmatched)';

function serializeRequest(request: FastifyRequest): Record<string, string> {
  return { method: request.method, route: request.routeOptions.url ?? UNMATCHED_ROUTE };
}

function serializeReply(reply: { readonly statusCode: number }): { statusCode: number } {
  return { statusCode: reply.statusCode };
}

// Fastifys Typ verlangt `message`; sie wird immer durch einen Platzhalter ersetzt.
const REDACTED = '[redacted]';

// Ein V8-Stack beginnt mit „Name: Meldung" (die Meldung kann mehrzeilig sein) und listet danach
// Programmstellen („    at fn (datei:zeile)"). Nur diese Programmstellen bleiben: sie machen einen 500er
// auffindbar und tragen keine Werte. Die Kopfzeilen werden anhand der Zeilenzahl der Meldung
// uebersprungen, damit eine Meldung mit eingeschmuggeltem „at" nicht durchrutscht.
function stackFrames(error: object): string {
  const stack = 'stack' in error && typeof error.stack === 'string' ? error.stack : '';
  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
  const headerLines = message.split('\n').length;
  const frames = stack
    .split('\n')
    .slice(headerLines)
    .filter((line) => /^\s+at /.test(line));
  return frames.length === 0 ? REDACTED : frames.map((line) => line.trim()).join('\n');
}

// Ohne Prototyp (`Object.create(null)`) gibt es keinen `constructor`; der Serializer darf nie selbst
// werfen, sonst ginge genau diese Fehlerzeile verloren.
function typeName(error: object): string {
  const ctor: unknown = Reflect.get(error, 'constructor');
  return typeof ctor === 'function' && ctor.name !== '' ? ctor.name : 'Object';
}

// Fehlermeldungen tragen oft Eingabewerte (pg nennt Schluessel und Werte) — deshalb nur Typ, Code und
// Programmstellen.
export function serializeError(error: unknown): SerializedError {
  if (typeof error !== 'object' || error === null) {
    return { type: typeof error, message: REDACTED, stack: REDACTED };
  }
  const type = typeName(error);
  const stack = stackFrames(error);
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  return code === undefined
    ? { type, message: REDACTED, stack }
    : { type, code, message: REDACTED, stack };
}

interface SerializedError {
  readonly [key: string]: unknown;
  readonly type: string;
  readonly code?: string;
  readonly message: string;
  readonly stack: string;
}

// Zweite Sicherung (Skill fluvo-compliance): Gelangt doch ein Objekt mit Personendaten- oder Anmeldefeldern in
// einen Logaufruf, schwaerzt pino sie nach dem Feldnamen, oben und eine Ebene tiefer. Tiefer reicht ein
// Feldname-Pfad in pino nicht; dort gilt allein die Sorgfalt des Aufrufers. `delivery_*` steht einzeln, weil
// pino keine Praefixe kennt. `note` deckt auch `closures.note`. Neue Felder auch im Muster `pii` des
// Hooks (.claude/hooks/post-edit-checks.mjs) eintragen und umgekehrt.
const REDACTED_FIELDS = [
  // Personendaten
  'contact_name',
  'contact_phone',
  'contact_phone_key',
  'phone',
  'phone_display',
  'phone_key',
  'name',
  'street',
  'house_number',
  'postal_code',
  'city',
  'city_district',
  'floor',
  'address',
  'email',
  'ip',
  'delivery_street',
  'delivery_house_number',
  'delivery_postal_code',
  'delivery_city_district',
  'delivery_floor',
  'delivery_address',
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
  // Rufnummern und Gespraechstext eines Anrufs der Telefon-KI (Felder von Retell und die neutrale Form)
  'caller_phone',
  'from_number',
  'to_number',
  'user_number',
  'transcript',
  'transcript_object',
  // Anmeldung, Tokens und ihre Hashes
  'authorization',
  'cookie',
  'token',
  'pin',
  'session_token',
  'device_token',
  'email_token',
  'qr_token',
  'invitation_token',
  'token_hash',
  'auth_token_hash',
  'pin_hash',
  // Betreiber-Anmeldung (ADR 0070): Passwort, eingetippter Kontoname, gespeicherter Hash und verschluesseltes
  // Geheimnis. `code` steht bewusst nicht hier: Unter diesem Namen loggen Fehler ihren SQLSTATE und Pruefungen ihren
  // Code, ohne die ein Fehler nicht auffindbar waere.
  'password',
  'login',
  'password_hash',
  'totp_secret_enc',
  // Gesetztes Cookie einer Antwort, darin das Sitzungs-Token.
  'set-cookie',
] as const;

// Ein Name mit Bindestrich braucht in pino die Klammer-Schreibweise.
const redactPathsOf = (field: string): string[] =>
  /^[a-z_]+$/.test(field) ? [field, `*.${field}`] : [`["${field}"]`, `*["${field}"]`];

const REDACT_PATHS = REDACTED_FIELDS.flatMap(redactPathsOf);

export function loggerOptions(target: LogTarget): NonNullable<FastifyServerOptions['logger']> {
  return {
    level: target.level,
    stream: target.stream,
    // Ohne `base` kein Rechnername und keine Prozess-ID in jeder Zeile.
    base: null,
    serializers: { req: serializeRequest, res: serializeReply, err: serializeError },
    redact: { paths: REDACT_PATHS, censor: REDACTED },
  };
}
