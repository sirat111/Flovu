import { z } from 'zod';

// Stammdaten eines Restaurants (Mandant). Umfang dieser Scheibe (AP-017): nur id, name, timezone,
// created_at — weitere Einstellungen kommen je Scheibe (ADR 0019). Eine Definition je Datenform:
// Typ per z.infer, keine handgeschriebenen Doppel-Typen.
// Prüft eine IANA-Zeitzone gegen die Zeitzonen-Datenbank der Laufzeit (z. B. Europe/Berlin gültig,
// "Mars/Phobos" nicht). Intl.DateTimeFormat wirft bei unbekannter Zone einen RangeError.
function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const TenantSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(1),
    // IANA-Zeitzone (z. B. Europe/Berlin), gegen die Zeitzonen-Datenbank der Laufzeit geprüft.
    timezone: z.string().min(1).refine(isValidTimeZone, 'timezone must be a valid IANA time zone'),
    // Zeitpunkt in UTC als ISO-String.
    created_at: z.iso.datetime(),
  })
  // .strict(): unbekannte Felder werden an der Grenze abgelehnt (keine stillen Extra-Daten).
  .strict();

export type Tenant = z.infer<typeof TenantSchema>;
