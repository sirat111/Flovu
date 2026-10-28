import { z } from 'zod';

// Lesesicht der Oberfläche auf die Antwort 201 von `POST /orders`. Maßgeblich sind nur Bestell-ID und
// Bestellnummer: ein neuer Status oder ein weiteres Feld darf eine angelegte Bestellung nie als
// „unklar“ erscheinen lassen — sie würde sonst wiederholt. Unbekannte Felder fallen weg. Die strenge
// Form des Servers ist `CreateOrderResultSchema`.
export const CreateOrderReceiptSchema = z.object({
  // Wie gespeichert: auch ohne RFC-Version (siehe read-shared.ts).
  order_id: z.guid(),
  order_number: z.string().min(1),
});
export type CreateOrderReceipt = z.infer<typeof CreateOrderReceiptSchema>;
