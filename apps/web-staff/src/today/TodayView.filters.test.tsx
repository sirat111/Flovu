import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  DayOrdersResponseSchema,
  OrderStatusSchema,
  type DayOrderListItem,
  type OrderStatus,
  type OrderType,
} from '@fluvo/schemas';
import type { DayOrdersApi, ListDayOrdersResult } from '../api/orders';
import { TodayView } from './TodayView';

// Filter der Seite „Heute" (Prototyp annahme-heute): Anzahlen als Filter-Knöpfe (Alle · Offen ·
// Erledigt · Storniert · Nicht abgeholt oder zugestellt) und die Bestellart (Alle · Lieferung · Abholung
// · Mitnehmen). Jeder Knopf sagt mit `aria-pressed`, ob er gewählt ist; die Anzahl steht im
// zugänglichen Namen, in der Einzahl korrekt. Nach jedem Wechsel sagt eine Live-Region die Trefferzahl
// an. Die Anzahlen folgen der gewählten Bestellart. Erfundene Testdaten.

const TODAY = '2026-10-06';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0a1a0a1a-0a1a-4a1a-8a1a-${String(idCounter).padStart(12, '0')}`;
}

function endOf(status: OrderStatus): Pick<DayOrderListItem, 'ended_at' | 'reason_code'> {
  if (status === 'received') return { ended_at: null, reason_code: null };
  const ended_at = '2026-10-06T17:00:00.000Z';
  if (status === 'cancelled') return { ended_at, reason_code: 'kunde_abgesagt' };
  if (status === 'ended_unpaid') return { ended_at, reason_code: 'nicht_abgeholt' };
  return { ended_at, reason_code: null };
}

function order(
  orderNumber: string,
  status: OrderStatus,
  orderType: OrderType = 'pickup',
): DayOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: orderType,
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: TODAY,
    received_at: '2026-10-06T16:00:00.000Z',
    due_at: null,
    contact_name: `Kunde ${orderNumber} (erfunden)`,
    total_cents: 1000,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address:
      orderType === 'delivery'
        ? { street: 'Musterweg', house_number: orderNumber, city_district: null }
        : null,
    status,
    ...endOf(status),
  };
}

// Neueste zuerst. Lieferung: 3006 offen, 3004 geliefert. Abholung: 3005 storniert, 3002 nicht
// abgeholt. Mitnehmen: 3003 übergeben, 3001 offen.
const ORDERS = [
  order('3006', 'received', 'delivery'),
  order('3005', 'cancelled', 'pickup'),
  order('3004', 'delivered', 'delivery'),
  order('3003', 'handed_over', 'takeaway'),
  order('3002', 'ended_unpaid', 'pickup'),
  order('3001', 'received', 'takeaway'),
];

function dayList(orders: readonly DayOrderListItem[]): ListDayOrdersResult {
  const list = DayOrdersResponseSchema.parse({
    orders: [...orders],
    incomplete: [],
    truncated: false,
    business_date: TODAY,
  });
  return { status: 'ok', list };
}

function apiAnswering(answer: ListDayOrdersResult): DayOrdersApi {
  return {
    async listDayOrders() {
      return answer;
    },
  };
}

async function renderToday(orders: readonly DayOrderListItem[]): Promise<void> {
  render(
    <TodayView
      api={apiAnswering(dayList(orders))}
      timezone="Europe/Berlin"
      onSessionExpired={() => undefined}
    />,
  );
  if (orders.length > 0) await screen.findByRole('table');
  else await screen.findByText(/Noch keine Bestellung heute/);
}

function statusGroup(): HTMLElement {
  return screen.getByRole('group', { name: 'Nach Stand filtern' });
}

function typeGroup(): HTMLElement {
  return screen.getByRole('group', { name: 'Bestellart' });
}

const STATUS_LABELS = [
  'Alle',
  'Offen',
  'Erledigt',
  'Storniert',
  'Nicht abgeholt oder zugestellt',
] as const;

function statusButton(label: string): HTMLElement {
  return within(statusGroup()).getByRole('button', { name: new RegExp(`^${label}, `) });
}

function typeButton(label: string): HTMLElement {
  return within(typeGroup()).getByRole('button', { name: label });
}

function shownNumbers(): string[] {
  const tbl = screen.queryByRole('table');
  if (tbl === null) return [];
  return within(tbl)
    .getAllByRole('rowheader')
    .map((th) => (th.textContent ?? '').trim().slice(0, 4));
}

// Texte aller Live-Regionen (role="status" oder aria-live).
function liveTexts(): string[] {
  return Array.from(document.querySelectorAll('[role="status"], [aria-live]')).map((el) =>
    (el.textContent ?? '').trim(),
  );
}

describe('TodayView: Filter nach Stand', () => {
  it('zeigt fünf Knöpfe mit Anzahl im zugänglichen Namen, Einzahl korrekt', async () => {
    await renderToday(ORDERS);
    expect(
      within(statusGroup()).getByRole('button', { name: 'Alle, 6 Bestellungen' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Offen, 2 Bestellungen' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Erledigt, 2 Bestellungen' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Storniert, 1 Bestellung' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', {
        name: 'Nicht abgeholt oder zugestellt, 1 Bestellung',
      }),
    ).toBeDefined();
    expect(within(statusGroup()).getAllByRole('button')).toHaveLength(5);
  });

  it('ordnet die Knöpfe Alle, Offen, Erledigt, Storniert, Nicht abgeholt oder zugestellt', async () => {
    await renderToday(ORDERS);
    const buttons = within(statusGroup()).getAllByRole('button');
    STATUS_LABELS.forEach((label, index) => {
      expect(statusButton(label), label).toBe(buttons[index]);
    });
  });

  it('nennt eine Anzahl null „0 Bestellungen"', async () => {
    await renderToday([order('3010', 'received')]);
    expect(
      within(statusGroup()).getByRole('button', { name: 'Storniert, 0 Bestellungen' }),
    ).toBeDefined();
  });

  it('wählt anfangs „Alle" (aria-pressed) und zeigt alle Bestellungen', async () => {
    await renderToday(ORDERS);
    expect(statusButton('Alle').getAttribute('aria-pressed')).toBe('true');
    for (const label of ['Offen', 'Erledigt', 'Storniert', 'Nicht abgeholt oder zugestellt']) {
      expect(statusButton(label).getAttribute('aria-pressed'), label).toBe('false');
    }
    expect(shownNumbers()).toEqual(['3006', '3005', '3004', '3003', '3002', '3001']);
  });

  it('zeigt nach „Storniert" nur die stornierte Bestellung mit ihrem Grund', async () => {
    await renderToday(ORDERS);

    fireEvent.click(statusButton('Storniert'));

    expect(statusButton('Storniert').getAttribute('aria-pressed')).toBe('true');
    expect(statusButton('Alle').getAttribute('aria-pressed')).toBe('false');
    expect(shownNumbers()).toEqual(['3005']);
    expect(screen.getByRole('table', { name: '1 Bestellung · Storniert' })).toBeDefined();
    expect(screen.getByRole('table').textContent ?? '').toContain('Kunde hat abgesagt');
  });

  it('zeigt nach „Erledigt" geliefert und übergeben, nicht storniert oder nicht abgeholt', async () => {
    await renderToday(ORDERS);

    fireEvent.click(statusButton('Erledigt'));

    expect(shownNumbers()).toEqual(['3004', '3003']);
  });

  it('zeigt nach „Offen" nur offene und nach „Nicht abgeholt…" nur das Ende ohne Übergabe', async () => {
    await renderToday(ORDERS);

    fireEvent.click(statusButton('Offen'));
    expect(shownNumbers()).toEqual(['3006', '3001']);

    fireEvent.click(statusButton('Nicht abgeholt oder zugestellt'));
    expect(shownNumbers()).toEqual(['3002']);

    fireEvent.click(statusButton('Alle'));
    expect(shownNumbers()).toHaveLength(6);
  });

  it('sagt nach dem Wechsel die Trefferzahl an (Einzahl und Mehrzahl)', async () => {
    await renderToday(ORDERS);

    fireEvent.click(statusButton('Storniert'));
    await waitFor(() => expect(liveTexts()).toContain('1 Bestellung'));

    fireEvent.click(statusButton('Offen'));
    await waitFor(() => expect(liveTexts()).toContain('2 Bestellungen'));
  });

  it('zeigt bei leerem Filter einen Hinweis statt einer leeren Tabelle und sagt „0 Bestellungen" an', async () => {
    await renderToday([order('3010', 'received'), order('3011', 'delivered', 'delivery')]);

    fireEvent.click(statusButton('Storniert'));

    expect(screen.getByText('Keine Bestellung mit diesem Filter.')).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
    await waitFor(() => expect(liveTexts()).toContain('0 Bestellungen'));
    // Der Filter bleibt bedienbar, um zurückzukommen.
    fireEvent.click(statusButton('Alle'));
    expect(shownNumbers()).toEqual(['3010', '3011']);
  });
});

// Jeder Zustand des Schemas steht unter genau einem der vier Filter (nicht nur unter „Alle"). Kommt ein
// Zustand dazu, fehlt er hier, und der Test zeigt, dass die Seite ihn noch keinem Filter zuordnet.
const FILTER_LABEL_OF: Readonly<Record<OrderStatus, string>> = {
  received: 'Offen',
  delivered: 'Erledigt',
  handed_over: 'Erledigt',
  cancelled: 'Storniert',
  ended_unpaid: 'Nicht abgeholt oder zugestellt',
};

describe('TodayView: jeder Stand hat genau einen Filter', () => {
  for (const status of OrderStatusSchema.options) {
    it(`zählt ${status} unter genau einem Filter, nämlich „${FILTER_LABEL_OF[status]}"`, async () => {
      await renderToday([order('3020', status)]);
      const withOne = STATUS_LABELS.filter(
        (label) =>
          label !== 'Alle' &&
          within(statusGroup()).queryByRole('button', { name: `${label}, 1 Bestellung` }) !== null,
      );
      expect(withOne).toEqual([FILTER_LABEL_OF[status]]);

      fireEvent.click(statusButton(FILTER_LABEL_OF[status]));
      expect(shownNumbers()).toEqual(['3020']);
    });
  }
});

