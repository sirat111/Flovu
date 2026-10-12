import { z } from 'zod';
import { BusinessDateSchema } from './business-date.js';

// Lese-Projektionen fuer AP-024, Plan B6 (FA-16-T33/T28, K3-T24/T15). Keine Befehle, keine Ereignisse —
// nur Ergebnisformen fuer die Leseabfragen des Kerns:
//  - `listUnclosedBusinessDays(now)` → vergangene Geschaeftstage ohne `business_day_closings`-Satz
//    (der Hinweis „<Tag> noch nicht abgeschlossen"; der Betrieb bleibt unbeeintraechtigt).
//  - `countEndReasonsByActor(businessDate)` → Anzahl `ended_unpaid`/`cancelled` je Mitarbeiter-ID
//    (actor), damit der Tagesabschluss die Zaehlung je Person zeigt — ohne Vorab-Freigabe/Warnschwelle.
// Reine, kleine Schemas (kein Stub): Vorsorge, damit die Kern-Lesefunktionen ein typisiertes Ergebnis
// zurueckgeben. Die FUNKTIONEN selbst sind in Phase 2 Stubs (werfen) — darum sind die DB-Tests rot.

export const UnclosedBusinessDaySchema = z.object({ business_date: BusinessDateSchema }).strict();
export type UnclosedBusinessDay = z.infer<typeof UnclosedBusinessDaySchema>;

// `actor` ist eine reine ID (kein Name, K5/`ActorSchema`-Konvention); hier als String gefuehrt, weil
// die Projektion aus `order_events.actor` kommt.
export const EndReasonActorCountSchema = z
  .object({
    actor: z.string(),
    ended_unpaid: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
  })
  .strict();
export type EndReasonActorCount = z.infer<typeof EndReasonActorCountSchema>;
