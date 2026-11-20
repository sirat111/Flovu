import {
  importDeliverySetup,
  importMenu,
  readTenantProfile,
  setTenantContact,
  type DeliverySetupImportPlan,
  type ImportDeliverySetupResult,
  type ImportMenuOptions,
  type ImportMenuResult,
} from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import type {
  DeliverySetupImportCounts,
  MenuImportCounts,
  MenuImportPlan,
  TenantContactValues,
} from '@fluvo/schemas';
import type { OpsDeps } from './create-tenant-step.js';

// Der Schreibweg von `pnpm onboard` nach dem Anlegen: Speisekarte, wenn genannt Adresse und Telefon, dann Lieferzonen
// und Öffnungszeiten des Restaurants in EINER Transaktion der Laufzeitrolle. Unter `withTenant` sieht sie nur dieses
// eine Restaurant. Lehnt der Import der Karte ab, wird nichts weiter angefasst; lehnt der Kern Zonen oder Zeiten ab
// oder scheitert das Setzen der Stammdaten, rollt alles mit zurück, auch die Karte. So bleibt nach jedem Fehler
// derselbe Stand wie davor, und der zweite Lauf mit `--tenant` gilt wieder ganz.
//
// Gesetzt werden nur die Felder, zu denen die Datei etwas sagt. Ein leeres Feld lässt stehen, was das Restaurant
// schon hat: Der Befehl leert nie eine Angabe, die jemand anderes eingetragen hat.
//
// Akteur `system` und Rolle `owner` stehen fest hier, nie aus einer Eingabe, wie beim Import selbst (ADR 0057).
//
// Sperr-Reihenfolge: erst die Karte (im Import), dann die Zeile des Restaurants für den Kontakt, dann dieselbe Zeile
// für Zonen und Zeiten (in derselben Transaktion ohne neue Wirkung); kein Befehl sperrt umgekehrt.

export type OnboardWriteResult =
  | {
      readonly ok: true;
      readonly applied: boolean;
      readonly counts: MenuImportCounts;
      readonly delivery: DeliverySetupImportCounts;
    }
  | Extract<ImportMenuResult, { readonly ok: false }>
  | Extract<ImportDeliverySetupResult, { readonly ok: false }>;

type DeliverySetupRefusal = Extract<ImportDeliverySetupResult, { readonly ok: false }>;

// Trägt die Ablehnung von Zonen oder Zeiten aus `withTenant` heraus: Erst der Wurf bricht die äußere Transaktion ab,
// der SAVEPOINT des Kerns allein rollte Karte und Kontakt nicht mit zurück.
// Ein ausdrückliches Feld statt einer Parameter-Property: Der Node-Loader der Skripte entfernt nur Typen.
class RollBack {
  readonly result: DeliverySetupRefusal;
  constructor(result: DeliverySetupRefusal) {
    this.result = result;
  }
}

async function setContact(tx: Tx, contact: TenantContactValues): Promise<void> {
  // Mit Zeilensperre: Was hier gelesen wird, gilt noch, wenn die genannten Felder gleich gesetzt werden.
  const current = await readTenantProfile(tx, { lock: true });
  const set = await setTenantContact(tx, {
    role: 'owner',
    actor: 'system',
    street_line: contact.street_line ?? current.street_line,
    postal_code: contact.postal_code ?? current.postal_code,
    city: contact.city ?? current.city,
    phone: contact.phone ?? current.phone,
  });
  // Die Werte hat dasselbe Schema schon geprüft; eine Ablehnung hier ist ein Programmfehler und rollt alles zurück.
  if (!set.ok)
    throw new Error('onboard: Stammdaten nach der Prüfung abgelehnt (Invariante verletzt)');
}

export async function importWithContact(
  tenantId: string,
  plan: MenuImportPlan,
  deps: OpsDeps,
  options: ImportMenuOptions,
  contact: TenantContactValues | undefined,
  deliverySetup: DeliverySetupImportPlan,
): Promise<OnboardWriteResult> {
  try {
    return await withTenant(tenantId, async (tx): Promise<OnboardWriteResult> => {
      const imported = await importMenu(tx, plan, deps, options);
      if (!imported.ok) return imported;
      if (imported.applied && contact !== undefined) await setContact(tx, contact);
      // Zonen und Zeiten gehen nur hinter einem gelungenen Import in eine leere Karte ins Restaurant, nie für sich.
      const delivery = await importDeliverySetup(tx, deliverySetup, deps, {
        apply: imported.applied,
      });
      if (!delivery.ok) throw new RollBack(delivery);
      return {
        ok: true,
        applied: imported.applied,
        counts: imported.counts,
        delivery: delivery.counts,
      };
    });
  } catch (error) {
    if (error instanceof RollBack) return error.result;
    throw error;
  }
}
