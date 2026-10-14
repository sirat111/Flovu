import { z } from 'zod';

// Getrennt vom Audit-Akteur: die Rolle steuert die Rechte, der Akteur steht im Protokoll. Feinere
// Rollen als `owner | annahme` sind noch offen.
export const UserRoleSchema = z.enum(['owner', 'annahme']);
export type UserRole = z.infer<typeof UserRoleSchema>;
