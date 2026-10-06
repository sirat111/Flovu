import { z } from 'zod';

// Bestellart (ADR 0010, K5 `orders.order_type`). „Hier essen" ist im Piloten gestrichen. Die volle
// Union steht hier; `CreateOrderInputSchema` schraenkt sie je Scheibe ein (AP-019: pickup/takeaway,
// delivery kommt mit AP-020).
export const OrderTypeSchema = z.enum(['delivery', 'pickup', 'takeaway']);
export type OrderType = z.infer<typeof OrderTypeSchema>;

// Eingangskanal — reine Information fuers Ereignis. Die Kern-Logik verzweigt NIE danach ([FEST 3]:
// ein Eingang, der Kern kennt keine Kanaele).
export const ChannelSchema = z.enum(['voice', 'manual']);
export type Channel = z.infer<typeof ChannelSchema>;
