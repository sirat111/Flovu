// Fachkern von fluvo. Reine Rechenkerne (DB-frei) und orchestrierende Kern-Befehle (mit
// hereingereichtem tx/Uhr/ID-Erzeuger, ADR 0020).
export const packageName = '@fluvo/core';

// AP-018 — reine Rechenkerne
export {
  priceLine,
  includedTax,
  priceGoods,
  type PriceLineInput,
  type GoodsTotal,
} from './price.js';
export {
  assertMenuEditRole,
  type MenuEditAction,
  type MenuEditPermission,
} from './menu-edit-role.js';
export { resolveItemVariants, type VariantDraft, type ResolveVariantsInput } from './variants.js';

// AP-018 — Kern-Befehle der Kartenpflege
export {
  createMenuItem,
  type CreateMenuItemResult,
  archiveMenuItem,
  restoreMenuItem,
  setMenuItemAvailability,
  updateMenuItem,
  listMenuForOrdering,
  type MenuItemCommandResult,
  type OrderableMenuItem,
  type Clock,
  type IdSource,
} from './menu-item-commands.js';

// Eingabe-Typen der Kern-Befehle stammen aus @fluvo/schemas (eine Definition je Datenform) und
// werden hier zur Bequemlichkeit weitergereicht.
export type {
  CreateMenuItemInput,
  MenuItemActionInput,
  SetAvailabilityInput,
  UpdateMenuItemInput,
} from '@fluvo/schemas';
