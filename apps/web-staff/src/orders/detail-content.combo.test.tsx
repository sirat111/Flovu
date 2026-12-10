import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OrderDetailSchema, type OrderDetail } from '@fluvo/schemas';
import { DetailBreakdown } from './detail-content';

// Kombi im Detail (ADR 0065, Nachtrag 2026-11-19), gemeinsam für Annahme, Inhaber und „Heute“: Eine Kombi steht als
// Block an der Stelle ihrer ersten Position, mit eingefrorenem Namen und Kombipreis; darunter eingerückt ihre Teile mit
// dem, was obendrauf kommt (`on_top_cents` des Servers), sonst einer leeren Betragsspalte, die ein Vorleser als „im
// Kombipreis“ hört. Extras eines Teils stehen nur als „+ Name“, denn ihr Aufpreis steckt schon im Betrag rechts;
// inklusive Beläge tragen „(inkl.)“, vorgelesen „inklusive“. Positionen ohne Kombi bleiben, wie sie waren, mit dem
// Aufpreis am Extra. Alle Beträge kommen vom Server und werden nur formatiert. Erfundene Testdaten.

const COMBO_NAME = 'Familienabend (erfunden)';

function position(
  no: number,
  itemNumber: string,
  name: string,
  variant: string | null,
  unitPriceCents: number,
  lineTotalCents: number,
  options: readonly { name: string; surcharge_cents: number; included?: true }[] = [],
  note: string | null = null,
) {
  return {
    position_no: no,
    quantity: 1,
    item_number: itemNumber,
    item_name: name,
    variant_name: variant,
    unit_price_cents: unitPriceCents,
    line_total_cents: lineTotalCents,
    choices: [],
    options: [...options],
    removals: [],
    credit_cents: 0,
    note,
    offer: null,
  };
}

// Kombipreis 20,50 € aus vier Teilen (Anteile 7,55 · 8,27 · 3,24 · 1,44 €), dazu eine Pizza ohne Kombi. Wie im
// Prototyp annahme-uebersicht, Zustand „Kombi · Detail 0415“.
const MARGHERITA = position(1, '23', 'Pizza Margherita (erfunden)', 'groß', 755, 875, [
  { name: 'Champignons (erfunden)', surcharge_cents: 0, included: true },
  { name: 'Zwiebeln (erfunden)', surcharge_cents: 120 },
]);
const SALAMI = position(
  2,
  '23a',
  'Pizza Salami (erfunden)',
  'groß',
  827,
  977,
  [{ name: 'Extra Käse (erfunden)', surcharge_cents: 150 }],
  'gut durchgebacken (erfunden)',
);
const SALAD = position(3, '53', 'Salat gemischt (erfunden)', null, 324, 324);
const WATER = position(4, '15', 'Wasser 0,5 l (erfunden)', null, 144, 144);
const TONNO = position(5, '24', 'Pizza Tonno (erfunden)', 'klein', 700, 700);

const GROUP = {
  group_no: 1,
  offer_id: '0c8c0c8c-0c8c-4c8c-8c8c-0000000001c4',
  name: COMBO_NAME,
  combo_price_cents: 2050,
  list_price_sum_cents: 2850,
  positions: [
    { position_no: 1, share_cents: 755, list_price_cents: 1050, on_top_cents: 120 },
    { position_no: 2, share_cents: 827, list_price_cents: 1150, on_top_cents: 150 },
    { position_no: 3, share_cents: 324, list_price_cents: 450, on_top_cents: 0 },
    { position_no: 4, share_cents: 144, list_price_cents: 200, on_top_cents: 0 },
  ],
};

function order(overrides: Partial<OrderDetail>): OrderDetail {
  // Die Testdaten müssen die Form haben, die der Server schicken darf.
  return OrderDetailSchema.parse({
    id: '0b0b0b0b-0b0b-4b0b-8b0b-000000000184',
    order_number: '3184',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    subtotal_cents: 3020,
    total_cents: 3020,
    manual_total: null,
    positions: [MARGHERITA, SALAMI, SALAD, WATER, TONNO],
    combo_groups: [GROUP],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
    ...overrides,
  });
}

