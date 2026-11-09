import { z } from 'zod';

// Kennung einer Bestellung. Eigenes Schema, damit eine Route die Pfad-ID pruefen kann, ohne in die Form eines
// Befehls zu greifen (bei einer Union von Varianten waere das eine beliebige Variante).
export const OrderIdSchema = z.uuid();
