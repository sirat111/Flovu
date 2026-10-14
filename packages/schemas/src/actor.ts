import { z } from 'zod';

// Akteur eines Ereignisses, immer eine ID, nie ein Name oder Freitext:
// `user:<uuid>` | `device:<uuid>` | `voice` | `system`.
//
// Das UUID-Muster ist bewusst lockerer als `z.uuid()` (keine Version/Variant-Pruefung): es sind
// unsere eigenen IDs, der eigentliche Grenzschutz ist das Praefix-Format.
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ACTOR_PATTERN = new RegExp(`^(?:voice|system|(?:user|device):${UUID})$`);

export const ActorSchema = z.string().regex(ACTOR_PATTERN);

export type Actor = z.infer<typeof ActorSchema>;
