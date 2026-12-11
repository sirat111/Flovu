import {
  OrderDetailSchema,
  TenantProfileSchema,
  type OrderDetail,
  type TenantProfile,
} from '@fluvo/schemas';

// Erfundene Bestellungen und Restaurants fuer das Bon-Layout. Jede Bestellung laeuft durch das Lese-Schema der
// Bestelluebersicht, damit die Tests nur Formen benutzen, die `readOrderDetail` wirklich liefern kann (Summen gehen
// auf, Adresse nur bei Lieferung). Namen, Adressen und Rufnummern sind erkennbar unecht.

export const restaurant: TenantProfile = TenantProfileSchema.parse({
  name: 'Pizzeria Beispiel',
  timezone: 'Europe/Berlin',
  street_line: 'Musterstraße 1',
  postal_code: '12345',
  city: 'Musterstadt',
  phone: '030 23125 000',
});

export function restaurantWith(changes: Partial<TenantProfile>): TenantProfile {
  return TenantProfileSchema.parse({ ...restaurant, ...changes });
}

export function orderWith(base: OrderDetail, changes: Partial<OrderDetail>): OrderDetail {
  return OrderDetailSchema.parse({ ...base, ...changes });
}

type Position = OrderDetail['positions'][number];

export function positionWith(
  fields: Pick<Position, 'position_no' | 'quantity' | 'item_name' | 'unit_price_cents'> &
    Partial<Position>,
): Position {
  const choices = fields.choices ?? [];
  const options = fields.options ?? [];
  const credit = fields.credit_cents ?? 0;
  const surcharges =
    choices.reduce((sum, choice) => sum + choice.surcharge_cents, 0) +
    options.reduce((sum, option) => sum + option.surcharge_cents, 0);
  return {
    item_number: null,
    variant_name: null,
    choices,
    options,
    removals: [],
    credit_cents: credit,
    note: null,
    offer: null,
    line_total_cents: (fields.unit_price_cents + surcharges - credit) * fields.quantity,
    ...fields,
  };
}

export const pizzaSalami: Position = positionWith({
  position_no: 1,
  quantity: 2,
  item_name: 'Pizza Salami',
  variant_name: 'groß',
  unit_price_cents: 1050,
  choices: [{ group: 'Teig', name: 'dünn', surcharge_cents: 0 }],
  options: [{ name: 'Extra Käse', surcharge_cents: 100 }],
  removals: [{ name: 'Zwiebeln', credit_cents: 0 }],
  note: 'gut durchbacken',
});

export const tiramisu: Position = positionWith({
  position_no: 2,
  quantity: 1,
  item_name: 'Tiramisu',
  unit_price_cents: 450,
});

// Lieferung, sofort, ueber das KI-Telefon, quittiert: das linke Bild der Bon-Vorlage.
export const deliveryNow: OrderDetail = OrderDetailSchema.parse({
  id: '00000000-0000-4000-8000-000000000412',
  order_number: '412',
  order_type: 'delivery',
  status: 'received',
  channel: 'voice',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  current_revision: 1,
  business_date: '2026-11-11',
  received_at: '2026-11-11T18:42:00.000Z',
  due_at: '2026-11-11T19:27:00.000Z',
  confirmed_minutes: 45,
  quoted_minutes: null,
  subtotal_cents: 2750,
  total_cents: 3000,
  manual_total: null,
  combo_groups: [],
  positions: [pizzaSalami, tiramisu],
  customer: {
    contact_name: 'Max Mustermann',
    contact_phone: '+49 30 23125 001',
    note: 'Bitte nicht klingeln, Baby schläft',
    address: {
      street: 'Teststraße',
      house_number: '12',
      postal_code: '12345',
      city_district: 'Musterstadt',
      floor: '2. OG',
    },
  },
  delivery: { zone_name: 'Nord', fee_cents: 250 },
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
});

// Abholung als Vorbestellung, von Hand angelegt: das mittlere Bild der Bon-Vorlage.
export const pickupPreorder: OrderDetail = OrderDetailSchema.parse({
  id: '00000000-0000-4000-8000-000000000418',
  order_number: '418',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: true,
  is_test: false,
  current_revision: 1,
  business_date: '2026-11-13',
  received_at: '2026-11-11T13:05:00.000Z',
  due_at: '2026-11-13T18:00:00.000Z',
  confirmed_minutes: null,
  quoted_minutes: null,
  subtotal_cents: 4800,
  total_cents: 4800,
  manual_total: null,
  combo_groups: [],
  positions: [
    positionWith({
      position_no: 1,
      quantity: 1,
      item_name: 'Pizza Margherita',
      variant_name: 'Familie',
      unit_price_cents: 2100,
      choices: [{ group: 'Teig', name: 'dick', surcharge_cents: 0 }],
      options: [{ name: 'Büffelmozzarella', surcharge_cents: 300 }],
      note: 'Bitte in 8 Stücke schneiden',
    }),
    positionWith({
      position_no: 2,
      quantity: 2,
      item_name: 'Lasagne al forno',
      unit_price_cents: 1050,
    }),
    positionWith({
      position_no: 3,
      quantity: 1,
      item_name: 'Wasser still 1,0 l',
      unit_price_cents: 300,
    }),
  ],
  customer: {
    contact_name: 'Erika Beispiel',
    contact_phone: '+49 30 23125 002',
    note: 'Wir holen zu zweit ab, bitte zwei Tüten',
    address: null,
  },
  delivery: null,
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
});

// Mitnehmen, von Hand, ohne Zeit und ohne Namen: nur die Rufnummer ist erfasst.
export const takeawayWithoutTime: OrderDetail = OrderDetailSchema.parse({
  id: '00000000-0000-4000-8000-000000000414',
  order_number: '414',
  order_type: 'takeaway',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  current_revision: 1,
  business_date: '2026-11-11',
  received_at: '2026-11-11T18:55:00.000Z',
  due_at: null,
  confirmed_minutes: null,
  quoted_minutes: null,
  subtotal_cents: 450,
  total_cents: 450,
  manual_total: null,
  combo_groups: [],
  positions: [tiramisu],
  customer: {
    contact_name: null,
    contact_phone: '+49 30 23125 003',
    note: null,
    address: null,
  },
  delivery: null,
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
});
