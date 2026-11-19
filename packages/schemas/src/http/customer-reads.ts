import { z } from 'zod';

// Antwort der Suche nach einem gemerkten Kunden (ADR 0066 Abschnitt 3a): hoechstens ein Eintrag, nur bei genauem
// Treffer auf die ganze Rufnummer. Anders als die Suche der Seite „Heute" (ADR 0038 Punkt 4) traegt die Antwort Name
// und Adresse, weil die Annahme damit das Formular fuellt. Die Werte stehen nur im Antwort-Koerper, nie in Logs.

const OptionalText = z.string().min(1).nullable();

export const RememberedCustomerSchema = z
  .object({
    id: z.uuid(),
    name: OptionalText,
    phone_display: z.string().min(1),
    street: OptionalText,
    house_number: OptionalText,
    postal_code: OptionalText,
    city_district: OptionalText,
    floor: OptionalText,
  })
  .strict();
export type RememberedCustomer = z.infer<typeof RememberedCustomerSchema>;

export const CustomerSearchResponseSchema = z
  .object({ customer: RememberedCustomerSchema.nullable() })
  .strict();
export type CustomerSearchResponse = z.infer<typeof CustomerSearchResponseSchema>;
