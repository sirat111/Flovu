import { z } from 'zod';

// Rolle eines Bearbeiters der Speisekarte (AP-018, FA-12, K5 `users.role`). Getrennt vom
// Audit-Akteur (`ActorSchema` bleibt eine reine ID): die Rolle steuert die Rechte, der Akteur steht
// im Protokoll. Im Piloten `owner | annahme`; feinere Rechte klaert K9. String-Literal-Union aus dem
// Schema, kein enum, kein freier String.
export const UserRoleSchema = z.enum(['owner', 'annahme']);
export type UserRole = z.infer<typeof UserRoleSchema>;
