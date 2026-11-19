import { z } from 'zod';
import { BusinessDateSchema } from '../business-date.js';
import { hasNoRepeats, isAscending } from '../combo-group-rule.js';
import { NonNegativeCentsSchema } from '../money.js';
import { OfferNameSchema } from '../offer.js';
import { OrderTypeSchema } from '../order-type.js';
import {
  ChoiceSnapshotSchema,
  ComboGroupNoSchema,
  FrozenComboNameSchema,
  OptionSnapshotSchema,
  RemovalSnapshotSchema,
} from '../order.js';
import {
  IncompleteOrderListItemSchema,
  refineComboMembership,
  OrderListAddressSchema,
  refineAddressBinding,
  refineAddressPending,
} from './order-reads.js';

// Lese-Stand für den Internetausfall (ADR 0013, Q10, Q75): was die Küche ohne Netz nach einem Neustart noch
// lesen können soll, und nur das. Bewusst eine eigene Form neben `OpenOrderListItem`: Name und Rufnummer sind
// hier nicht vorgesehen, die PLZ und das Stockwerk auch nicht (Adresszeile der Liste). Die Notizen der Bestellung
// und der Positionen gehören dazu: fluvo druckt noch keine Bons, ohne Netz hätte die Küche sie sonst nirgends.
// Sie sind Freitext und können Personenbezug tragen; sie stehen deshalb nie in Logs, Fehlermeldungen oder der
// Konsole. Jede Form ist strikt, was nicht hierher gehört, wird abgelehnt.

// Version 4: mit den Kombi-Gruppen (Version 3 brachte den Namen des Angebots je Position). Ein Stand einer früheren
// Version wird verworfen, nie falsch gelesen.
export const OUTAGE_SNAPSHOT_VERSION = 4;

// Ein Gericht, wie es in der Bestellung eingefroren ist. Extras und weggelassene Zutaten nur als Namen: ihre
// Beträge braucht die Küche nicht, und der Stand trägt nur den zahlbaren Gesamtbetrag vom Server.
const OutagePositionObjectSchema = z
  .object({
    position_no: z.number().int().positive(),
    quantity: z.number().int().positive(),
    item_number: z.string().min(1).nullable(),
    item_name: z.string().min(1),
    variant_name: z.string().min(1).nullable(),
    // Nur die Namen der Wahl („Rigatoni“). Ein Lesestand von vor der Wahl kennt sie nicht (ADR 0051, 0055).
    choices: z.array(z.string().min(1)).default([]),
    extras: z.array(z.string().min(1)),
    // Die Extras, die als Belag einer Kombi inklusive sind (ADR 0065, Nachtrag 2026-11-19); jedes steht auch in
    // `extras`, damit die Küche alle Beläge an einer Stelle liest.
    included_extras: z.array(z.string().min(1)),
    removals: z.array(z.string().min(1)),
    // Positionsnotiz der aktuellen Fassung, wie im Detail.
    note: z.string().min(1).nullable(),
    // Eingefrorener Name des Tagespreis-Angebots (ADR 0065 Punkt 4), `null` ohne Angebot. Nur der Name: Angebots- und
    // Kartenpreis braucht die Küche nicht.
    offer_name: OfferNameSchema.nullable(),
  })
  .strict();

export const OutagePositionSchema = OutagePositionObjectSchema.refine(
  (position) => position.included_extras.every((name) => position.extras.includes(name)),
  {
    path: ['included_extras'],
    message: 'included topping is not an extra of the position',
  },
);
export type OutagePosition = z.infer<typeof OutagePositionSchema>;

// Eine Kombi-Gruppe, wie die Küche sie ohne Netz liest: Nummer, eingefrorener Name und ihre Positionen. Wie beim
// Tagespreis ohne Beträge und ohne Angebots-ID: den zahlbaren Gesamtbetrag trägt die Bestellung.
export const OutageComboGroupSchema = z
  .object({
    group_no: ComboGroupNoSchema,
    name: FrozenComboNameSchema,
    position_nos: z
      .array(z.number().int().positive())
      .min(1)
      .refine(
        (numbers) => isAscending(numbers) && hasNoRepeats(numbers),
        'positions out of order or twice',
      ),
  })
  .strict();