function shownText(element: Element): string {
  return (element.textContent ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Die Zellen einer Zeile: Menge, Gericht mit allem darunter, Betrag.
function cells(item: HTMLElement): string[] {
  return [...item.children].map(shownText);
}

function topLevelItems(): HTMLElement[] {
  const list = screen.getByRole('list', { name: 'Positionen' });
  return within(list)
    .getAllByRole('listitem')
    .filter((item) => item.parentElement === list);
}

function parts(): HTMLElement[] {
  return within(screen.getByRole('list', { name: `Teile der Kombi ${COMBO_NAME}` })).getAllByRole(
    'listitem',
  );
}

describe('DetailBreakdown: Kombi als Block', () => {
  it('stellt die Kombi an die Stelle ihrer ersten Position, die Pizza ohne Kombi danach', () => {
    render(<DetailBreakdown order={order({})} />);

    const items = topLevelItems();
    expect(items).toHaveLength(2);
    expect(shownText(items[0] ?? document.body)).toMatch(/^Kombi Familienabend \(erfunden\)/);
    expect(cells(items[1] ?? document.body)).toEqual([
      '1×',
      '24 Pizza Tonno (erfunden), klein',
      '7,00 €',
    ]);
  });

  it('nennt im Kopf Namen und Kombipreis', () => {
    render(<DetailBreakdown order={order({})} />);

    const head = topLevelItems()[0]?.querySelector('.lines__combohead');
    expect(head).not.toBeNull();
    expect(shownText(head ?? document.body)).toBe('Kombi Familienabend (erfunden)20,50 €');
  });

  it('listet die Teile in ihrer Folge mit dem, was obendrauf kommt', () => {
    render(<DetailBreakdown order={order({})} />);

    expect(parts().map(cells)).toEqual([
      [
        '1×',
        '23 Pizza Margherita (erfunden), groß' +
          '+ Champignons (erfunden) (inkl.)(inklusive), + Zwiebeln (erfunden)',
        '+1,20 €',
      ],
      [
        '1×',
        '23a Pizza Salami (erfunden), groß' +
          '+ Extra Käse (erfunden)' +
          'Notiz: gut durchgebacken (erfunden)',
        '+1,50 €',
      ],
      ['1×', '53 Salat gemischt (erfunden)', 'im Kombipreis'],
      ['1×', '15 Wasser 0,5 l (erfunden)', 'im Kombipreis'],
    ]);
  });

  it('nennt bei einer Position ohne Kombi neben der Kombi den Aufpreis am Extra wie bisher', () => {
    const tonnoWithExtra = {
      ...TONNO,
      line_total_cents: 750,
      options: [{ name: 'Oliven (erfunden)', surcharge_cents: 50 }],
    };
    render(
      <DetailBreakdown
        order={order({
          positions: [MARGHERITA, SALAMI, SALAD, WATER, tonnoWithExtra],
          subtotal_cents: 3070,
          total_cents: 3070,
        })}
      />,
    );

    expect(cells(topLevelItems()[1] ?? document.body)).toEqual([
      '1×',
      '24 Pizza Tonno (erfunden), kleinOliven (erfunden) (+0,50 €)',
      '7,50 €',
    ]);
  });

  it('zeigt bei Teilen ohne Aufpreis keinen Betrag, sagt dem Vorleser aber „im Kombipreis“', () => {
    render(<DetailBreakdown order={order({})} />);

    const amount = parts()[2]?.lastElementChild;
    const hidden = amount?.querySelector('.visually-hidden');
    expect(hidden?.textContent).toBe('im Kombipreis');
    expect(amount?.children).toHaveLength(1);
    expect(amount?.textContent).not.toContain('€');
  });

  it('zeigt „(inkl.)“ sichtbar und sagt dem Vorleser „(inklusive)“', () => {
    render(<DetailBreakdown order={order({})} />);

    const margherita = parts()[0];
    const shown = within(margherita ?? document.body).getByText('(inkl.)');
    expect(shown.getAttribute('aria-hidden')).toBe('true');
    const said = within(margherita ?? document.body).getByText('(inklusive)');
    expect(said.classList.contains('visually-hidden')).toBe(true);
    // Ein bezahltes Extra trägt kein Kennzeichen.
    expect(
      parts()
        .slice(1)
        .some((part) => part.textContent?.includes('inkl')),
    ).toBe(false);
  });

  it('nennt die Gruppe für den Vorleser mit Namen: eine eigene Liste der Teile im Kombi-Block', () => {
    render(<DetailBreakdown order={order({})} />);

    const block = topLevelItems()[0] ?? document.body;
    const list = within(block).getByRole('list', { name: `Teile der Kombi ${COMBO_NAME}` });
    expect(list.closest('li')).toBe(block);
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
  });

  it('nennt obendrauf den Betrag des Servers und rechnet nicht selbst', () => {
    // Bewusst nicht schemagültig: 9,99 € lässt sich aus der Zeile der Margherita nicht herleiten.
    const valid = order({});
    const shifted: OrderDetail = {
      ...valid,
      combo_groups: [
        {
          ...GROUP,
          positions: GROUP.positions.map((part) =>
            part.position_no === 1 ? { ...part, on_top_cents: 999 } : part,
          ),
        },
      ],
    };
    render(<DetailBreakdown order={shifted} />);

    expect(cells(parts()[0] ?? document.body)[2]).toBe('+9,99 €');
  });

  it('hält die Teile einer Kombi zusammen, auch wenn eine Position ohne Kombi dazwischen liegt', () => {
    const between = position(2, '24', 'Pizza Tonno (erfunden)', 'klein', 700, 700);
    render(
      <DetailBreakdown
        order={order({
          positions: [
            MARGHERITA,
            between,
            { ...SALAMI, position_no: 3 },
            { ...SALAD, position_no: 4 },
            { ...WATER, position_no: 5 },
          ],
          combo_groups: [
            {
              ...GROUP,
              positions: GROUP.positions.map((part, index) => ({
                ...part,
                position_no: [1, 3, 4, 5][index] ?? part.position_no,
              })),
            },
          ],
        })}
      />,
    );

    const items = topLevelItems();
    expect(items).toHaveLength(2);
    expect(shownText(items[0] ?? document.body)).toMatch(/^Kombi /);
    expect(cells(items[1] ?? document.body)[1]).toBe('24 Pizza Tonno (erfunden), klein');
    // Die Artikelnummern der Teile, in ihrer Folge.
    expect(parts().map((part) => cells(part)[1]?.split(' ')[0])).toEqual(['23', '23a', '53', '15']);
  });
});

describe('DetailBreakdown: Listen für Safari mit VoiceOver', () => {
  it('trägt an der Liste der Positionen und der Teile ausdrücklich die Rolle „list“', () => {
    render(<DetailBreakdown order={order({})} />);

    const positions = screen.getByRole('list', { name: 'Positionen' });
    const comboParts = screen.getByRole('list', { name: `Teile der Kombi ${COMBO_NAME}` });
    expect(positions.getAttribute('role')).toBe('list');
    expect(comboParts.getAttribute('role')).toBe('list');
  });
});

describe('DetailBreakdown: ohne Kombi', () => {
  it('zeigt jede Position als eigene Zeile mit ihrem Zeilenbetrag und nennt keine Kombi', () => {
    render(
      <DetailBreakdown
        order={order({
          positions: [{ ...TONNO, position_no: 1 }],
          combo_groups: [],
          subtotal_cents: 700,
          total_cents: 700,
        })}
      />,
    );

    const items = topLevelItems();
    expect(items.map(cells)).toEqual([['1×', '24 Pizza Tonno (erfunden), klein', '7,00 €']]);
    expect(screen.queryByText(/Kombi/)).toBeNull();
    expect(screen.queryByText('im Kombipreis')).toBeNull();
  });
});
