import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { NowBar } from './NowBar';
import { OrderColumns } from './OrderColumns';

// Zeit in der Übersicht (Prototyp annahme-uebersicht; FA-05-T7, T19, T20): „bis HH:MM“ vom Server statt der
// Eingangszeit. Vorbestellungen stehen in einem eigenen Abschnitt, getrennt nach „Heute fällig“ und „Später“; was
// bald fällig ist, sagt ein Wort mit Symbol, nicht nur die Farbe. Die Uhr ist die des Servers.

const DAY = '2026-11-04';
const TZ = 'Europe/Berlin';
// 19:00 in Berlin.
const NOW = Date.parse('2026-11-04T18:00:00.000Z');
const CLOCK = { nowMs: NOW, highlightMinutes: 30 };

function order(number: string, overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: `0f0f0f0f-0f0f-4f0f-8f0f-00000000${number.padStart(4, '0')}`,
    order_number: number,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: DAY,
    received_at: '2026-11-04T17:30:00.000Z',
    due_at: null,
    contact_name: 'Testkundin (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    ...overrides,
  };
}

const IN_25 = '2026-11-04T18:25:00.000Z';
const IN_90 = '2026-11-04T19:30:00.000Z';
const TOMORROW = '2026-11-05T18:00:00.000Z';

function columns(orders: readonly OpenOrderListItem[]) {
  const onAdvance = vi.fn();
  const onOpen = vi.fn();
  render(
    <OrderColumns
      orders={orders}
      timezone={TZ}
      businessDay={DAY}
      clock={CLOCK}
      onOpen={onOpen}
      onAdvance={onAdvance}
      onAcknowledge={vi.fn()}
    />,
  );
  return { onAdvance, onOpen };
}

function rowOf(number: string): HTMLElement {
  const row = screen.getByText(number).closest('li');
  if (row === null) throw new Error('test setup: Zeile');
  return row;
}

describe('OrderColumns with times', () => {
  it('names the due time in the zone of the restaurant instead of the receipt', () => {
    columns([order('0411', { due_at: '2026-11-04T20:15:00.000Z' })]);
    expect(within(rowOf('0411')).getByText(/bis 21:15/)).toBeTruthy();
    expect(within(rowOf('0411')).queryByText(/Eingang/)).toBeNull();
  });

  it('keeps the receipt for an order without a time', () => {
    columns([order('0411')]);
    expect(within(rowOf('0411')).getByText(/Eingang 18:30/)).toBeTruthy();
  });

  it('says it in words when an order is over the time', () => {
    columns([order('0411', { due_at: '2026-11-04T17:48:00.000Z' })]);
    expect(within(rowOf('0411')).getByText('12 Min über der Zeit')).toBeTruthy();
    expect(rowOf('0411').className).toContain('row--late');
  });

  it('shows no section for pre-orders while there are none', () => {
    columns([order('0411')]);
    expect(screen.queryByRole('heading', { name: 'Vorbestellungen' })).toBeNull();
  });

  describe('pre-orders', () => {
    const TODAY_SOON = order('0421', { is_preorder: true, due_at: IN_25 });
    const TODAY_LATER = order('0422', { is_preorder: true, due_at: IN_90 });
    const LATER = order('0423', {
      is_preorder: true,
      due_at: TOMORROW,
      business_date: '2026-11-05',
    });

    it('stand apart from the lanes, split into due today and later', () => {
      columns([TODAY_LATER, TODAY_SOON, LATER, order('0411')]);
      const section = screen.getByRole('region', { name: 'Vorbestellungen' });
      expect(within(section).getByRole('heading', { name: /Heute fällig/ })).toBeTruthy();
      expect(within(section).getByRole('heading', { name: /Später/ })).toBeTruthy();
      expect(within(section).getByText('0421')).toBeTruthy();
      const counter = screen.getByRole('region', { name: 'Abholung und Mitnehmen' });
      expect(within(counter).getByText('0411')).toBeTruthy();
      expect(within(counter).queryByText('0421')).toBeNull();
    });

    it('order by their time, soonest first', () => {
      columns([TODAY_LATER, TODAY_SOON]);
      const today = screen.getByRole('list', { name: /Heute fällig/ });
      const numbers = within(today)
        .getAllByRole('listitem')
        .map((row) => row.querySelector('.row__no')?.textContent);
      expect(numbers).toEqual(['0421', '0422']);
    });

    it('highlights one due soon with a symbol and a word, not only the colour (FA-05-T19)', () => {
      columns([TODAY_SOON]);
      const row = rowOf('0421');
      expect(row.className).toContain('row--soon');
      const soon = within(row).getByText(/in 25 Min fällig/);
      expect(soon.querySelector('svg')).not.toBeNull();
      expect(within(row).getByText('Vorbestellung')).toBeTruthy();
      expect(within(row).getByText(/bis 19:25|bis 20:25/)).toBeTruthy();
    });

    it('does not highlight one outside the window', () => {
      columns([TODAY_LATER]);
      expect(rowOf('0422').className).not.toContain('row--soon');
    });

    it('a pre-order for tomorrow stands under later with its day, never highlighted (FA-05-T20)', () => {
      const { onAdvance, onOpen } = columns([LATER]);
      const later = screen.getByRole('list', { name: /Später/ });
      const row = within(later).getByText('0423').closest('li');
      if (row === null) throw new Error('test setup: Zeile');
      expect(row.className).not.toContain('row--soon');
      expect(within(row).getByText(/Do 5\.11\. · bis 19:00/)).toBeTruthy();
      // Die nächste Handlung kommt erst an ihrem Tag: hier nur ansehen.
      expect(
        within(row).queryByRole('button', { name: /Abgeholt|Übergeben|Geliefert/ }),
      ).toBeNull();
      fireEvent.click(within(row).getByRole('button', { name: /^Ansehen/ }));
      expect(onOpen).toHaveBeenCalledOnce();
      expect(onAdvance).not.toHaveBeenCalled();
    });

    it('an unacknowledged pre-order of the AI stays in the acknowledge lane only', () => {
      columns([
        order('0431', { channel: 'voice', acknowledged: false, is_preorder: true, due_at: IN_90 }),
      ]);
      const ack = screen.getByRole('region', { name: 'Quittieren' });
      expect(within(ack).getByText('0431')).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Vorbestellungen' })).toBeNull();
    });
  });
});

