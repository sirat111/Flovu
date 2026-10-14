import { z } from 'zod';

// Nur Geraete, an denen man sich anmeldet: das geteilte Annahme-Tablet und das Inhaber-Handy. Ein
// Drucker ist kein Anmelde-Geraet, er fragt per CloudPRNT selbst ab (ADR 0025).
export const DeviceKindSchema = z.enum(['annahme_tablet', 'owner_phone']);
export type DeviceKind = z.infer<typeof DeviceKindSchema>;
