import { z } from 'zod';

// Die Frage „Adresse merken?" bei einer Lieferung (FA-05 Schritt 3, Weg B nach ADR 0007; ADR 0066 Abschnitt 1). Die
// Antwort kommt als Eingabe der Annahme an `createOrder`, nie aus dem Kanal abgeleitet (Regel 3). „Nicht gefragt"
// zaehlt wie „Nein" (FA-05 T3): Gespeichert wird nur bei „Ja".
export const RememberCustomerAnswerSchema = z.enum(['yes', 'no', 'not_asked']);
export type RememberCustomerAnswer = z.infer<typeof RememberCustomerAnswerSchema>;

// Fassung des Fragetexts, die die Annahme stellt. Aendert sich der Text, steigt die Zahl, damit der Nachweis sagt,
// worauf der Kunde geantwortet hat.
export const REMEMBER_CUSTOMER_QUESTION_VERSION = 1;

// Payload von `consent.recorded`: der Einwilligungs-Nachweis ohne Audio und ohne Personendaten. Wer gefragt hat und
// wann, stehen in Akteur und `occurred_at` der Ereigniszeile, die Bestellung in `order_id`. `customer_id` nur, wenn
// ein Kundeneintrag entstand oder aufgefrischt wurde; die interne Kennung bleibt nach einer Loeschung des Eintrags
// ohne Rueckweg zur Person stehen (ADR 0066 Abschnitt 1 und 4).
export const ConsentRecordedPayloadSchema = z
  .object({
    question: z.literal('remember_customer'),
    question_version: z.literal(REMEMBER_CUSTOMER_QUESTION_VERSION),
    answer: RememberCustomerAnswerSchema.exclude(['not_asked']),
    customer_id: z.uuid().optional(),
  })
  .strict();
export type ConsentRecordedPayload = z.infer<typeof ConsentRecordedPayloadSchema>;
