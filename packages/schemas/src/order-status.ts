import { z } from 'zod';

// Bestellstatus (K3, [FEST 4], ADR 0015 — reduzierte Kette des Piloten). String-Literal-Union aus dem
// Schema, kein DB-ENUM: die Spalte ist `text` mit CHECK, per Migration erweiterbar. Die vollen
// Zustaende (`in_kitchen`, `ready`, `out_for_delivery`, `settled`) werden spaeter ZWISCHEN `received`
// und die Enden eingeschoben — deshalb haengen „offen"/„terminal" nicht an Einzelwerten, sondern
// werden hier an EINER Stelle abgeleitet (fluvo-core-domain).
export const OrderStatusSchema = z.enum([
  'received',
  'delivered',
  'handed_over',
  'ended_unpaid',
  'cancelled',
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

// Die vier Enden sind terminal; alles andere ist offen. OPEN_STATES wird aus der Union abgeleitet,
// damit ein neuer Zwischenzustand automatisch als „offen" zaehlt (Tagesabschluss-Sperre, Listen).
export const TERMINAL_STATES: readonly OrderStatus[] = [
  'delivered',
  'handed_over',
  'ended_unpaid',
  'cancelled',
];
export const OPEN_STATES: readonly OrderStatus[] = OrderStatusSchema.options.filter(
  (status) => !TERMINAL_STATES.includes(status),
);
