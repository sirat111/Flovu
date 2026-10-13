import { z } from 'zod';

// Geraet eines Restaurants (AP-026, Plan B1; K5 `devices`, ADR 0025 Punkt 2/7). Nur die beiden Arten,
// die sich ANMELDEN: das geteilte Annahme-Tablet und das Inhaber-Handy. (`printer` ist CloudPRNT und
// kein Anmelde-Geraet — ADR 0025 Punkt 2.) String-Literal-Union aus dem Schema, kein enum.
export const DeviceKindSchema = z.enum(['annahme_tablet', 'owner_phone']);
export type DeviceKind = z.infer<typeof DeviceKindSchema>;
