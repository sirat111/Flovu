// Ein Eintrag des Löschregisters (ADR 0066 Abschnitt 7): nur interne Kennungen, kein Personendatum. Er geht als eine
// Zeile JSON verschlüsselt in ein eigenes Objekt am zweiten Ort und kommt im Ernstfall als dieselbe Zeile zurück. Der
// Betreiber-Befehl in apps/api liest sie mit `DeletionRegisterEntrySchema` aus @fluvo/schemas; der Container lädt
// kein Repo-Paket (ADR 0062 D4) und prüft dieselbe Form hier. Die gemeinsame Beispielzeile
// `test/__fixtures__/register-entry.jsonl` halten beide Seiten in ihren Tests fest.
import { createHash } from 'node:crypto';
import { z } from 'zod';

const SEQ = /^[1-9]\d{0,18}$/;
// Kennungen sind UUIDs aus der Datenbank; geprüft wird die Form, nicht die Fassung.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Zeit in UTC auf Millisekunden, wie sie die Abfrage `register-after.sql` liefert.
const UTC_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const RegisterEntrySchema = z
  .object({
    seq: z.string().regex(SEQ),
    tenant_id: z.string().regex(UUID),
    target_kind: z.enum(['customer', 'order_details', 'order_notes', 'callback_ticket']),
    target_id: z.string().regex(UUID),
    occurred_at: z.string().regex(UTC_MS),
  })
  .strict();
export type RegisterEntry = z.infer<typeof RegisterEntrySchema>;

/** Die Zeile, feste Reihenfolge der Felder, ohne Zeilenende. */
export function entryLine(entry: RegisterEntry): string {
  return JSON.stringify({
    seq: entry.seq,
    tenant_id: entry.tenant_id,
    target_kind: entry.target_kind,
    target_id: entry.target_id,
    occurred_at: entry.occurred_at,
  });
}

export function parseEntryLine(line: string): RegisterEntry | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    // Kein JSON ist kein Eintrag; der Inhalt erscheint nirgends.
    return undefined;
  }
  const parsed = RegisterEntrySchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Unterordner am zweiten Ort, unter dem Präfix der Sicherungen; dieselbe Ablaufregel gilt für beide. */
export const REGISTER_FOLDER = 'deletion-register/';

const SEQ_WIDTH = 19;
const FINGERPRINT_LENGTH = 16;
const OBJECT_NAME = /^(?!0{19})\d{19}-[0-9a-f]{16}\.age$/;

/**
 * Name des Objekts: Nummer mit führenden Nullen (sortiert wie die Nummer) und ein Fingerabdruck von Restaurant, Art
 * und Ziel. Nach einem Rückspielen vergibt die Datenbank Nummern erneut; ein neuer Eintrag mit alter Nummer bekommt
 * so einen neuen Namen und scheitert nie als „gibt es schon“. Derselbe Eintrag ergibt immer denselben Namen, damit
 * ein zweites Ablegen als „gibt es schon“ abgelehnt wird. Kein Kennung im Klartext: Wer die Namen sieht, liest nichts.
 */
export function registerObjectName(entry: RegisterEntry): string {
  const fingerprint = createHash('sha256')
    .update(`${entry.tenant_id}|${entry.target_kind}|${entry.target_id}`)
    .digest('hex')
    .slice(0, FINGERPRINT_LENGTH);
  return `${entry.seq.padStart(SEQ_WIDTH, '0')}-${fingerprint}.age`;
}

/** Nur ein Name, wie `registerObjectName` ihn bildet: kein Pfad, kein Rest, nichts Fremdes. */
export function isRegisterObjectName(name: string): boolean {
  return OBJECT_NAME.test(name);
}