describe('TodayView: Filter nach Bestellart', () => {
  it('bietet Alle, Lieferung, Abholung und Mitnehmen an, anfangs „Alle"', async () => {
    await renderToday(ORDERS);
    const buttons = within(typeGroup()).getAllByRole('button');
    expect(buttons.map((b) => (b.textContent ?? '').trim())).toEqual([
      'Alle',
      'Lieferung',
      'Abholung',
      'Mitnehmen',
    ]);
    expect(typeButton('Alle Bestellarten').getAttribute('aria-pressed')).toBe('true');
    expect(typeButton('Lieferung').getAttribute('aria-pressed')).toBe('false');
  });

  it('zeigt nach „Lieferung" nur Lieferungen und markiert den Knopf', async () => {
    await renderToday(ORDERS);

    fireEvent.click(typeButton('Lieferung'));

    expect(typeButton('Lieferung').getAttribute('aria-pressed')).toBe('true');
    expect(typeButton('Alle Bestellarten').getAttribute('aria-pressed')).toBe('false');
    expect(shownNumbers()).toEqual(['3006', '3004']);
  });

  it('zeigt nach „Abholung" und „Mitnehmen" jeweils nur diese Art', async () => {
    await renderToday(ORDERS);

    fireEvent.click(typeButton('Abholung'));
    expect(shownNumbers()).toEqual(['3005', '3002']);

    fireEvent.click(typeButton('Mitnehmen'));
    expect(shownNumbers()).toEqual(['3003', '3001']);
  });

  it('lässt die Anzahlen der Stand-Filter der gewählten Art folgen', async () => {
    await renderToday(ORDERS);

    fireEvent.click(typeButton('Lieferung'));

    expect(
      within(statusGroup()).getByRole('button', { name: 'Alle, 2 Bestellungen' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Offen, 1 Bestellung' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Erledigt, 1 Bestellung' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Storniert, 0 Bestellungen' }),
    ).toBeDefined();
  });

  it('sagt nach dem Wechsel der Art die Trefferzahl an', async () => {
    await renderToday(ORDERS);

    fireEvent.click(typeButton('Mitnehmen'));

    await waitFor(() => expect(liveTexts()).toContain('2 Bestellungen'));
  });
});

describe('TodayView: Stand und Art zusammen', () => {
  it('kombiniert beide Filter und behält den anderen beim Wechsel', async () => {
    await renderToday(ORDERS);

    fireEvent.click(statusButton('Erledigt'));
    fireEvent.click(typeButton('Lieferung'));
    expect(shownNumbers()).toEqual(['3004']);
    expect(statusButton('Erledigt').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(typeButton('Alle Bestellarten'));
    expect(shownNumbers()).toEqual(['3004', '3003']);

    fireEvent.click(statusButton('Offen'));
    fireEvent.click(typeButton('Mitnehmen'));
    expect(shownNumbers()).toEqual(['3001']);
  });

  it('zeigt „Keine Bestellung mit diesem Filter." auch, wenn erst die Kombination leer ist', async () => {
    await renderToday(ORDERS);

    fireEvent.click(statusButton('Storniert'));
    fireEvent.click(typeButton('Lieferung'));

    expect(screen.getByText('Keine Bestellung mit diesem Filter.')).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('TodayView: Wahl nicht nur über Farbe', () => {
  it('zeigt am gewählten Knopf ein Häkchen, an den anderen nicht', async () => {
    await renderToday(ORDERS);

    fireEvent.click(statusButton('Storniert'));
    fireEvent.click(typeButton('Lieferung'));

    // Das Häkchen ist die eine Zeichnung, die am gewählten Knopf steht und sonst nirgends.
    const tick = statusButton('Storniert').querySelector('svg')?.innerHTML;
    expect(tick).toContain('M5 12.5l4.5 4.5L19 7');
    expect(statusButton('Alle').querySelector('svg')?.innerHTML).not.toBe(tick);
    expect(typeButton('Lieferung').querySelector('svg')?.innerHTML).toBe(tick);
    expect(typeButton('Alle Bestellarten').querySelector('svg')?.innerHTML).not.toBe(tick);
  });

  it('nennt die gewählten Filter in der Überschrift der Tabelle, „Alle" nicht', async () => {
    await renderToday(ORDERS);
    expect(screen.getByRole('table', { name: '6 Bestellungen, neueste zuerst' })).toBeDefined();

    fireEvent.click(statusButton('Erledigt'));
    fireEvent.click(typeButton('Lieferung'));

    expect(
      screen.getByRole('table', { name: '1 Bestellung · Erledigt · Lieferung' }),
    ).toBeDefined();
  });

  it('nennt den „Alle"-Knopf der Bestellart „Alle Bestellarten"', async () => {
    await renderToday(ORDERS);
    expect(within(typeGroup()).getAllByRole('button', { name: /^Alle/ })).toHaveLength(1);
    expect(typeButton('Alle Bestellarten').textContent?.trim()).toBe('Alle');
  });
});

describe('TodayView: Symbole an Filtern und Bestellart', () => {
  function symbolsOf(button: HTMLElement): readonly Element[] {
    return [...button.querySelectorAll('svg')];
  }

  const STATUS = ['Alle', 'Offen', 'Erledigt', 'Storniert', 'Nicht abgeholt oder zugestellt'];
  const TYPES = ['Alle', 'Lieferung', 'Abholung', 'Mitnehmen'];

  async function groups() {
    await renderToday(ORDERS);
    return { status: within(statusGroup()), types: within(typeGroup()) };
  }

  it.each(STATUS)('trägt am Stand-Filter „%s“ ein Symbol neben dem Wort', async (word) => {
    const { status } = await groups();
    const button = status.getByRole('button', { name: new RegExp(`^${word}, `) });

    expect(symbolsOf(button)).toHaveLength(1);
    expect(symbolsOf(button)[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(symbolsOf(button)[0]?.getAttribute('stroke')).toBe('currentColor');
    expect(button.textContent).toContain(word);
  });

  it.each(TYPES)('trägt an der Bestellart „%s“ ein Symbol neben dem Wort', async (word) => {
    const { types } = await groups();
    const button = types.getByRole('button', { name: new RegExp(`^${word}`) });

    expect(symbolsOf(button)).toHaveLength(1);
    expect(symbolsOf(button)[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(symbolsOf(button)[0]?.getAttribute('stroke')).toBe('currentColor');
    expect(button.textContent).toContain(word);
  });

  it('gibt jedem Stand-Filter ein eigenes Symbol', async () => {
    const { status } = await groups();
    const drawings = STATUS.map((word) => {
      const button = status.getByRole('button', { name: new RegExp(`^${word}, `) });
      return button.querySelector('svg')?.innerHTML;
    });

    expect(new Set(drawings).size).toBe(STATUS.length);
  });

  it('zeigt am gewählten Knopf das Häkchen an der Stelle des Symbols, nicht daneben', async () => {
    const { status } = await groups();
    const open = status.getByRole('button', { name: /^Offen, / });
    const before = open.querySelector('svg')?.innerHTML;

    fireEvent.click(open);

    const chosen = status.getByRole('button', { name: /^Offen, / });
    expect(chosen.getAttribute('aria-pressed')).toBe('true');
    expect(symbolsOf(chosen)).toHaveLength(1);
    expect(chosen.querySelector('svg')?.innerHTML).not.toBe(before);
  });

  it('nimmt das Häkchen nicht als Zeichen für „Erledigt“: ungewählt sehen sie verschieden aus', async () => {
    const { status } = await groups();
    const done = status.getByRole('button', { name: /^Erledigt, / });
    const ticked = status.getByRole('button', { name: /^Alle, / });

    expect(ticked.getAttribute('aria-pressed')).toBe('true');
    expect(done.querySelector('svg')?.innerHTML).not.toBe(ticked.querySelector('svg')?.innerHTML);
  });

  it('kürzt die Überschrift der Tabelle mit Filter: die Sortierung steht nur ohne Filter', async () => {
    const { status } = await groups();
    expect(screen.getByRole('table', { name: /, neueste zuerst$/ })).toBeDefined();

    fireEvent.click(status.getByRole('button', { name: /^Offen, / }));

    const table = screen.getByRole('table');
    expect(table.querySelector('caption')?.textContent).toMatch(/· Offen$/);
  });
});
