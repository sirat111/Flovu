import { z } from 'zod';

// Abfrage des oeffentlichen Lesewegs der Karte (ADR 0078 Punkt 2): Die Website gibt die vom Gast aufgerufene Adresse
// ausdruecklich mit, als Rechnername mit hoechstens einem Port. Ob das ein Name eines Auftritts ist, prueft erst die
// Route (Port abtrennen) und dann `SiteHostSchema`. Weitere Parameter werden nicht gelesen und aendern nichts; ein
// doppelt angegebener Name ist keine Zeichenkette und faellt damit durch.

// Laengster sinnvoller Wert: ein Rechnername nach `SiteHostSchema` (253 Zeichen), Doppelpunkt, Port mit hoechstens fuenf
// Ziffern. Was laenger ist, erreicht weder das Abtrennen des Ports noch das Nachschlagen.
export const MAX_PUBLIC_MENU_HOST_LENGTH = 253 + 1 + 5;

export const PublicMenuQuerySchema = z.object({
  host: z.string().max(MAX_PUBLIC_MENU_HOST_LENGTH),
});
export type PublicMenuQuery = z.infer<typeof PublicMenuQuerySchema>;
