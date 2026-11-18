import type { UserRole } from '@fluvo/schemas';

// Rechte-Guard der Kartenpflege. Eingabe ist die Rolle, nicht die Akteurs-ID: Recht und Audit-Akteur
// sind getrennte Dinge.

export type MenuEditAction =
  | 'create'
  | 'change_price'
  | 'change_tax_rate'
  | 'change_allergens'
  // Name, Nummer und Kategorie.
  | 'change_details'
  | 'set_availability'
  | 'archive'
  | 'restore'
  | 'edit_ingredients'
  // Extras mit Aufpreis je Groesse anlegen, aendern, entfernen und wiederherstellen.
  | 'edit_options'
  // Kategorien anlegen, umbenennen, verschieben und leer entfernen.
  | 'edit_categories'
  // Groessen einer Kategorie anlegen, umbenennen, verschieben und entfernen (ADR 0054).
  | 'edit_sizes'
  // Wahlgruppen und ihre Optionen anlegen, aendern, entfernen und uebernehmen (ADR 0055).
  | 'edit_choices'
  // Tagespreis-Angebote anlegen und pflegen (ADR 0065).
  | 'edit_offers';

export type MenuEditPermission =
  { readonly ok: true } | { readonly ok: false; readonly error: 'forbidden' };

// Annahme darf nur „momentan aus" (set_availability) und Archivieren (archive). Alles Weitere
// — Anlegen, Preis/Steuer/Allergene, Name/Nummer/Kategorie aendern, Wiederherstellen, Zutaten, Extras, Kategorien und Angebote pflegen — darf nur der
// Inhaber (FA-12).
const ANNAHME_ALLOWED: ReadonlySet<MenuEditAction> = new Set<MenuEditAction>([
  'set_availability',
  'archive',
]);

export function assertMenuEditRole(role: UserRole, action: MenuEditAction): MenuEditPermission {
  if (role === 'owner') return { ok: true };
  if (ANNAHME_ALLOWED.has(action)) return { ok: true };
  return { ok: false, error: 'forbidden' };
}
