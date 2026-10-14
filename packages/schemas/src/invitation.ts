import { z } from 'zod';

// Einmalige, ablaufende Einladung, mit der der Inhaber seinen Zugang einrichtet oder zuruecksetzt
// (ADR 0026). Datenklasse a (Bezug ueber `user_id`). Der Token liegt nur als Hash vor, global
// eindeutig fuer den Lookup ohne Tenant-Kontext.

// Erst-Einrichtung oder Zuruecksetzen (z. B. nach Geraeteverlust).
export const InvitationPurposeSchema = z.enum(['owner_setup', 'owner_reset']);
export type InvitationPurpose = z.infer<typeof InvitationPurposeSchema>;