describe('NowBar with times', () => {
  function bar(orders: readonly OpenOrderListItem[]) {
    const onTime = vi.fn();
    const onAdvance = vi.fn();
    render(
      <NowBar
        orders={orders}
        timezone={TZ}
        businessDay={DAY}
        clock={CLOCK}
        onOpen={vi.fn()}
        onAcknowledge={vi.fn()}
        onAdvance={onAdvance}
        onTime={onTime}
      />,
    );
    return { onTime, onAdvance };
  }

  const region = () => screen.getByRole('region', { name: 'Jetzt' });

  it('stays calm when nothing runs over and nothing is due soon', () => {
    bar([order('0411', { due_at: IN_90 })]);
    expect(within(region()).getByText(/Alles im Fluss/)).toBeTruthy();
  });

  it('shows the order over its time with a large due time that opens the time choice', () => {
    const { onTime } = bar([order('0411', { due_at: '2026-11-04T17:48:00.000Z' })]);
    expect(region().className).toContain('now--late');
    expect(within(region()).getByText('12 Min über der Zeit')).toBeTruthy();
    const clock = within(region()).getByRole('button', { name: /bis 18:48.*Abholzeit ändern/ });
    fireEvent.click(clock);
    expect(onTime).toHaveBeenCalledOnce();
  });

  it('calls the time of a delivery the delivery time', () => {
    bar([
      order('0411', {
        order_type: 'delivery',
        due_at: '2026-11-04T17:48:00.000Z',
        delivery_address: { street: 'Teststraße', house_number: '7', city_district: null },
      }),
    ]);
    expect(within(region()).getByRole('button', { name: /Lieferzeit ändern/ })).toBeTruthy();
  });

  it('offers the next step of the order', () => {
    const { onAdvance } = bar([order('0411', { due_at: '2026-11-04T17:48:00.000Z' })]);
    fireEvent.click(within(region()).getByRole('button', { name: /Abgeholt/ }));
    expect(onAdvance).toHaveBeenCalledOnce();
  });

  it('shows a pre-order due soon without a time choice: the time is the requested time', () => {
    const { onTime } = bar([order('0421', { is_preorder: true, due_at: IN_25 })]);
    expect(region().className).toContain('now--pre');
    expect(within(region()).getByText(/Vorbestellung · in 25 Min fällig/)).toBeTruthy();
    expect(within(region()).getByText(/bis/).closest('.now__fixed')).not.toBeNull();
    expect(within(region()).queryByRole('button', { name: /ändern/ })).toBeNull();
    expect(onTime).not.toHaveBeenCalled();
  });

  it('puts an order over its time before a pre-order due soon', () => {
    bar([
      order('0421', { is_preorder: true, due_at: IN_25 }),
      order('0411', { due_at: '2026-11-04T17:48:00.000Z' }),
    ]);
    expect(within(region()).getByText(/^0411 ·/)).toBeTruthy();
    expect(region().className).toContain('now--late');
    expect(within(region()).getByText(/Vorbestellung 0421 bald fällig/)).toBeTruthy();
  });

  it('puts what waits to be acknowledged before anything else', () => {
    bar([
      order('0411', { due_at: '2026-11-04T17:48:00.000Z' }),
      order('0431', { channel: 'voice', acknowledged: false }),
    ]);
    expect(region().className).toContain('now--ack');
    expect(within(region()).getByText(/^0431 ·/)).toBeTruthy();
  });
});
