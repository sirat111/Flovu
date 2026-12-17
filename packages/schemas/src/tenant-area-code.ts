import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { AreaCodeSchema } from './phone-key.js';
import { UserRoleSchema } from './user-role.js';

// Ortsvorwahl des Restaurants (E16, ADR 0066 Nachtrag 2026-12-11): Sie ergaenzt im Suchschluessel jede Rufnummer, die
// weder mit 0 noch mit + beginnt. Gesetzt wird sie vorerst nur per Betreiber-Befehl im Auftrag des Inhabers
// (`pnpm tenant:area-code`); ein Formular im Inhaber-Bereich kann folgen. `null` nimmt sie zurueck. Rolle und Akteur
// setzt die aufrufende Schicht, nie eine Eingabe.

export const SetTenantAreaCodeInputSchema = z
  .object({
    role_of_caller: UserRoleSchema,
    actor: ActorSchema,
    area_code: AreaCodeSchema.nullable(),
  })
  .strict();
export type SetTenantAreaCodeInput = z.infer<typeof SetTenantAreaCodeInputSchema>;

const CountSchema = z.number().int().nonnegative();

// Was das Setzen am Bestand dieses Restaurants getan hat, nur Anzahlen: umgestellte Kundeneintraege und Kundendaten von
// Bestellungen, und zusammengefuehrte Kundeneintraege (der aeltere zweier Eintraege derselben Nummer ist geloescht).
export const AreaCodeRekeyCountsSchema = z
  .object({
    customers_rekeyed: CountSchema,
    orders_rekeyed: CountSchema,
    customers_merged: CountSchema,
  })
  .strict();
export type AreaCodeRekeyCounts = z.infer<typeof AreaCodeRekeyCountsSchema>;

export const SetTenantAreaCodeResultSchema = z.union([
  z
    .object({ ok: z.literal(true), changed: z.boolean() })
    .extend(AreaCodeRekeyCountsSchema.shape)
    .strict(),
  z
    .object({
      ok: z.literal(false),
      // `same_as_main_phone`: Unter der neuen Vorwahl waere die Hauptnummer die zweite Nummer zum Durchstellen.
      error: z.enum(['forbidden', 'invalid_input', 'same_as_main_phone']),
    })
    .strict(),
]);
export type SetTenantAreaCodeResult = z.infer<typeof SetTenantAreaCodeResultSchema>;

// Payload von `tenant.area_code_changed`: ob jetzt eine Vorwahl gilt, und die Anzahlen. Nie die Vorwahl selbst und nie
// eine Rufnummer — das Protokoll bleibt so knapp wie bei `tenant.contact_changed`.
export const TenantAreaCodeChangedPayloadSchema = z
  .object({ area_code_set: z.boolean() })
  .extend(AreaCodeRekeyCountsSchema.shape)
  .strict();
export type TenantAreaCodeChangedPayload = z.infer<typeof TenantAreaCodeChangedPayloadSchema>;
