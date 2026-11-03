import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { OrderColumns } from './OrderColumns';

// Die Zahl im Kopf jeder Spalte liest sich für Vorleser als ganzer Ausdruck, in Einzahl und Mehrzahl
// richtig. Erfundene, erkennbar unechte Testdaten.

const BUSINESS_DAY = '2026-10-06';

function order(overrides: Partial<OpenOrderListItem>): OpenOrderListItem {
  return {
    id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000600',
    order_number: '0600',
    order_type: 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z',
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
    ...overrides,
  };
}

const ORDERS = [
  order({
    id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000601',
    order_number: '0601',
    channel: 'voice',
    acknowledged: false,
  }),
  order({ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000602', order_number: '0602' }),
  order({ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000603', order_number: '0603' }),
];

function countOf(title: RegExp): string {
  const lane = screen.getByRole('region', { name: title });
  return (lane.querySelector('.lane__count')?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

describe('Spaltenkopf: Zahl der Bestellungen', () => {
  it('liest „1 Bestellung", „2 Bestellungen" und „0 Bestellungen"', () => {
    render(
      <OrderColumns
        orders={ORDERS}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={() => undefined}
        onAdvance={() => undefined}
        onAcknowledge={() => undefined}
      />,
    );

    expect(countOf(/^Quittieren/)).toBe('1 Bestellung');
    expect(countOf(/^Lieferungen/)).toBe('2 Bestellungen');
    expect(countOf(/^Abholung und Mitnehmen/)).toBe('0 Bestellungen');
  });
});

describe('Zeile: Merkmal „Preis von Hand“ (ADR 0048 §7)', () => {
  const MANUAL: Partial<OpenOrderListItem> = { manual_total: true, total_cents: 1250 };

  const LANE_CASES: readonly {
    readonly title: string;
    readonly fields: Partial<OpenOrderListItem>;
  }[] = [
    { title: 'Lieferungen', fields: { order_type: 'delivery' } },
    {
      title: 'Abholung und Mitnehmen',
      fields: { order_type: 'pickup', delivery_address: null },
    },
    { title: 'Quittieren', fields: { acknowledged: false, channel: 'voice' } },
  ];

  function renderOrders(orders: readonly OpenOrderListItem[]) {
    render(
      <OrderColumns
        orders={orders}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={() => undefined}
        onAdvance={() => undefined}
        onAcknowledge={() => undefined}
      />,
    );
  }

  function rowOf(orderNumber: string): HTMLElement {
    const button = screen.getByRole('button', { name: `Bestellung ${orderNumber} öffnen` });
    const row = button.closest('li');
    if (row === null) throw new Error(`no row for ${orderNumber}`);
    return row;
  }

  function amountsIn(row: HTMLElement): string[] {
    // Je Textknoten, sonst klebt eine Hausnummer direkt vor dem Betrag.
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const amounts: string[] = [];
    while (walker.nextNode()) {
      amounts.push(...(walker.currentNode.textContent?.match(/\d+,\d{2}\s€/g) ?? []));
    }
    return amounts.map((text) => text.replace(/\s/g, ' '));
  }

  it.each(LANE_CASES)('steht in der Spalte „$title“ als Text in der Zeile', ({ title, fields }) => {
    renderOrders([order({ ...MANUAL, ...fields })]);

    const lane = screen.getByRole('region', { name: new RegExp(`^${title}`) });
    expect(within(lane).getByText(/Preis von Hand/)).toBeDefined();
  });

  it('steht bei der Summe und nennt keinen zweiten Betrag', () => {
    renderOrders([order(MANUAL)]);

    const row = rowOf('0600');
    const mark = within(row).getByText(/Preis von Hand/);
    const sum = row.querySelector('.row__sum');
    expect(sum).not.toBeNull();
    // In der Summe oder gleich danach: beides liest sich als „Betrag, Merkmal“.
    expect(sum?.contains(mark) === true || sum?.nextElementSibling === mark).toBe(true);
    expect(amountsIn(row)).toEqual(['12,50 €']);
  });

  it('ist sichtbarer Text und für Vorleser nicht verborgen', () => {
    renderOrders([order(MANUAL)]);

    const mark = within(rowOf('0600')).getByText(/Preis von Hand/);
    expect(mark.closest('.visually-hidden')).toBeNull();
    expect(mark.closest('[aria-hidden="true"]')).toBeNull();
    // Ein Name an der Zeile würde ihren Inhalt für Vorleser überdecken.
    expect(rowOf('0600').hasAttribute('aria-label')).toBe(false);
  });

  it('markiert nur die Bestellung mit gesetztem Preis', () => {
    renderOrders([
      order({ ...MANUAL, id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000611', order_number: '0611' }),
      order({ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000612', order_number: '0612' }),
    ]);

    expect(rowOf('0611').textContent ?? '').toContain('Preis von Hand');
    expect(rowOf('0612').textContent ?? '').not.toContain('Preis von Hand');
  });

  it('ohne gesetzten Preis steht nirgends ein Merkmal', () => {
    renderOrders(ORDERS);

    expect(screen.queryByText(/Preis von Hand/)).toBeNull();
  });
});
