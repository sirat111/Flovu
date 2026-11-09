import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_ORDER_TOTAL_CENTS } from './create-order.js';
import {
  MAX_DISTRICT_LENGTH,
  MAX_POSTAL_CODE_LENGTH,
  MAX_ZONE_NAME_LENGTH,
} from './delivery-zone.js';
import { DeliveryPlaceIssueSchema, DeliveryPlaceSchema } from './http/delivery-reads.js';
import { StoredIdSchema } from './http/read-shared.js';
import { NonNegativeCentsSchema } from './money.js';
import { NO_CONTROL_OR_FORMAT_CHARS } from './street.js';
import { UserRoleSchema } from './user-role.js';

// Pflege der Lieferzonen und der Abholzeit durch den Inhaber (FA-17, Q47). Rolle und Akteur setzt die aufrufende
// Schicht aus der Sitzung, nie aus dem Body. Eine Zone braucht Gebuehr und Mindestbestellwert, sonst liefert sie
// nicht (`delivery_unavailable`); die Lieferzeit darf fehlen (FA-17 1a). Ob Lieferzeit und Abholzeit auf dem Raster
// des Restaurants liegen, prueft der Kern, weil das Raster eine Einstellung je Restaurant ist.

// Mehr als eine ganze Bestellung kann weder Gebuehr noch Mindestbestellwert sein; die `integer`-Spalten halten das.
export const MAX_ZONE_AMOUNT_CENTS = MAX_ORDER_TOTAL_CENTS;
// Gegen Aufblaehung: mehr Orte legt niemand auf einmal an.
export const MAX_ZONE_AREAS = 100;
// Obergrenze vor dem Raster: ein Tag.
const MAX_MINUTES = 24 * 60;
// Rohlaenge vor dem Trimmen.
const MAX_RAW_TEXT_LENGTH = 200;

const ZoneAmountSchema = NonNegativeCentsSchema.max(MAX_ZONE_AMOUNT_CENTS);
const MinutesSchema = z.number().int().positive().max(MAX_MINUTES);

// Getrimmt, damit Leerzeichen keine zweite gleichnamige Zone ergeben; unsichtbare Zeichen werden abgelehnt.
const ZoneNameSchema = z
  .string()
  .max(MAX_RAW_TEXT_LENGTH)
  .transform((raw) => raw.trim())
  .pipe(z.string().min(1).max(MAX_ZONE_NAME_LENGTH).regex(NO_CONTROL_OR_FORMAT_CHARS));

// Ein Ort wird mit denselben Regeln geprueft, mit denen die Annahme ihn anbietet (`DeliveryPlaceSchema`): was die
// Pflege speichert, kann die Annahme auch waehlen. Ein leerer Ortsteil heisst „ganze PLZ".
const AreaPostalCodeSchema = z
  .string()
  .max(MAX_RAW_TEXT_LENGTH)
  .transform((raw) => raw.trim())
  .pipe(DeliveryPlaceSchema.shape.postal_code);

const AreaDistrictSchema = z
  .string()
  .max(MAX_RAW_TEXT_LENGTH)
  .transform((raw) => {
    const trimmed = raw.trim();
    return trimmed === '' ? null : trimmed;
  })
  .pipe(DeliveryPlaceSchema.shape.district)
  .nullable();

export const DeliveryZoneAreaInputSchema = z
  .object({
    postal_code: AreaPostalCodeSchema,
    district: AreaDistrictSchema.optional(),
  })
  .strict();
export type DeliveryZoneAreaInput = z.infer<typeof DeliveryZoneAreaInputSchema>;

const ZoneValuesShape = {
  name: ZoneNameSchema,
  // `null` = keine Lieferzeit gepflegt; die KI nennt dann „ca. eine Stunde" (FA-17 1a).
  delivery_time_minutes: MinutesSchema.nullable(),
  delivery_fee_cents: ZoneAmountSchema,
  // Gilt fuer den Warenwert ohne Gebuehr (FA-01).
  min_order_cents: ZoneAmountSchema,
} as const;

