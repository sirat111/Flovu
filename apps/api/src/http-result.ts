import type { FastifyReply } from 'fastify';
import type { FieldIssue, InvalidInputResponse, ValidationIssue } from '@fluvo/schemas';

// Uebersetzung Kern ↔ HTTP (ADR 0025). Validierungsfehler nennen nur Feldpfade und Codes, nie
// Eingabewerte oder Zod-Meldungen — nichts aus dem Request gelangt in die Antwort. `not_found` bleibt
// ohne Information, damit ein fremder Tenant wie „gibt es nicht" aussieht.

// Strukturelle Sicht auf `schema.safeParse` — so braucht apps/api keinen eigenen zod-Import.
export interface BodySchema<T> {
  safeParse(input: unknown):
    | { readonly success: true; readonly data: T }
    | {
        readonly success: false;
        readonly error: {
          readonly issues: ReadonlyArray<{
            readonly path: ReadonlyArray<PropertyKey>;
            readonly code?: string;
          }>;
        };
      };
}

export async function parseBody<T>(
  schema: BodySchema<T>,
  input: unknown,
  reply: FastifyReply,
): Promise<T | undefined> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issues: ValidationIssue[] = parsed.error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join('.'),
    code: issue.code ?? 'invalid',
  }));
  const response: InvalidInputResponse = { error: 'invalid_input', issues };
  await reply.code(400).send(response);
  return undefined;
}

// Eine Antwort, die ihr eigenes Schema verletzt: ein Programmierfehler, der als 500 endet. Der Fehler traegt je Befund
// nur Feldpfad und Zod-Code, nie einen Wert und nie die Meldung von Zod; so kann ueber ihn nichts aus der Antwort ins
// Protokoll, in die Meldung oder in die Fehlerantwort geraten.
export class InvalidReplyError extends Error {
  readonly issues: readonly FieldIssue[];

  constructor(issues: readonly FieldIssue[]) {
    super('reply does not match its schema');
    this.name = 'InvalidReplyError';
    this.issues = issues;
  }
}

// Prueft eine Antwort streng gegen ihr Schema, bevor sie hinausgeht (ADR 0025, Nachtrag zur Antwort-Seite): Die
// Oberflaechen ueberlesen unbekannte Felder, deshalb haelt allein diese Pruefung ein fremdes Feld zurueck. Zurueck
// kommt, was das Schema gelesen hat. Nach einem Befehl, der etwas speichert, laeuft die Pruefung in dessen
// Transaktion: Scheitert sie, ist nichts gespeichert, und der 500 stimmt.
export function checkReply<T>(schema: BodySchema<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new InvalidReplyError(
    parsed.error.issues.map((issue) => ({
      path: issue.path.map((segment) => String(segment)).join('.'),
      code: issue.code ?? 'invalid',
    })),
  );
}

export type CommandOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string }
  | { readonly ok: false; readonly reason: string };

function codeOf(result: Exclude<CommandOutcome, { ok: true }>): string {
  return 'error' in result ? result.error : result.reason;
}

export function statusForRejection(code: string): number {
  switch (code) {
    case 'not_found':
      return 404;
    case 'forbidden':
      return 403;
    case 'invalid_input':
    // Ein Eingabefehler wie `invalid_input`, nur mit eigenem Code fuer die Annahme (ADR 0048).
    case 'manual_total_exceeds_limit':
      return 400;
    case 'locked':
      return 423;
    case 'invalid_credentials':
    case 'device_unknown':
    case 'session_unknown':
      return 401;
    // Die neue Summe (ADR 0070 Punkt 1) muss mit hinaus; nur 409 traegt das typisierte Ergebnis. Bewusst nicht ueber
    // den Rueckfall, damit eine Aenderung dort diesen Code nicht mitnimmt.
    case 'total_changed':
      return 409;
    default:
      return 409;
  }
}

// Ein Ergebnis, das `checkOutcome` geprueft hat. Der Schluessel verlaesst diese Datei nicht: Nur `checkOutcome` stellt
// den Wert her, und `sendOutcome` nimmt nichts anderes an. Eine Route, die ein ungeprueftes Ergebnis senden will,
// kompiliert deshalb nicht.
const CHECKED = Symbol('checked outcome');
export interface CheckedOutcome {
  readonly [CHECKED]: CommandOutcome;
}

export type ReadBy<Schema> = Schema extends BodySchema<infer T> ? T : never;

