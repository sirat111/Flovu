import {
  importDeliverySetup,
  importMenu,
  readTenantProfile,
  readTenantTransferPhone,
  setTenantContact,
  setTenantTransferPhone,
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
  TransferPhone,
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
// Ausnahme ist die zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Fehlt sie, setzt der Lauf sie auch, wenn die
// Karte schon da ist und deshalb nicht importiert wird (`menu_not_empty`); sonst bekäme ein schon eingerichtetes
// Restaurant nie eine.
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
      // Das Restaurant hat schon eine andere zweite Nummer; die aus restaurant.csv ist nicht übernommen.
      readonly transferPhoneNotTaken?: true;
    }
  | Extract<ImportMenuResult, { readonly ok: false }>
  // Die Karte ist nicht leer und bleibt, wie sie ist; `transferPhone` sagt, was mit der zweiten Nummer geschah (nur
  // bei `--apply`).
  | {
      readonly ok: false;
      readonly error: 'menu_not_empty';
      readonly transferPhone: TransferPhoneOutcome;
    }
  | Extract<ImportDeliverySetupResult, { readonly ok: false }>
  // Telefon und zweite Nummer zum Durchstellen wären gleich (Nachtrag ADR 0013); `column` nennt die Spalte aus
  // restaurant.csv, deren Wert dazu geführt hat.
  | ContactRefusal;

// `set`: gesetzt, weil noch keine stand. `same`: dieselbe stand schon. `not_taken`: Es steht eine andere; sie bleibt.
export type TransferPhoneOutcome = 'set' | 'same' | 'not_taken';

type ContactRefusal = {
  readonly ok: false;
  readonly error: 'same_as_main_phone';
  readonly column: 'Telefon' | 'Durchstellnummer';
};
type RolledBack = Extract<ImportDeliverySetupResult, { readonly ok: false }> | ContactRefusal;

// Trägt die Ablehnung von Zonen, Zeiten oder Stammdaten aus `withTenant` heraus: Erst der Wurf bricht die äußere
// Transaktion ab, der SAVEPOINT des Kerns allein rollte Karte und Kontakt nicht mit zurück.
// Ein ausdrückliches Feld statt einer Parameter-Property: Der Node-Loader der Skripte entfernt nur Typen.
class RollBack {
  readonly result: RolledBack;
  constructor(result: RolledBack) {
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
  // Das Telefon kann die zweite Nummer eines schon eingerichteten Restaurants sein: erwartbar, rollt alles zurück.
  if (!set.ok && set.error === 'same_as_main_phone')
    throw new RollBack({ ok: false, error: set.error, column: 'Telefon' });
  // Die übrigen Werte hat dasselbe Schema schon geprüft; eine Ablehnung hier ist ein Programmfehler.
  if (!set.ok)
    throw new Error('onboard: Stammdaten nach der Prüfung abgelehnt (Invariante verletzt)');
}

// Die zweite Nummer aus restaurant.csv setzt der Lauf nur, wo noch keine steht (ein Restaurant aus der Zeit vor der
// Pflicht); eine gespeicherte überschreibt er nie, sie ändert der Inhaber. Derselbe Kern-Befehl mit allen Prüfungen.
async function setTransferPhoneIfUnset(
  tx: Tx,
  transferPhone: TransferPhone,
): Promise<TransferPhoneOutcome> {
  const current = await readTenantTransferPhone(tx, { lock: true });
  if (current !== null) return current === transferPhone ? 'same' : 'not_taken';
  const set = await setTenantTransferPhone(tx, {
    role: 'owner',
    actor: 'system',
    transfer_phone: transferPhone,
  });
  if (!set.ok && set.error === 'same_as_main_phone')
    throw new RollBack({ ok: false, error: set.error, column: 'Durchstellnummer' });
  // Form und Ziel hat dasselbe Schema beim Planen schon geprüft; eine Ablehnung hier ist ein Programmfehler.
  if (!set.ok)
    throw new Error('onboard: Durchstellnummer nach der Prüfung abgelehnt (Invariante verletzt)');
  return 'set';
}

export async function importWithContact(
  tenantId: string,
  plan: MenuImportPlan,
  deps: OpsDeps,
  options: ImportMenuOptions,
  contact: TenantContactValues | undefined,
  deliverySetup: DeliverySetupImportPlan,
  transferPhone: TransferPhone,
): Promise<OnboardWriteResult> {
  try {
    return await withTenant(tenantId, async (tx): Promise<OnboardWriteResult> => {
      const imported = await importMenu(tx, plan, deps, options);
      if (!imported.ok && imported.error === 'menu_not_empty' && options.apply) {
        return { ...imported, transferPhone: await setTransferPhoneIfUnset(tx, transferPhone) };
      }
      if (!imported.ok) return imported;
      if (imported.applied && contact !== undefined) await setContact(tx, contact);
      const notTaken =
        imported.applied && (await setTransferPhoneIfUnset(tx, transferPhone)) === 'not_taken';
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
        ...(notTaken ? { transferPhoneNotTaken: true as const } : {}),
      };
    });
  } catch (error) {
    if (error instanceof RollBack) return error.result;
    throw error;
  }
}
