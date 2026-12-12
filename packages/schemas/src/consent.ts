import { z } from 'zod';

// Die Frage „Adresse merken?" bei einer Lieferung (FA-05 Schritt 3, Weg B nach ADR 0007; ADR 0066 Abschnitt 1). Die
// Antwort kommt als Eingabe der Annahme an `createOrder`, nie aus dem Kanal abgeleitet (Regel 3). „Nicht gefragt"
// zaehlt wie „Nein" (FA-05 T3): Gespeichert wird nur bei „Ja".
export const RememberCustomerAnswerSchema = z.enum(['yes', 'no', 'not_asked']);
export type RememberCustomerAnswer = z.infer<typeof RememberCustomerAnswerSchema>;

// Fassungen des Fragetexts: 1 stellt die Annahme, 2 sagt die KI am Telefon vor (`retell-ai/flow/bestellung/texte.md`
// S6). Jeder geaenderte Text bekommt eine neue Zahl, damit der Nachweis sagt, worauf der Kunde geantwortet hat; eine
// vergebene Zahl wird nie umgedeutet. Wer fragt, nennt seine Fassung; ohne Angabe gilt die der Annahme. Der Kern leitet
// sie nie aus dem Kanal ab (Regel 3).
export const REMEMBER_CUSTOMER_QUESTION_VERSION = 1;
export const REMEMBER_CUSTOMER_PHONE_QUESTION_VERSION = 2;
export const RememberCustomerQuestionVersionSchema = z.union([
  z.literal(REMEMBER_CUSTOMER_QUESTION_VERSION),
  z.literal(REMEMBER_CUSTOMER_PHONE_QUESTION_VERSION),
]);
export type RememberCustomerQuestionVersion = z.infer<typeof RememberCustomerQuestionVersionSchema>;

// Antwort und Fassung gehoeren zusammen: Eine Antwort ohne Fassung ist kein Nachweis.
export const RememberCustomerConsentSchema = z
  .object({
    answer: RememberCustomerAnswerSchema.exclude(['not_asked']),
    question_version: RememberCustomerQuestionVersionSchema,
  })
  .strict();
export type RememberCustomerConsent = z.infer<typeof RememberCustomerConsentSchema>;

// Payload von `consent.recorded`: der Einwilligungs-Nachweis ohne Audio und ohne Personendaten. Wer gefragt hat und
// wann, stehen in Akteur und `occurred_at` der Ereigniszeile, die Bestellung in `order_id`. `customer_id` nur, wenn
// ein Kundeneintrag entstand oder aufgefrischt wurde; die interne Kennung bleibt nach einer Loeschung des Eintrags
// ohne Rueckweg zur Person stehen (ADR 0066 Abschnitt 1 und 4).
export const ConsentRecordedPayloadSchema = z
  .object({
    question: z.literal('remember_customer'),
    question_version: RememberCustomerQuestionVersionSchema,
    answer: RememberCustomerAnswerSchema.exclude(['not_asked']),
    customer_id: z.uuid().optional(),
  })
  .strict();
export type ConsentRecordedPayload = z.infer<typeof ConsentRecordedPayloadSchema>;
