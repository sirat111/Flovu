import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { UserRoleSchema } from '../user-role.js';

// Lese-Schemas der Anmelde-Oberflaeche (ADR 0025/0036). Request UND Response, weil web-staff die Antwort
// parst. Der Anzeigename ist hier erlaubt (das ist der Lese-Zweck der Oberflaeche); Token stehen nie in
// einer Antwort — das Geraete-Token lebt nur im Request.

// VOR der Anmeldung: Personen eines Geraets. Body strikt, nur das Geraete-Token (keine IP, kein Tenant).
export const AuthPeopleBodySchema = z
  .object({
    // Nur Laengengrenze, kein Formatzwang: ein Formatfehler darf sich nicht anders anfuehlen als ein
    // unbekanntes Token (kein Orakel), wie bei der Anmeldung.
    device_token: z.string().min(1).max(128),
  })
  .strict();
export type AuthPeopleBody = z.infer<typeof AuthPeopleBodySchema>;

// Eine anzeigbare Person: nur was die Kachel braucht, keine Rufnummer/E-Mail/PIN/Token.
export const PersonForDeviceSchema = z
  .object({
    user_id: z.uuid(),
    display_name: z.string(),
    role: UserRoleSchema,
  })
  .strict();
export type PersonForDevice = z.infer<typeof PersonForDeviceSchema>;

export const AuthPeopleResponseSchema = z
  .object({ people: z.array(PersonForDeviceSchema) })
  .strict();
export type AuthPeopleResponse = z.infer<typeof AuthPeopleResponseSchema>;

// 200-Antwort von POST /auth/login. Die Rolle kommt vom Server: die Oberflaeche entscheidet damit, ob der
// Inhaberbereich aufgeht (ADR 0050 Punkt 5); der Bereich selbst vergibt keine Rolle.
export const SignInResponseSchema = z.object({ user_id: z.uuid(), role: UserRoleSchema }).strict();
export type SignInResponse = z.infer<typeof SignInResponseSchema>;

// „Wer ist angemeldet" fuer die laufende Sitzung: Person, Anmeldezeit, Restaurantkopf und Serverzeit.
export const SessionInfoSchema = z
  .object({
    // Tenant der Sitzung; die App bindet daran den Stand für den Internetausfall.
    tenant_id: z.uuid(),
    user: PersonForDeviceSchema,
    // created_at der Sitzung (ISO-UTC).
    signed_in_at: z.iso.datetime(),
    restaurant: z.object({ name: z.string() }).strict(),
    timezone: z.string(),
    business_day: BusinessDateSchema,
    server_time: z.iso.datetime(),
  })
  .strict();
export type SessionInfo = z.infer<typeof SessionInfoSchema>;