const CreateZoneShape = {
  ...ZoneValuesShape,
  // Eine Zone ohne Ort traefe nie eine Adresse; die erste kommt deshalb mit dem Anlegen.
  areas: z.array(DeliveryZoneAreaInputSchema).min(1).max(MAX_ZONE_AREAS),
} as const;

export const CreateDeliveryZoneInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, ...CreateZoneShape })
  .strict();
export type CreateDeliveryZoneInput = z.infer<typeof CreateDeliveryZoneInputSchema>;

// Zod 4 erlaubt `.omit()` nicht auf verfeinerten Objekten: Kern-Eingabe und Route-Body bauen deshalb auf
// denselben Feldern und derselben Regel auf. Gebuehr und Mindestwert lassen sich nicht entfernen (Q47).
export const DeliveryZoneChangeShape = {
  name: ZoneNameSchema.optional(),
  delivery_time_minutes: MinutesSchema.nullable().optional(),
  delivery_fee_cents: ZoneAmountSchema.optional(),
  min_order_cents: ZoneAmountSchema.optional(),
} as const;

export function changesZone(change: {
  readonly name?: string | undefined;
  readonly delivery_time_minutes?: number | null | undefined;
  readonly delivery_fee_cents?: number | undefined;
  readonly min_order_cents?: number | undefined;
}): boolean {
  return (
    change.name !== undefined ||
    change.delivery_time_minutes !== undefined ||
    change.delivery_fee_cents !== undefined ||
    change.min_order_cents !== undefined
  );
}

const ZONE_CHANGE_REQUIRED = 'at least one value of the zone is required';

export const UpdateDeliveryZoneInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    zone_id: z.uuid(),
    ...DeliveryZoneChangeShape,
  })
  .strict()
  .refine(changesZone, { message: ZONE_CHANGE_REQUIRED });
export type UpdateDeliveryZoneInput = z.infer<typeof UpdateDeliveryZoneInputSchema>;

export const ArchiveDeliveryZoneInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, zone_id: z.uuid() })
  .strict();
export type ArchiveDeliveryZoneInput = z.infer<typeof ArchiveDeliveryZoneInputSchema>;

export const AddDeliveryZoneAreaInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    zone_id: z.uuid(),
    ...DeliveryZoneAreaInputSchema.shape,
  })
  .strict();
export type AddDeliveryZoneAreaInput = z.infer<typeof AddDeliveryZoneAreaInputSchema>;

export const RemoveDeliveryZoneAreaInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, area_id: z.uuid() })
  .strict();
export type RemoveDeliveryZoneAreaInput = z.infer<typeof RemoveDeliveryZoneAreaInputSchema>;

export const SetPickupTimeInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, pickup_time_minutes: MinutesSchema })
  .strict();
export type SetPickupTimeInput = z.infer<typeof SetPickupTimeInputSchema>;

// --- Route-Bodies: ohne Rolle, Akteur und IDs aus dem Pfad; ein mitgeschicktes Fremdfeld ist 400. -------------

export const CreateDeliveryZoneBodySchema = z.object(CreateZoneShape).strict();
export type CreateDeliveryZoneBody = z.input<typeof CreateDeliveryZoneBodySchema>;

export const UpdateDeliveryZoneBodySchema = z
  .object(DeliveryZoneChangeShape)
  .strict()
  .refine(changesZone, { message: ZONE_CHANGE_REQUIRED });
export type UpdateDeliveryZoneBody = z.input<typeof UpdateDeliveryZoneBodySchema>;

export const AddDeliveryZoneAreaBodySchema = DeliveryZoneAreaInputSchema;
export type AddDeliveryZoneAreaBody = z.input<typeof AddDeliveryZoneAreaBodySchema>;

// Entfernen traegt nichts ausser der ID im Pfad.
export const EmptyCommandBodySchema = z.object({}).strict();

