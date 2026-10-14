import type { FastifyReply } from 'fastify';

// Gemeinsame Uebersetzung Kern ↔ HTTP (AP-026, Plan B4/B5; ADR 0025 Punkt 6/8).
//
// 1. Body-Pruefung mit Zod an der Grenze: schlaegt sie fehl, antwortet die Route 400 mit den FELDPFADEN
//    und Fehlercodes — NIE mit den Eingabewerten oder Zod-Meldungen (Regel 8: nichts aus dem Request in
//    die Antwort).
// 2. Typisierte Kern-Ergebnisse auf Status-Codes: `not_found` → 404 ohne jede Information (fremder Tenant
//    und „gibt es nicht" sehen gleich aus), `forbidden` → 403, `invalid_input` → 400, `locked` → 423,
//    `invalid_credentials`/`device_unknown` → 401 (generisch), jede andere typisierte Ablehnung (z. B.
//    `invalid_transition`, `already_settled`, `day_not_closable`, `outside_delivery_area`, `last_owner`,
//    `owner_exists`, `invitation_invalid`) → 409 mit dem Ergebnis des Kerns (nur IDs/Codes, personenfrei).
//    Erfolg → 200/201 mit dem Kern-Ergebnis.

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

export interface ValidationIssue {
  readonly path: string;
  readonly code: string;
}

// Gibt den geprueften Body zurueck oder antwortet 400 und liefert `undefined` (die Route bricht dann ab).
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
  await reply.code(400).send({ error: 'invalid_input', issues });
  return undefined;
}

// Kleinster gemeinsamer Nenner aller Kern-Ergebnisse: Erfolg oder typisierter Fehlercode.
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
      return 400;
    case 'locked':
      return 423;
    case 'invalid_credentials':
    case 'device_unknown':
    case 'session_unknown':
      return 401;
    default:
      return 409;
  }
}

// Sendet ein Kern-Ergebnis. Bei 409 geht das typisierte Ergebnis mit (es traegt nur Codes und IDs, z. B.
// `from`/`to` oder die offenen Posten eines Tages); alle anderen Ablehnungen bleiben ohne Details.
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
  // 401 bleibt generisch — `invalid_credentials` und `device_unknown` sind nach aussen EIN Fall.
  await reply.code(status).send({ error: status === 401 ? 'unauthorized' : code });
}