export type OutageComboGroup = z.infer<typeof OutageComboGroupSchema>;

// Dieselbe Position, wie der Kern sie aus den eingefrorenen Schnappschüssen liest: mit Beträgen, die hier enden.
export const OutagePositionRowsSchema = z.array(
  OutagePositionObjectSchema.omit({
    choices: true,
    extras: true,
    included_extras: true,
    removals: true,
  })
    .extend({
      choices: z.array(ChoiceSnapshotSchema),
      options: z.array(OptionSnapshotSchema),
      removals: z.array(RemovalSnapshotSchema),
    })
    .strict()
    .transform(({ choices, options, removals, ...position }): OutagePosition => ({
      ...position,
      choices: choices.map((choice) => choice.name),
      extras: options.map((option) => option.name),
      included_extras: options.flatMap((option) => (option.included === true ? [option.name] : [])),
      removals: removals.map((removal) => removal.name),
    })),
);

export const OutageOrderSchema = z
  .object({
    id: z.uuid(),
    order_number: z.string().min(1),
    order_type: OrderTypeSchema,
    acknowledged: z.boolean(),
    business_date: BusinessDateSchema,
    received_at: z.iso.datetime(),
    // Zahlbarer Betrag und Merkmal „von Hand“, wörtlich vom Server (ADR 0048).
    total_cents: NonNegativeCentsSchema,
    manual_total: z.boolean(),
    delivery_address: OrderListAddressSchema.nullable(),
    delivery_address_pending: z.boolean(),
    // Bestellnotiz, wie im Detail.
    note: z.string().min(1).nullable(),
    positions: z.array(OutagePositionSchema).min(1),
    // Kombi-Gruppen der aktuellen Fassung, Pflicht, leer ohne Kombi.
    combo_groups: z.array(OutageComboGroupSchema),
  })
  .strict()
  .superRefine((v, ctx) => {
    refineAddressBinding(v.order_type, v.delivery_address !== null, ctx, ['delivery_address']);
    refineAddressPending(true, v.delivery_address, v.delivery_address_pending, ctx);
    refineComboMembership(
      v.combo_groups.map((group) => group.group_no),
      v.combo_groups.flatMap((group) =>
        group.position_nos.map((positionNo) => ({ positionNo, fits: () => true })),
      ),
      v.positions,
      ctx,
    );
  });
export type OutageOrder = z.infer<typeof OutageOrderSchema>;

const OutageOrdersShape = {
  // Tenant der Sitzung, aus der der Server gelesen hat; die App gleicht ihn mit der bekannten Sitzung ab.
  tenant_id: z.uuid(),
  // Geschäftstag des Servers beim Lesen und sein Ende: Offline kennt das Tablet weder Zeitzonen-Regeln noch
  // Tagesgrenze des Restaurants, nur diesen Zeitpunkt.
  business_date: BusinessDateSchema,
  business_day_ends_at: z.iso.datetime(),
  orders: z.array(OutageOrderSchema),
  // Ein unvollständiger Beleg fehlt nicht still: nur Nummer und Problemart, ohne Personendaten.
  incomplete: z.array(IncompleteOrderListItemSchema),
  truncated: z.boolean(),
} as const;

export const OutageOrdersResponseSchema = z.object(OutageOrdersShape).strict();
export type OutageOrdersResponse = z.infer<typeof OutageOrdersResponseSchema>;

// Der eine Datensatz auf dem Gerät. `device_binding` ist ein Hash des Geräte-Codes, `capturedAt` die Geräteuhr
// beim Abruf, `signed_in_at` die Anmeldung, aus der der Stand stammt. Eine neue App-Fassung erkennt an
// `version`, ob sie den Satz lesen darf.
export const OutageSnapshotSchema = z
  .object({
    version: z.literal(OUTAGE_SNAPSHOT_VERSION),
    device_binding: z.string().min(1),
    capturedAt: z.iso.datetime(),
    signed_in_at: z.iso.datetime(),
    timezone: z.string().min(1),
    ...OutageOrdersShape,
  })
  .strict();
export type OutageSnapshot = z.infer<typeof OutageSnapshotSchema>;
