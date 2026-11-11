import {
  createOrderVerdict,
  type CollectCharge,
  type DeliveryCharge,
  type DeliveryTerms,
  type FrozenOrderLine,
  type OrderQuote,
  type PricedGoods,
  type RejectedGoods,
  type CreateOrderVerdict,
} from '@fluvo/core';
import type { Cents } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';

// Die Form der Rechnung schliesst falsche Zustaende schon beim ERZEUGEN aus — nicht erst beim Lesen.
// Geprueft wird das von der Typpruefung (`pnpm typecheck`): Jede `@ts-expect-error`-Zeile muss einen
// Fehler ausloesen, sonst schlaegt die Typpruefung fehl. Die Werte sind bewusst vorab typisierte
// Variablen (keine frischen Literale), damit auch strukturelle Untertypen auffallen und nicht nur die
// Pruefung auf ueberzaehlige Felder greift.

const TERMS: DeliveryTerms = {
  zone_id: '00000000-0000-4000-8000-0000000000a1',
  zone_name: 'Testviertel-Mitte (erfunden)',
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: null,
};

const LINE: FrozenOrderLine = {
  item_name: 'Pizza Testfall (erfunden)',
  item_number: null,
  variant_name: 'gross',
  quantity: 1,
  unit_price_cents: 1500,
  tax_rate: 'standard',
  piece_total_cents: 1500,
  line_total_cents: 1500,
  tax_cents: 239,
  choices_snapshot: [],
  options_snapshot: [],
  removals_snapshot: [],
  credit_cents: 0,
};

const PRICED: PricedGoods = {
  ok: true,
  lines: [LINE],
  item_totals: [{ item_id: '00000000-0000-4000-8000-0000000000b1', total_cents: 1500 }],
  subtotal_cents: 1500,
  tax_cents: 239,
};
const REJECTED: RejectedGoods = { ok: false, error: 'item_unavailable', item_index: 0 };
const COLLECT_CHARGE: CollectCharge = {
  kind: 'collect',
  computed_total_cents: 1500,
  exceeds_limits: false,
};
const DELIVERY_CHARGE: DeliveryCharge = {
  kind: 'delivery',
  computed_total_cents: 1750,
  exceeds_limits: false,
  minimum_order_shortfall_cents: 0,
};
const KNOWN_ZONE = { ok: true, terms: TERMS } as const;
const OUTSIDE = { ok: false, error: 'outside_delivery_area' } as const;
const AWAITING_PLACE = { awaiting_place: true } as const;
// Eine Lieferungs-Summe, nur ueber den gemeinsamen Obertyp gesehen.
const WIDE_CHARGE: { readonly computed_total_cents: number; readonly exceeds_limits: boolean } =
  DELIVERY_CHARGE;

// Eine Abholung, der ein Lieferteil anhaengt — vorab gebaut, damit nicht nur die Literal-Pruefung greift.
const PICKUP_WITH_ZONE = {
  open: true,
  order_type: 'pickup',
  goods: PRICED,
  charge: COLLECT_CHARGE,
  delivery: KNOWN_ZONE,
} as const;

const CLOSED = { open: false, reopens_at: '2026-10-06T15:00:00.000Z' } as const;
// Eine geschlossene Lieferung, der ein Lieferteil anhaengt — vorab gebaut, wie oben.
const CLOSED_DELIVERY_WITH_ZONE = {
  ...CLOSED,
  order_type: 'delivery',
  goods: PRICED,
  charge: null,
  delivery: KNOWN_ZONE,
} as const;

// Ersatz, falls die Liste leer waere (sie ist es nie); nur fuer den Zugriff ohne Index-Ausnahme.
const PICKUP_INVALID_FALLBACK: OrderQuote = {
  open: true,
  order_type: 'takeaway',
  goods: REJECTED,
  charge: null,
};

// Die zulaessigen Zustaende kompilieren.
const VALID: readonly OrderQuote[] = [
  { open: true, order_type: 'pickup', goods: PRICED, charge: COLLECT_CHARGE },
  { open: true, order_type: 'takeaway', goods: REJECTED, charge: null },
  {
    open: true,
    order_type: 'delivery',
    delivery: KNOWN_ZONE,
    goods: PRICED,
    charge: DELIVERY_CHARGE,
  },
  { open: true, order_type: 'delivery', delivery: KNOWN_ZONE, goods: REJECTED, charge: null },
  { open: true, order_type: 'delivery', delivery: OUTSIDE, goods: PRICED, charge: null },
  { open: true, order_type: 'delivery', delivery: OUTSIDE, goods: REJECTED, charge: null },
  { open: true, order_type: 'delivery', delivery: AWAITING_PLACE, goods: PRICED, charge: null },
  { open: true, order_type: 'delivery', delivery: AWAITING_PLACE, goods: REJECTED, charge: null },
  { ...CLOSED, order_type: 'pickup', goods: PRICED, charge: COLLECT_CHARGE },
  { ...CLOSED, order_type: 'takeaway', goods: REJECTED, charge: null },
  { ...CLOSED, order_type: 'delivery', goods: PRICED, charge: null },
  { ...CLOSED, order_type: 'delivery', goods: REJECTED, charge: null },
  { open: false, reopens_at: null, order_type: 'pickup', goods: PRICED, charge: COLLECT_CHARGE },
];

