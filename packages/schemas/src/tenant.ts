import { z } from 'zod';

// Stammdaten eines Restaurants (Mandant). Weitere Einstellungen je Restaurant kommen dazu, sobald sie
// gebraucht werden (ADR 0019).
//
// Intl.DateTimeFormat wirft bei unbekannter Zone einen RangeError; so wird gegen die
// Zeitzonen-Datenbank der Laufzeit geprueft statt gegen eine eigene Liste.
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
    timezone: z.string().min(1).refine(isValidTimeZone, 'timezone must be a valid IANA time zone'),
    created_at: z.iso.datetime(),
  })
  .strict();

export type Tenant = z.infer<typeof TenantSchema>;
