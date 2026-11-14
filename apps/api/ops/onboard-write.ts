import {
  importMenu,
  readTenantProfile,
  setTenantContact,
  type ImportMenuOptions,
  type ImportMenuResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { MenuImportPlan, TenantContactValues } from '@fluvo/schemas';
import type { OpsDeps } from './create-tenant-step.js';

// Der Schreibweg von `pnpm onboard` nach dem Anlegen: Speisekarte und, wenn genannt, Adresse und Telefon des
// Restaurants in EINER Transaktion der Laufzeitrolle. Unter `withTenant` sieht sie nur dieses eine Restaurant. Lehnt
// der Import ab, werden auch die Stammdaten nicht angefasst; scheitert das Setzen der Stammdaten, rollt der Import mit
// zurück. So bleibt nach jedem Fehler derselbe Stand wie davor, und der zweite Lauf mit `--tenant` gilt wieder ganz.
//
// Gesetzt werden nur die Felder, zu denen die Datei etwas sagt. Ein leeres Feld lässt stehen, was das Restaurant
// schon hat: Der Befehl leert nie eine Angabe, die jemand anderes eingetragen hat.
//
// Akteur `system` und Rolle `owner` stehen fest hier, nie aus einer Eingabe, wie beim Import selbst (ADR 0057).

export async function importWithContact(
  tenantId: string,
  plan: MenuImportPlan,
  deps: OpsDeps,
  options: ImportMenuOptions,
  contact: TenantContactValues | undefined,
): Promise<ImportMenuResult> {
  return withTenant(tenantId, async (tx) => {
    const imported = await importMenu(tx, plan, deps, options);
    if (!imported.ok || !imported.applied || contact === undefined) return imported;
    // Mit Zeilensperre: Was hier gelesen wird, gilt noch, wenn die genannten Felder gleich gesetzt werden.
    // Sperr-Reihenfolge: erst die Karte (im Import), dann das Restaurant; kein Befehl sperrt umgekehrt.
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
    return imported;
  });
}