// Unzulaessige Zustaende kompilieren nicht.
const INVALID: readonly OrderQuote[] = [
  // @ts-expect-error — Lieferablehnung mit Summe: ohne Zone ist keine Summe vollstaendig.
  { open: true, order_type: 'delivery', delivery: OUTSIDE, goods: PRICED, charge: DELIVERY_CHARGE },
  // @ts-expect-error — abgelehnte Position mit Summe bei bekannter Zone.
  {
    open: true,
    order_type: 'delivery',
    delivery: KNOWN_ZONE,
    goods: REJECTED,
    charge: DELIVERY_CHARGE,
  },
  // @ts-expect-error — Lieferung mit Summe, aber ohne Fehlbetrag zum Mindestbestellwert.
  {
    open: true,
    order_type: 'delivery',
    delivery: KNOWN_ZONE,
    goods: PRICED,
    charge: COLLECT_CHARGE,
  },
  // @ts-expect-error — Lieferung ohne Lieferteil.
  { open: true, order_type: 'delivery', goods: PRICED, charge: DELIVERY_CHARGE },
  // @ts-expect-error — Abholung mit Fehlbetrag zum Mindestbestellwert (es gibt keine Zone).
  { open: true, order_type: 'pickup', goods: PRICED, charge: DELIVERY_CHARGE },
  // @ts-expect-error — abgelehnte Position bei Abholung mit Summe.
  { open: true, order_type: 'pickup', goods: REJECTED, charge: COLLECT_CHARGE },
  // @ts-expect-error — bepreiste Waren bei Mitnehmen ohne Summe.
  { open: true, order_type: 'takeaway', goods: PRICED, charge: null },
  // @ts-expect-error — bekannte Zone und bepreiste Waren, aber ohne Summe.
  { open: true, order_type: 'delivery', delivery: KNOWN_ZONE, goods: PRICED, charge: null },
  // @ts-expect-error — Abholung mit einer Summe ohne Art (z. B. eine Lieferungs-Summe ueber den Obertyp).
  { open: true, order_type: 'pickup', goods: PRICED, charge: WIDE_CHARGE },
  // @ts-expect-error — Abholung mit Lieferteil (als fertiger Wert, nicht als frisches Literal).
  PICKUP_WITH_ZONE,
  // @ts-expect-error — kein Ort, aber eine Lieferungs-Summe: ohne Zone ist keine Gebuehr bekannt.
  {
    open: true,
    order_type: 'delivery',
    delivery: AWAITING_PLACE,
    goods: PRICED,
    charge: DELIVERY_CHARGE,
  },
  // @ts-expect-error — kein Ort, aber eine Abhol-Summe: der Warenwert ist keine Endsumme.
  {
    open: true,
    order_type: 'delivery',
    delivery: AWAITING_PLACE,
    goods: PRICED,
    charge: COLLECT_CHARGE,
  },
  // @ts-expect-error — kein Ort und abgelehnte Position, aber eine Summe.
  {
    open: true,
    order_type: 'delivery',
    delivery: AWAITING_PLACE,
    goods: REJECTED,
    charge: DELIVERY_CHARGE,
  },
  // @ts-expect-error — offen oder geschlossen muss feststehen.
  { order_type: 'pickup', goods: PRICED, charge: COLLECT_CHARGE },
  // @ts-expect-error — geschlossen, aber ohne Angabe, wann wieder geoeffnet wird.
  { open: false, order_type: 'pickup', goods: PRICED, charge: COLLECT_CHARGE },
  // @ts-expect-error — offen mit einer Angabe, wann wieder geoeffnet wird.
  { open: true, reopens_at: null, order_type: 'pickup', goods: PRICED, charge: COLLECT_CHARGE },
  // @ts-expect-error — geschlossene Lieferung mit Zonenteil (als fertiger Wert, nicht als frisches Literal).
  CLOSED_DELIVERY_WITH_ZONE,
  // @ts-expect-error — geschlossene Lieferung mit Zonenteil.
  { ...CLOSED, order_type: 'delivery', delivery: KNOWN_ZONE, goods: PRICED, charge: null },
  // @ts-expect-error — geschlossene Lieferung mit Ablehnung am Ort: die Zone wird nie bestimmt.
  { ...CLOSED, order_type: 'delivery', delivery: OUTSIDE, goods: PRICED, charge: null },
  // @ts-expect-error — geschlossene Lieferung, die auf den Ort wartet: geschlossen steht vor dem Ort.
  { ...CLOSED, order_type: 'delivery', delivery: AWAITING_PLACE, goods: PRICED, charge: null },
  // @ts-expect-error — geschlossene Lieferung mit Summe: ohne Zone gibt es keine.
  { ...CLOSED, order_type: 'delivery', goods: PRICED, charge: DELIVERY_CHARGE },
  // @ts-expect-error — geschlossene Lieferung mit einer Abhol-Summe: der Warenwert ist keine Endsumme.
  { ...CLOSED, order_type: 'delivery', goods: PRICED, charge: COLLECT_CHARGE },
  // @ts-expect-error — offene Lieferung ohne Lieferteil: ohne `open: false` fehlt er nie.
  { open: true, order_type: 'delivery', goods: PRICED, charge: null },
  // @ts-expect-error — geschlossene Abholung mit bepreisten Waren ohne Summe.
  { ...CLOSED, order_type: 'pickup', goods: PRICED, charge: null },
  // @ts-expect-error — geschlossene Abholung mit abgelehnter Position und Summe.
  { ...CLOSED, order_type: 'pickup', goods: REJECTED, charge: COLLECT_CHARGE },
];

