import { z } from 'zod';

// Kontoname des Betreiber-Bereichs (ADR 0070 Punkt 5): ein kurzes Kürzel, keine E-Mail-Adresse. Dasselbe Muster steht
// als CHECK auf `operator_accounts.login_name` (Migration 0056), deshalb nur Zeichen, die JavaScript und PostgreSQL
// gleich lesen, und keine Flags.
export const OPERATOR_LOGIN_NAME_PATTERN = /^[a-z0-9._-]{3,32}$/;
export const OperatorLoginNameSchema = z.string().regex(OPERATOR_LOGIN_NAME_PATTERN);
export type OperatorLoginName = z.infer<typeof OperatorLoginNameSchema>;

// Anmelde-Body (ADR 0070 Punkt 2 bis 4). Er begrenzt nur Form und Länge: Ein Name außerhalb des Musters oder ein zu
// kurzes Passwort ist ein falscher Versuch wie jeder andere und bekommt dieselbe Antwort, sonst verriete eine eigene
// Antwort etwas über die Regeln des Kontos. Die Obergrenzen schützen nur vor übergroßen Eingaben.
export const OperatorSignInBodySchema = z
  .object({
    login: z.string().max(64),
    // Höchstens 256 Zeichen wie beim Setzen des Passworts, gezählt in Zeichen, nicht in UTF-16-Einheiten; die
    // grobe Grenze davor hält das Zählen billig.
    password: z
      .string()
      .max(1024)
      .refine((password) => [...password].length <= 256),
    code: z.string().max(16),
  })
  .strict();
export type OperatorSignInBody = z.infer<typeof OperatorSignInBodySchema>;

// Antwort auf `GET /api/operator/session`: nur, dass die Sitzung gilt. Kein Token, kein Kontoname, keine Konto-ID —
// die Sitzung steckt allein im Cookie (ADR 0070 Punkt 2).
export const OperatorSessionStateSchema = z.object({ signed_in: z.literal(true) }).strict();
export type OperatorSessionState = z.infer<typeof OperatorSessionStateSchema>;
