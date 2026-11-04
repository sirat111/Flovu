import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { OrderEndReasonCodeSchema } from '../order-end-reason.js';
import { OrderStatusSchema } from '../order-status.js';
import {
  IncompleteOrderListItemSchema,
  isOpenStatus,
  OrderListBaseShape,
  refineAddressBinding,
  refineAddressPending,
  refineEndState,
} from './order-reads.js';

// Lese-Datenformen der Seite „Heute" (K3/K5, ADR 0033): alle Bestellungen des Geschaeftstags, offene
// wie beendete, in einer Liste. Die Zeile ist die Listenzeile der Uebersicht plus Zustand, Endzeit und
// Grund-Code; dieselben Bindungen (K3) wie in der Uebersicht, damit eine unmoegliche Zeile nie den
// Client erreicht. Die Rufnummer steht in keiner dieser Formen.

export const DayOrderListItemSchema = z
  .object({
    ...OrderListBaseShape,
    status: OrderStatusSchema,
    // Aus dem juengsten Endereignis; null, solange die Bestellung offen ist.
    ended_at: z.iso.datetime().nullable(),
    reason_code: OrderEndReasonCodeSchema.nullable(),
  })
  .strict()
  .superRefine((v, ctx) => {
    refineAddressBinding(v.order_type, v.delivery_address !== null, ctx, ['delivery_address']);
    refineAddressPending(
      isOpenStatus(v.status),
      v.delivery_address,
      v.delivery_address_pending,
      ctx,
    );
    refineEndState(v.status, v.ended_at, v.reason_code, ctx);
  });
export type DayOrderListItem = z.infer<typeof DayOrderListItemSchema>;

export const DayOrdersResponseSchema = z
  .object({
    orders: z.array(DayOrderListItemSchema),
    incomplete: z.array(IncompleteOrderListItemSchema),
    truncated: z.boolean(),
    // Der Geschaeftstag, fuer den gelesen wurde: eine Sitzung, die ueber die Tagesgrenze offen bleibt,
    // erkennt daran, dass die Liste schon zum naechsten Tag gehoert.
    business_date: BusinessDateSchema,
  })
  .strict();
export type DayOrdersResponse = z.infer<typeof DayOrdersResponseSchema>;

// Antwort der Suche nach dem Ende der Rufnummer: nur IDs der Tagesseite (Liste und `incomplete`), nie
// eine Rufnummer. `truncated` sagt, dass die Tagesseite gekuerzt war — ein Treffer jenseits der
// Obergrenze fehlt dann, und die Oberflaeche darf „nichts gefunden" nicht als sicher melden.
export const PhoneSuffixSearchResponseSchema = z
  .object({ order_ids: z.array(z.uuid()), truncated: z.boolean() })
  .strict();
export type PhoneSuffixSearchResponse = z.infer<typeof PhoneSuffixSearchResponseSchema>;
