import { z } from 'zod';

// Beginn und Ende eines Betreiber-Zugriffs im Event-Log des Restaurants (ADR 0075 Punkt 4): `operator.entered` und
// `operator.left`, ohne Bestellbezug und ohne Payload. Die Eingabe nennt nur, ob begonnen oder beendet, und das
// Betreiber-Konto. Den Akteur `operator:<uuid>` bildet der Kern-Befehl selbst: So kann kein Aufrufer einen Zugriff
// unter einer Person des Restaurants schreiben. Das Restaurant kommt allein aus der Transaktion. Ohne
// Idempotenz-Schluessel: Jeder Zugriff ist ein eigener Eintrag, auch der zweite desselben Kontos.
export const RecordOperatorAccessInputSchema = z
  .object({
    event: z.enum(['entered', 'left']),
    account_id: z.uuid(),
  })
  .strict();
export type RecordOperatorAccessInput = z.infer<typeof RecordOperatorAccessInputSchema>;

export const RecordOperatorAccessErrorSchema = z.enum(['invalid_input']);
export type RecordOperatorAccessError = z.infer<typeof RecordOperatorAccessErrorSchema>;

// Erfolg heisst immer: genau ein neues Ereignis. Eine Wiederholung ohne Wirkung gibt es hier nicht.
export const RecordOperatorAccessResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }).strict(),
  z.object({ ok: z.literal(false), error: RecordOperatorAccessErrorSchema }).strict(),
]);
export type RecordOperatorAccessResult = z.infer<typeof RecordOperatorAccessResultSchema>;
