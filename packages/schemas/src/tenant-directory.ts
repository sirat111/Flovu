import { z } from 'zod';

// Ein Eintrag im Verzeichnis der Restaurants, aus dem der Betreiber-Bereich seine Kunden kennt (ADR 0069, Nachtrag
// 2026-12-10): Kennung, Anzeigename, Anlagedatum — mehr nicht, vor allem keine Adresse und kein Telefon. Der Name dient
// nur dem Wiedererkennen und gilt bis zur Klärung von Q98 als Personendatum: nie in Logs, Fehlermeldungen oder URLs.
// `null` heißt geleert: ein gültiger Eintrag, dessen Name nicht mehr gebraucht wird; ein leerer Text bleibt ungültig.
export const TenantDirectoryEntrySchema = z
  .object({
    tenantId: z.uuid(),
    name: z.string().min(1).nullable(),
    // ISO-Zeitpunkt in UTC.
    createdAt: z.iso.datetime(),
  })
  .strict();
export type TenantDirectoryEntry = z.infer<typeof TenantDirectoryEntrySchema>;
