import { z } from 'zod';

// Zustand eines Druckers, wie ihn seine letzte Abfrage meldet (ADR 0058). Der Adapter liest ihn aus dem Status des
// Geraets; die Datenbank prueft dieselben Werte per CHECK. `fault` ist jeder andere Fehlerzustand des Geraets.
export const PrinterConditionSchema = z.enum(['ok', 'paper_out', 'cover_open', 'fault']);
export type PrinterCondition = z.infer<typeof PrinterConditionSchema>;
