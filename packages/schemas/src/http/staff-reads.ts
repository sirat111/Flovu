import { z } from 'zod';
import { DeviceKindSchema } from '../device.js';
import { UserRoleSchema } from '../user-role.js';
import { StoredIdSchema } from './read-shared.js';

// Lesewege der Inhaber-Verwaltung (ADR 0025, ADR 0026): `GET /users` und `GET /devices`, nur für den Inhaber.
// Strikt, damit nie PIN, PIN-Hash, E-Mail, Token oder Token-Hash mitgehen: Ein fremdes Feld lässt die Antwort
// scheitern, statt still durchzurutschen. Der Name ist ein Beschäftigtendatum und wird nur angezeigt, nie geloggt.

export const StaffPersonSchema = z
  .object({
    id: StoredIdSchema,
    display_name: z.string().min(1),
    role: UserRoleSchema,
    active: z.boolean(),
    // Nur ob, nie welcher.
    has_pin: z.boolean(),
  })
  .strict();
export type StaffPerson = z.infer<typeof StaffPersonSchema>;

// Reihenfolge: der Inhaber zuerst, dann aktive vor deaktivierten, je nach Name.
export const StaffPeopleResponseSchema = z.object({ people: z.array(StaffPersonSchema) }).strict();
export type StaffPeopleResponse = z.infer<typeof StaffPeopleResponseSchema>;

// Nur Geräte, an denen man sich anmeldet; ein Drucker gehört nicht in diese Liste.
export const StaffDeviceSchema = z
  .object({
    id: StoredIdSchema,
    kind: DeviceKindSchema,
    // Ohne Namen zeigt die Oberfläche die Art.
    label: z.string().min(1).nullable(),
    registered_at: z.iso.datetime(),
    revoked_at: z.iso.datetime().nullable(),
    // Das Gerät der fragenden Sitzung: Wer es sperrt, sperrt sich selbst aus.
    current: z.boolean(),
  })
  .strict();
export type StaffDevice = z.infer<typeof StaffDeviceSchema>;

// Reihenfolge: aktive vor gesperrten, je das älteste zuerst.
export const StaffDevicesResponseSchema = z
  .object({ devices: z.array(StaffDeviceSchema) })
  .strict();
export type StaffDevicesResponse = z.infer<typeof StaffDevicesResponseSchema>;
