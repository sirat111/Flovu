import { z } from 'zod';
import { DeliveryPlaceSchema } from './http/delivery-reads.js';

// Was eine Pruef-Funktion (`order-checks.ts`) zu einem Ort antwortet, fuer Adresse und Angebot gleich.

export const MAX_PLACE_CANDIDATES = 5;

// Ein Ort zur Auswahl: PLZ und Name der Zone, mit denen die Zuordnung genau diese Zone wieder findet.
// Dieselben Regeln wie ein Ort der Annahme (keine Steuer- oder Formatzeichen).
const DELIVERY_PLACE = DeliveryPlaceSchema.shape;
export const PlaceSchema = z
  .object({ postal_code: DELIVERY_PLACE.postal_code, city_district: DELIVERY_PLACE.name })
  .strict();
export type Place = z.infer<typeof PlaceSchema>;

// Warum sich ein Ort nicht zuordnen laesst: Der genannte Ortsteil gehoert zu keiner Zone der PLZ, ein Name bestimmt
// keine Zone eindeutig (zwei gleichnamige), oder der Zone fehlen Gebuehr oder Mindestwert.
export const ZoneProblemSchema = z.enum(['district_unknown', 'name_not_unique', 'zone_incomplete']);
export type ZoneProblem = z.infer<typeof ZoneProblemSchema>;

// Paketintern exportiert: Adresse und Angebot antworten zu einem Ort in derselben Form.
export const AmbiguousPlaceShape = {
  outcome: z.literal('ambiguous'),
  next_step: z.literal('ask_district'),
  candidates: z.array(PlaceSchema).min(2).max(MAX_PLACE_CANDIDATES).readonly(),
  // Der Gast nannte schon einen Ortsteil, aber keinen, den die PLZ kennt.
  reason: ZoneProblemSchema.extract(['district_unknown']).optional(),
} as const;
export const OutsideAreaShape = {
  outcome: z.literal('outside_area'),
  next_step: z.literal('offer_alternative'),
} as const;
export const ZoneUnavailableShape = {
  outcome: z.literal('zone_unavailable'),
  next_step: z.literal('hand_to_human'),
  reason: ZoneProblemSchema,
} as const;
