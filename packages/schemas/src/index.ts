// Zentrale Datenformen (Zod). Eine Definition je Datenform; Typen per z.infer.
export const packageName = '@fluvo/schemas';

export { TenantSchema, type Tenant } from './tenant.js';
export { ActorSchema, type Actor } from './actor.js';
export {
  OrderEventTypeSchema,
  type OrderEventType,
  OrderEventInputSchema,
  type OrderEventInput,
} from './order-event.js';
export {
  EventDispatchStatusSchema,
  type EventDispatchStatus,
  EventDispatchSchema,
  type EventDispatch,
} from './event-dispatch.js';

// AP-018 — Speisekarte und Preisrechnung
export { NonNegativeCentsSchema, type Cents } from './money.js';
export { UserRoleSchema, type UserRole } from './user-role.js';
export { TaxRateSchema, type TaxRate } from './tax-rate.js';
export { AllergenSchema, type Allergen, AllergensSchema, type Allergens } from './allergen.js';
export {
  MenuSchema,
  type Menu,
  MenuCategorySchema,
  type MenuCategory,
  MenuItemSchema,
  type MenuItem,
  MenuItemVariantSchema,
  type MenuItemVariant,
} from './menu.js';
export {
  CreateMenuItemInputSchema,
  type CreateMenuItemInput,
  MenuItemActionInputSchema,
  type MenuItemActionInput,
  SetAvailabilityInputSchema,
  type SetAvailabilityInput,
  UpdateMenuItemInputSchema,
  type UpdateMenuItemInput,
} from './menu-commands.js';
