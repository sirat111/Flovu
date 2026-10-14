import { z } from 'zod';

// Lieferadresse, Klasse a (ADR 0016): landet nur in `order_customer_details`, nie im Ereignis, in Logs
// oder Fehlermeldungen. `city_district` dient der Zonen-Zuordnung. Gespeichert wird wie erfasst,
// gematcht ueber eine normalisierte Form (zone-assignment.ts). PLZ-Format nicht fest verdrahtet, weil
// es im DACH-Raum je Land verschieden ist (ADR 0019).

// Gegen Aufblaehung der Klasse-a-Spalten durch die KI oder einen fehlerhaften Aufrufer.
export const MAX_STREET_LENGTH = 200;
export const MAX_HOUSE_NUMBER_LENGTH = 20;
export const MAX_ADDRESS_POSTAL_CODE_LENGTH = 20;
export const MAX_CITY_DISTRICT_LENGTH = 100;
export const MAX_FLOOR_LENGTH = 50;

export const DeliveryAddressSchema = z
  .object({
    street: z.string().min(1).max(MAX_STREET_LENGTH),
    house_number: z.string().min(1).max(MAX_HOUSE_NUMBER_LENGTH),
    postal_code: z.string().min(1).max(MAX_ADDRESS_POSTAL_CODE_LENGTH),
    city_district: z.string().min(1).max(MAX_CITY_DISTRICT_LENGTH).optional(),
    floor: z.string().min(1).max(MAX_FLOOR_LENGTH).optional(),
  })
  .strict();
export type DeliveryAddress = z.infer<typeof DeliveryAddressSchema>;