export const SetPickupTimeBodySchema = z.object({ pickup_time_minutes: MinutesSchema }).strict();
export type SetPickupTimeBody = z.input<typeof SetPickupTimeBodySchema>;

// --- Antworten -------------------------------------------------------------------------------------------------

export const CreateDeliveryZoneResponseSchema = z
  .object({ ok: z.literal(true), zoneId: z.uuid() })
  .strict();
export type CreateDeliveryZoneResponse = z.infer<typeof CreateDeliveryZoneResponseSchema>;

export const AddDeliveryZoneAreaResponseSchema = z
  .object({ ok: z.literal(true), areaId: z.uuid() })
  .strict();
export type AddDeliveryZoneAreaResponse = z.infer<typeof AddDeliveryZoneAreaResponseSchema>;

// `changed: false`: Der Zielzustand bestand schon, etwa nach einer verlorenen Antwort.
export const DeliveryZoneCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type DeliveryZoneCommandResponse = z.infer<typeof DeliveryZoneCommandResponseSchema>;

// Ein Ort gehoert hoechstens einer Zone. Die Ablehnung nennt nur die Zone, die ihn hat, und beim Anlegen die
// Stelle in der Liste — nie den Ort selbst.
export const DeliveryZoneAreaTakenResponseSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('area_taken'),
    zone_id: z.uuid(),
    area_index: z.number().int().nonnegative().optional(),
  })
  .strict();
export type DeliveryZoneAreaTakenResponse = z.infer<typeof DeliveryZoneAreaTakenResponseSchema>;

// --- Leseweg der Pflege-Seite (ADR 0041) -----------------------------------------------------------------------

// Lese-Form wie gespeichert: Die Werte duerfen fehlen (Altbestand vor dem Pflegebefehl), die Seite zeigt das als
// Pflege-Hinweis. Eine Zone, die selbst diese Form verletzt, faellt einzeln heraus (`invalid_zone`).
export const OwnerDeliveryZoneSchema = z
  .object({
    id: StoredIdSchema,
    name: z.string().max(MAX_ZONE_NAME_LENGTH),
    delivery_time_minutes: z.number().int().nonnegative().nullable(),
    delivery_fee_cents: NonNegativeCentsSchema.nullable(),
    min_order_cents: NonNegativeCentsSchema.nullable(),
    areas: z
      .array(
        z
          .object({
            id: StoredIdSchema,
            postal_code: z.string().min(1).max(MAX_POSTAL_CODE_LENGTH),
            district: z.string().max(MAX_DISTRICT_LENGTH).nullable(),
          })
          .strict(),
      )
      .readonly(),
  })
  .strict();
export type OwnerDeliveryZone = z.infer<typeof OwnerDeliveryZoneSchema>;

// Pflege-Hinweise: die Hinweise der Orte, wie die Annahme sie beim Lesen aussortiert, und Zonen, die ihre Form
// verletzen. Nur IDs und Problemart, nie Werte.
export const OwnerDeliveryZoneIssueSchema = z.union([
  DeliveryPlaceIssueSchema,
  z.object({ zone_id: StoredIdSchema, problem: z.literal('invalid_zone') }).strict(),
]);
export type OwnerDeliveryZoneIssue = z.infer<typeof OwnerDeliveryZoneIssueSchema>;

export const DeliveryZonesResponseSchema = z
  .object({
    zones: z.array(OwnerDeliveryZoneSchema).readonly(),
    incomplete: z.array(OwnerDeliveryZoneIssueSchema).readonly(),
    pickup_time_minutes: z.number().int().positive(),
    // Die waehlbaren Werte aus dem Raster des Restaurants, aufsteigend.
    delivery_raster_minutes: z.array(z.number().int().positive()).readonly(),
    pickup_raster_minutes: z.array(z.number().int().positive()).readonly(),
  })
  .strict();
export type DeliveryZonesResponse = z.infer<typeof DeliveryZonesResponseSchema>;
