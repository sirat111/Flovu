import type { UserRole } from '@fluvo/schemas';

// Reiner Rechte-Guard der Kartenpflege (AP-018, architect-Entscheidung 2, FA-12). Getrennt vom
// Audit-Akteur: Eingabe ist die Rolle (nicht die ID). Verbotene Aktionen liefern ein typisiertes
// `forbidden` — kein Werfen (erwartbarer Fall, typescript.md). Keine DB.

export type MenuEditAction =
  | 'create'
  | 'change_price'
  | 'change_tax_rate'
  | 'change_allergens'
  | 'set_availability'
  | 'archive'
  | 'restore';

export type MenuEditPermission =
  { readonly ok: true } | { readonly ok: false; readonly error: 'forbidden' };

// Annahme darf nur „momentan aus" (set_availability) und Archivieren (archive). Alles Weitere
// — Anlegen, Preis/Steuer/Allergene aendern, Wiederherstellen — darf nur der Inhaber (FA-12).
const ANNAHME_ALLOWED: ReadonlySet<MenuEditAction> = new Set<MenuEditAction>([
  'set_availability',
  'archive',
]);

export function assertMenuEditRole(role: UserRole, action: MenuEditAction): MenuEditPermission {
  if (role === 'owner') return { ok: true };
  if (ANNAHME_ALLOWED.has(action)) return { ok: true };
  return { ok: false, error: 'forbidden' };
}