// Der Kern gibt Listen nur lesbar zurueck, die Schemas lesen sie veraenderbar; fuer den Vergleich der Formen zaehlt
// das nicht.
type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

// Die Formen eines Ergebnisses, die kein Schema liest. Eine Ablehnung, die nur ihren Code traegt, braucht keines.
type Uncovered<Result, Known> = Result extends Known
  ? never
  : Result extends { readonly ok: false }
    ? Exclude<keyof Result, 'ok' | 'error' | 'reason'> extends never
      ? never
      : Result
    : Result;
export type Covered<Result, Known> = [Uncovered<Result, DeepReadonly<Known>>] extends [never]
  ? unknown
  : { readonly missingReplySchemaFor: Uncovered<Result, DeepReadonly<Known>> };

// Nur `ok` und der Code, sonst nichts.
function codeOnly(result: Exclude<CommandOutcome, { ok: true }>): CommandOutcome | undefined {
  const others = Object.keys(result).filter((key) => !['ok', 'error', 'reason'].includes(key));
  if (others.length > 0) return undefined;
  return 'error' in result
    ? { ok: false, error: result.error }
    : { ok: false, reason: result.reason };
}

// Prueft das Ergebnis eines Befehls so, wie es hinausgeht. Der Erfolg wird gegen `ok` geprueft. Eine Ablehnung mit 409
// geht ganz hinaus: Sie wird gegen die Schemas in `conflicts` geprueft (ohne solche gegen `ok`, wenn dieses Schema
// auch die Ablehnungen liest); liest keines sie, darf sie nur ihren Code tragen. Von jeder anderen Ablehnung bleibt
// ohnehin nur der Code. Der Typ bindet das Ergebnis des Kerns an die Schemas: Kann der Kern eine Form mit Einzelheiten
// liefern, die keines davon liest, kompiliert der Aufruf nicht.
export function checkOutcome<
  Result extends CommandOutcome,
  Ok extends CommandOutcome,
  const Conflicts extends readonly BodySchema<CommandOutcome>[] = [],
>(
  result: Result & Covered<Result, Ok | ReadBy<Conflicts[number]>>,
  ok: BodySchema<Ok>,
  ...conflicts: Conflicts
): CheckedOutcome {
  const outcome: CommandOutcome = result;
  if (outcome.ok) return { [CHECKED]: checkReply(ok, outcome) };
  const code = codeOf(outcome);
  if (statusForRejection(code) !== 409) return { [CHECKED]: { ok: false, error: code } };
  for (const schema of conflicts.length > 0 ? conflicts : [ok]) {
    const parsed = schema.safeParse(outcome);
    if (parsed.success) return { [CHECKED]: parsed.data };
  }
  const bare = codeOnly(outcome);
  if (bare !== undefined) return { [CHECKED]: bare };
  // Kein Schema liest die Ablehnung, und sie traegt mehr als ihren Code.
  throw new InvalidReplyError([{ path: '', code: 'unrecognized_rejection' }]);
}

// Eine Ablehnung, die nur ihren Code traegt: Hinaus geht allein der Code. Eine Form mit Einzelheiten nimmt der Typ
// nicht an; sie braucht `checkOutcome` mit ihrem Schema.
export function checkRejection<Result extends Exclude<CommandOutcome, { ok: true }>>(
  result: Result & Covered<Result, never>,
): CheckedOutcome {
  const rejection: Exclude<CommandOutcome, { ok: true }> = result;
  return { [CHECKED]: { ok: false, error: codeOf(rejection) } };
}

// Nur bei 409 geht das typisierte Ergebnis mit (es traegt nur Codes und IDs); alle anderen Ablehnungen
// bleiben ohne Details.
export async function sendOutcome(
  reply: FastifyReply,
  checked: CheckedOutcome,
  okStatus: 200 | 201 = 200,
): Promise<void> {
  const result = checked[CHECKED];
  if (result.ok) {
    await reply.code(okStatus).send(result);
    return;
  }
  const code = codeOf(result);
  const status = statusForRejection(code);
  if (status === 409) {
    await reply.code(status).send(result);
    return;
  }
  // 401 bleibt generisch: falsche Anmeldedaten und unbekanntes Geraet sind nach aussen nicht
  // unterscheidbar.
  await reply.code(status).send({ error: status === 401 ? 'unauthorized' : code });
}
