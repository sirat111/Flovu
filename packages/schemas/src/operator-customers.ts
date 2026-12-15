import { z } from 'zod';

// Kundenliste des Betreiber-Bereichs (ADR 0069, Nachtrag 2026-12-10): Antworten von `GET /api/operator/customers` und
// `GET /api/operator/customers/:tenantId`. Ein Kunde ist ein Restaurant aus dem Verzeichnis: Kennung, Anzeigename,
// Anlagedatum — mehr nicht, vor allem keine Adresse und kein Telefon. Der Name gilt bis zur Klärung von Q98 als
// Personendatum: nie in Logs, Fehlermeldungen oder URLs.
//
// Diese Datei ist auch der schmale Eingang `@fluvo/schemas/operator-customers` für die Betreiber-App und importiert
// deshalb nur Zod.

// Ein Eintrag, den das Verzeichnis sauber liefert. `name: null` heißt geleert: ein gültiger Kunde, dessen Name nicht
// mehr gebraucht wird; ein leerer Text bleibt ungültig. `created_at` ist der Zeitpunkt, zu dem das Restaurant
// angelegt wurde, als ISO-Zeitpunkt in UTC; die Anzeige in einer Zeitzone macht die Oberfläche.
// Die Felder stehen hier eigens und nicht aus dem Verzeichnis-Schema abgeleitet: Das ist die Form der Antwort, nicht
// die der Zeile, und sie soll sich nicht still mit ihr ändern.
const OperatorCompleteCustomerSchema = z
  .object({
    entry: z.literal('complete'),
    tenant_id: z.uuid(),
    name: z.string().min(1).nullable(),
    created_at: z.iso.datetime(),
  })
  .strict();

// Ein Eintrag, dessen Zeile die Prüfung nicht besteht (etwa ein leerer Name aus dem Bestand). Er verschwindet nicht
// still, trägt aber nur seine Kennung: Die Form schließt Name und Datum aus, statt sie leer mitzuführen.
const OperatorIncompleteCustomerSchema = z
  .object({
    entry: z.literal('incomplete'),
    tenant_id: z.uuid(),
  })
  .strict();

export const OperatorCustomerSchema = z.discriminatedUnion('entry', [
  OperatorCompleteCustomerSchema,
  OperatorIncompleteCustomerSchema,
]);
export type OperatorCustomer = z.infer<typeof OperatorCustomerSchema>;

// Die Liste: nach Name sortiert, geleerte Namen danach, unvollständige Einträge am Ende. Die Reihenfolge legt der
// Server fest.
export const OperatorCustomersResponseSchema = z
  .object({ customers: z.array(OperatorCustomerSchema) })
  .strict();
export type OperatorCustomersResponse = z.infer<typeof OperatorCustomersResponseSchema>;

export const OperatorCustomerResponseSchema = z
  .object({ customer: OperatorCustomerSchema })
  .strict();
export type OperatorCustomerResponse = z.infer<typeof OperatorCustomerResponseSchema>;
