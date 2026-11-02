import { render, screen } from '@testing-library/react';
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
