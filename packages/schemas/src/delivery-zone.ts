import { z } from 'zod';
import { NonNegativeCentsSchema } from './money.js';

// Lieferzone und ihre PLZ-/Ortsteil-Liste (AP-020, Plan B1; K5 `delivery_zones`,
// `delivery_zone_areas`, FA-17 Runde 60). Eine Definition je Datenform; Typ per z.infer; snake_case
// wie die DB-Spalten; `.strict()`. `tenant_id` ist eine reine DB-Spalte und steht hier nicht.
//
// Die drei Zonenwerte sind je nullable (FA-17 1a, architect-Entscheidung 5): eine Zone darf ohne
// Lieferzeit, Gebuehr oder Mindestbestellwert existieren — fehlt Gebuehr oder Mindestbestellwert,
// macht `createOrder` daraus die typisierte Ablehnung `delivery_unavailable`, kein DB-Fehler.
// Betraege sind Ganzzahl in Cent und nie negativ ([FEST 5]).

// Obergrenzen der Textfelder gegen Aufblaehung (Muster create-order.ts).
export const MAX_ZONE_NAME_LENGTH = 100;
export const MAX_POSTAL_CODE_LENGTH = 20;
export const MAX_DISTRICT_LENGTH = 100;

export const DeliveryZoneSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(1).max(MAX_ZONE_NAME_LENGTH),
    delivery_time_minutes: z.number().int().nonnegative().nullable(),
    delivery_fee_cents: NonNegativeCentsSchema.nullable(),
    // Mindestbestellwert auf den Warenwert ohne Gebuehr (FA-01 9a).
    min_order_cents: NonNegativeCentsSchema.nullable(),
  })
  .strict();
export type DeliveryZone = z.infer<typeof DeliveryZoneSchema>;

// PLZ-Format bewusst NICHT fest verdrahtet (Sirat 2026-10-06: zunaechst Deutschland, Laenge je Land
// spaeter; ADR 0019 DACH) — nur „nicht leer" und eine Obergrenze. Gematcht wird ueber eine
// normalisierte Form (zone-assignment.ts), gespeichert wie gepflegt.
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
