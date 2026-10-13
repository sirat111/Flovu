import { z } from 'zod';
import { UserRoleSchema } from './user-role.js';

// Beschaeftigte(r) eines Restaurants (AP-026, Plan B1; K5 `users`, ADR 0025 Punkt 7). Datenklasse a
// (Beschaeftigtendaten, § 26 BDSG): wird DEAKTIVIERT (`active=false`), nicht kundengeloescht. Der PIN
// liegt NUR als Hash (`pin_hash`, nullable — der Inhaber hat ggf. keinen PIN, er meldet sich spaeter
// per E-Mail-Link an). `email` nur fuer den spaeteren Inhaber-Link, sonst null. Rolle `owner | annahme`
// (steuert die Rechte, getrennt vom Audit-Akteur). KEIN PIN-Klartext in dieser Datenform.
export const UserSchema = z
  .object({
    id: z.uuid(),
    tenant_id: z.uuid(),
    role: UserRoleSchema,
    display_name: z.string().min(1),
    pin_hash: z.string().min(1).nullable(),
    email: z.email().nullable(),
    active: z.boolean(),
    created_at: z.iso.datetime(),
  })
  .strict();
export type User = z.infer<typeof UserSchema>;
