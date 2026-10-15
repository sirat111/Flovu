import { z } from 'zod';
import { NonNegativeCentsSchema } from './money.js';

// Lieferzone und ihre PLZ-/Ortsteil-Liste (FA-17). `tenant_id` ist eine reine DB-Spalte und steht hier
// nicht.
//
// Die Zonenwerte sind nullable: eine Zone darf ohne Lieferzeit, Gebuehr oder Mindestbestellwert
// existieren (FA-17). Fehlt Gebuehr oder Mindestbestellwert, lehnt `createOrder` typisiert mit
// `delivery_unavailable` ab statt mit einem DB-Fehler.

// Gegen Aufblaehung.
export const MAX_ZONE_NAME_LENGTH = 100;
export const MAX_POSTAL_CODE_LENGTH = 20;
export const MAX_DISTRICT_LENGTH = 100;

export const DeliveryZoneSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(1).max(MAX_ZONE_NAME_LENGTH),
    delivery_time_minutes: z.number().int().nonnegative().nullable(),
    delivery_fee_cents: NonNegativeCentsSchema.nullable(),
    // Gilt fuer den Warenwert ohne Gebuehr (FA-01).
    min_order_cents: NonNegativeCentsSchema.nullable(),
  })
  .strict();
export type DeliveryZone = z.infer<typeof DeliveryZoneSchema>;

// PLZ-Format bewusst nicht fest verdrahtet, weil die Laengen im DACH-Raum je Land verschieden sind
// (ADR 0019). Gematcht wird ueber eine normalisierte Form (zone-assignment.ts), gespeichert wie
// gepflegt.
export const DeliveryZoneAreaSchema = z
  .object({
    id: z.uuid(),
    zone_id: z.uuid(),
    postal_code: z.string().min(1).max(MAX_POSTAL_CODE_LENGTH),
    // `null` = Zone nur ueber die PLZ definiert.
    district: z.string().min(1).max(MAX_DISTRICT_LENGTH).nullable(),
  })
  .strict();
export type DeliveryZoneArea = z.infer<typeof DeliveryZoneAreaSchema>;
