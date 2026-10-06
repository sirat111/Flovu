import { z } from 'zod';

// Akteur eines Ereignisses — reine ID, nie ein Name/Freitext (K5, fluvo-core-domain):
// `user:<uuid>` | `device:<uuid>` | `voice` | `system`. Keine Personendaten.
//
// Das UUID-Muster ist bewusst eine allgemeine Hex-Form (8-4-4-4-12) und NICHT so streng wie
// `z.uuid()` (das Version/Variant-Nibbles prueft). Grund: Die Akteur-IDs sind unsere eigenen IDs im
// `user:`/`device:`-Praefix; eine zu strenge Version/Variant-Pruefung brächte hier keinen Gewinn,
// waehrend das Praefix-Format der eigentliche Grenzschutz ist.
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ACTOR_PATTERN = new RegExp(`^(?:voice|system|(?:user|device):${UUID})$`);

export const ActorSchema = z.string().regex(ACTOR_PATTERN);

export type Actor = z.infer<typeof ActorSchema>;
