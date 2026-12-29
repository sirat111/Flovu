import { z } from 'zod';

// Bestellart (ADR 0010). „Hier essen" gibt es im Piloten nicht.
export const OrderTypeSchema = z.enum(['delivery', 'pickup', 'takeaway']);
export type OrderType = z.infer<typeof OrderTypeSchema>;

// Reine Information fuers Ereignis. Die Kern-Logik verzweigt nie danach: ein Eingang fuer alle Kanaele.
export const ChannelSchema = z.enum(['voice', 'manual', 'website']);
export type Channel = z.infer<typeof ChannelSchema>;
