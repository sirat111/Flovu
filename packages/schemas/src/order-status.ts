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

// Die vier Enden sind terminal; alles andere ist offen. Literal-Tupel als Single Source: daraus leiten
// `OPEN_STATES` (per Filter) und die Done-Status-Union der Leseschemata (`z.enum(TERMINAL_STATES)`) ab.
export const TERMINAL_STATES = [
  'delivered',
  'handed_over',
  'ended_unpaid',
  'cancelled',
] as const satisfies readonly OrderStatus[];
// Auf `readonly OrderStatus[]` geweitet, weil das Tupel eng typisiert ist und `.includes(OrderStatus)`
// den Status-Typ sonst nicht annimmt.
const TERMINAL_STATES_WIDE: readonly OrderStatus[] = TERMINAL_STATES;
export const OPEN_STATES: readonly OrderStatus[] = OrderStatusSchema.options.filter(
  (status) => !TERMINAL_STATES_WIDE.includes(status),
);

// Ist die Bestellung in einem Endzustand? Für Code; SQL nimmt die Liste `TERMINAL_STATES`.
export function isTerminalStatus(status: OrderStatus): boolean {
  return TERMINAL_STATES_WIDE.includes(status);
}

// Die Enden mit Übergabe: geliefert oder übergeben/abgeholt (ADR 0033). Ohne Übergabe enden „nicht abgeholt“ und
// das Storno. Ausdrücklich aufgezählt, damit ein neues Ende nicht stillschweigend als Übergabe zählt.
export const COMPLETED_STATES: readonly OrderStatus[] = [
  'delivered',
  'handed_over',
] as const satisfies readonly (typeof TERMINAL_STATES)[number][];
