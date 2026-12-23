import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { OperatorReturnUrlSchema } from '../operator-customers.js';
import { OperatorPermissionListSchema } from '../operator-permissions.js';
import { StaffAccessTicketSchema } from '../staff-access-ticket.js';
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

// Dieselbe Abfrage fuer den Betreiber im Betrieb eines Restaurants (ADR 0075 Punkt 2): eigene Form statt eines neuen
// Felds an `SessionInfoSchema`, das die strikte Pruefung einer noch geladenen aelteren App scheitern liesse. Ohne
// Person und ohne Konto; die Rolle ist fest `owner`.
export const OperatorSessionInfoSchema = z
  .object({
    access: z.literal('operator'),
    tenant_id: z.uuid(),
    role: z.literal('owner'),
    restaurant: z.object({ name: z.string() }).strict(),
    timezone: z.string(),
    business_day: BusinessDateSchema,
    server_time: z.iso.datetime(),
    // Beginn und spaetestes Ende des Zugriffs (ISO-UTC).
    access_started_at: z.iso.datetime(),
    access_ends_at: z.iso.datetime(),
    // Rueckweg zur Seite dieses Restaurants im Betreiber-Bereich, vom Server gebildet. Der Server sendet ihn immer;
    // optional, damit eine Antwort ohne ihn (aelterer Server, Testdaten) die strikte Pruefung nicht scheitern laesst.
    operator_return_url: OperatorReturnUrlSchema.optional(),
    // Was der Betreiber hier aendern darf (ADR 0075, Nachtrag 2026-12-19). Der Server sendet die Liste immer; fehlt sie
    // oder ist sie leer, bleibt in der App alles gesperrt.
    permissions: OperatorPermissionListSchema.optional(),
  })
  .strict();
export type OperatorSessionInfo = z.infer<typeof OperatorSessionInfoSchema>;

// Antwort von GET /session: beide Formen strikt, unterscheidbar an `access`.
export const SessionResponseSchema = z.union([SessionInfoSchema, OperatorSessionInfoSchema]);
export type SessionResponse = z.infer<typeof SessionResponseSchema>;

// Formular des Einloese-Wegs POST /staff-access/redeem: genau ein Feld, 32 Zufallsbytes als base64url.
export const StaffAccessRedeemFormSchema = z.object({ ticket: StaffAccessTicketSchema }).strict();
export type StaffAccessRedeemForm = z.infer<typeof StaffAccessRedeemFormSchema>;
