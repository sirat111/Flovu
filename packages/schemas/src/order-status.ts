import { z } from 'zod';

// Reduzierte Statuskette des Piloten (ADR 0015). Kein DB-ENUM: die Spalte ist `text` mit CHECK, per
// Migration erweiterbar. Weitere Zustaende (`in_kitchen`, `ready`, …) werden spaeter zwischen
// `received` und die Enden eingeschoben; deshalb werden „offen" und „terminal" hier an einer Stelle
// abgeleitet statt an Einzelwerten zu haengen.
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
