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
