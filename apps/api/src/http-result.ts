import type { FastifyReply } from 'fastify';
import type { InvalidInputResponse, ValidationIssue } from '@fluvo/schemas';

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

// Nur bei 409 geht das typisierte Ergebnis mit (es traegt nur Codes und IDs); alle anderen Ablehnungen
// bleiben ohne Details.
export async function sendOutcome(
  reply: FastifyReply,
  result: CommandOutcome,
  okStatus: 200 | 201 = 200,
): Promise<void> {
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
