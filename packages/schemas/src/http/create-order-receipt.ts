import { z } from 'zod';
import { StoredIdSchema } from './read-shared.js';

// Lesesicht der Oberfläche auf die Antwort 201 von `POST /orders`. Maßgeblich sind nur Bestell-ID und
// Bestellnummer: ein neuer Status oder ein weiteres Feld darf eine angelegte Bestellung nie als
// „unklar“ erscheinen lassen — sie würde sonst wiederholt. Unbekannte Felder fallen weg. Die strenge
// Form des Servers ist `CreateOrderResultSchema`.
export const CreateOrderReceiptSchema = z.object({
  order_id: StoredIdSchema,
  order_number: z.string().min(1),
});
export type CreateOrderReceipt = z.infer<typeof CreateOrderReceiptSchema>;