// „Angenommen trotz geschlossen" laesst sich nicht aufschreiben: Das Urteil ueber eine geschlossene
// Rechnung ist schon im Typ die Ablehnung.
const CLOSED_PICKUP = {
  ...CLOSED,
  order_type: 'pickup',
  goods: PRICED,
  charge: COLLECT_CHARGE,
} as const;
const CLOSED_VERDICT = createOrderVerdict(CLOSED_PICKUP);
// @ts-expect-error — eine geschlossene Rechnung ist nie angenommen.
const ACCEPTED_WHILE_CLOSED: true = CLOSED_VERDICT.ok;

// Beim Lesen: Eine geschlossene Lieferung hat keinen Lieferteil, aus dem eine Zone kaeme.
const zoneOfClosedDelivery = (
  quote: Extract<OrderQuote, { open: false; order_type: 'delivery' }>,
) =>
  // @ts-expect-error — ohne Lieferteil gibt es keine Bedingungen der Zone.
  quote.delivery.terms;

// Lesen: `charge !== null` grenzt auf die vollstaendigen Zustaende ein, ohne Wurf und ohne Cast — die
// Waren sind dann bepreist, bei Lieferung ist die Zone bekannt und der Fehlbetrag vorhanden.
function completeParts(quote: OrderQuote): readonly Cents[] | null {
  if (quote.charge === null) return null;
  // Eine Summe zur Lieferung gibt es nur bei offener Rechnung mit Zone: Die Art des Summenteils grenzt ein.
  if (quote.order_type === 'delivery') {
    return [
      quote.goods.subtotal_cents,
      quote.delivery.terms.min_order_cents,
      quote.charge.minimum_order_shortfall_cents,
      quote.charge.computed_total_cents,
    ];
  }
  return [quote.goods.subtotal_cents, quote.charge.computed_total_cents];
}

describe('OrderQuote — shape', () => {
  it('accepts every valid state and judges the complete ones', () => {
    expect(VALID.map(completeParts)).toEqual([
      [1500, 1500],
      null,
      [1500, 1500, 0, 1750],
      null,
      null,
      null,
      null,
      null,
      [1500, 1500],
      null,
      null,
      null,
      [1500, 1500],
    ]);
    expect(VALID.map((q) => createOrderVerdict(q).ok)).toEqual([
      true,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('lists the invalid states only for the type check', () => {
    expect(INVALID).toHaveLength(25);
  });

  it('accepts only an open quote', () => {
    expect(ACCEPTED_WHILE_CLOSED).toBe(false);
    expect(CLOSED_VERDICT).toEqual({ ok: false, error: 'closed' });
    expect(VALID.filter((q) => createOrderVerdict(q).ok).every((q) => q.open)).toBe(true);
    expect(zoneOfClosedDelivery).toBeTypeOf('function');
  });

  it('hands over verdict lines without the resolved extras of the kernel', () => {
    const verdict: CreateOrderVerdict = createOrderVerdict(VALID[0] ?? PICKUP_INVALID_FALLBACK);
    if (!verdict.ok) throw new Error('test: expected an accepted verdict');
    const line = verdict.order.lines[0];
    // @ts-expect-error — die Zeilen des Urteils tragen keine Extras mit IDs; Grenzen rechnet allein die
    // Rechnung.
    expect(line?.options).toBeUndefined();
  });
});
