import { z } from 'zod';
import { StaffAccessTicketSchema } from './staff-access-ticket.js';

// Kundenliste des Betreiber-Bereichs (ADR 0069, Nachtrag 2026-12-10): Antworten von `GET /api/operator/customers` und
// `GET /api/operator/customers/:tenantId`. Ein Kunde ist ein Restaurant aus dem Verzeichnis: Kennung, Anzeigename,
// Anlagedatum — mehr nicht, vor allem keine Adresse und kein Telefon. Der Name gilt bis zur Klärung von Q98 als
// Personendatum: nie in Logs, Fehlermeldungen oder URLs.
//
// Diese Datei ist auch der schmale Eingang `@fluvo/schemas/operator-customers` für die Betreiber-App und importiert
// deshalb nur Zod und Dateien, die selbst nur Zod brauchen.

// Fester Pfad der Kundenliste im Betreiber-Bereich; die Seite eines Kunden liegt darunter unter seiner Kennung. Die
// Betreiber-App legt ihre Seiten damit fest, und der Server bildet daraus den Rückweg aus dem Betrieb eines
// Restaurants (ADR 0075 Punkt 2).
export const OPERATOR_CUSTOMERS_PATH = '/kunden';

const CUSTOMER_PAGE_PATH = new RegExp(
  `^${OPERATOR_CUSTOMERS_PATH}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
);

// Rückweg aus dem Betrieb eines Restaurants: die ganze Adresse der Seite dieses Kunden im Betreiber-Bereich, gebildet
// am Server. Nur http(s), ohne Anmeldedaten, Abfrage oder Anker, Pfad genau `/kunden/<Kennung>`.
export const OperatorReturnUrlSchema = z.string().refine((value) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // Keine absolute Adresse: abgewiesen, wie jede andere falsche Form.
    return false;
  }
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    !value.includes('?') &&
    !value.includes('#') &&
    CUSTOMER_PAGE_PATH.test(url.pathname)
  );
}, 'not the address of a customer page');
export type OperatorReturnUrl = z.infer<typeof OperatorReturnUrlSchema>;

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

// `can_enter` steht nur da, wenn der Server den Weg in den Betrieb anbietet (ADR 0075 Nachtrag 2026-12-14 Punkt 4);
// ist er aus, ist die Antwort dieselbe wie ohne ihn. Ebenso `has_contract` für den Vertrag je Kunde (ADR 0069, Nachtrag
// 2026-12-22): Ohne das Feld fragt die Seite den Vertrag gar nicht erst an.
export const OperatorCustomerResponseSchema = z
  .object({
    customer: OperatorCustomerSchema,
    can_enter: z.literal(true).optional(),
    has_contract: z.literal(true).optional(),
  })
  .strict();
export type OperatorCustomerResponse = z.infer<typeof OperatorCustomerResponseSchema>;

// `POST /api/operator/customers/:tenantId/access`: die erneute Code-Abfrage vor dem Zugriff auf den Betrieb eines
// Kunden (ADR 0075 Punkt 6). Wie bei der Anmeldung begrenzt der Body nur die Länge; ein Code in falscher Form ist ein
// falscher Versuch wie jeder andere.
export const OperatorCustomerAccessBodySchema = z.object({ code: z.string().max(16) }).strict();
export type OperatorCustomerAccessBody = z.infer<typeof OperatorCustomerAccessBodySchema>;

// Das Einmal-Ticket und die Adresse, an die der Browser es als Formular schickt. Nur `http` und `https`: Die Adresse
// wird zum Ziel eines Formulars, ein `javascript:` liefe sonst als Skript.
export const OperatorCustomerAccessResponseSchema = z
  .object({
    ticket: StaffAccessTicketSchema,
    redeem_url: z.url({ protocol: /^https?$/ }),
  })
  .strict();
export type OperatorCustomerAccessResponse = z.infer<typeof OperatorCustomerAccessResponseSchema>;
