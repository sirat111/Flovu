import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
    due_at: null,
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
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

describe('Spalten: Reihenfolge wie im Prototyp', () => {
  function renderAll() {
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
  }

  it('steht in Quell- und damit Tastatur-Reihenfolge: Quittieren, Abholung und Mitnehmen, Lieferungen', () => {
    renderAll();

    const titles = screen
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent);
    expect(titles).toEqual(['Quittieren', 'Abholung und Mitnehmen', 'Lieferungen']);
  });

  it('trägt im Kopf jeder Spalte ein Symbol, das Vorleser nicht hören', () => {
    renderAll();

    for (const title of [/^Quittieren/, /^Abholung und Mitnehmen/, /^Lieferungen/]) {
      const lane = screen.getByRole('region', { name: title });
      const icon = lane.querySelector('.lane__head svg');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
      expect(icon?.getAttribute('stroke')).toBe('currentColor');
    }
  });
});

describe('Zeile: weniger Text', () => {
  function renderOne(fields: Partial<OpenOrderListItem>) {
    render(
      <OrderColumns
        orders={[order(fields)]}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={() => undefined}
        onAdvance={() => undefined}
        onAcknowledge={() => undefined}
      />,
    );
  }

  function subOf(orderNumber: string): HTMLElement {
    const button = screen.getByRole('button', { name: `Bestellung ${orderNumber} öffnen` });
    const sub = button.closest('li')?.querySelector<HTMLElement>('.row__sub');
    if (sub === null || sub === undefined) throw new Error(`no sub line for ${orderNumber}`);
    return sub;
  }

  // Was am Bildschirm steht: ohne die Texte nur für Vorleser.
  function visibleText(element: HTMLElement): string {
    const copy = element.cloneNode(true);
    if (!(copy instanceof HTMLElement)) throw new Error('not an element');
    copy.querySelectorAll('.visually-hidden').forEach((hidden) => hidden.remove());
    return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  it('nennt bei einer Lücke in der Adresse „Adresse nachtragen“ in der Zeile, als Text', () => {
    renderOne({
      delivery_address_pending: true,
      delivery_address: { street: null, house_number: null, city_district: 'Altdorf (erfunden)' },
    });

    expect(visibleText(subOf('0600'))).toBe('Eingang 18:05 · Adresse nachtragen');
    expect(subOf('0600').querySelector('.warn-note')?.textContent).toBe('Adresse nachtragen');
  });

  it('nennt ohne Lücke keine Kennzeichnung', () => {
    renderOne({ delivery_address_pending: false });

    expect(subOf('0600').textContent).not.toContain('Adresse nachtragen');
  });

  it('nennt in „Lieferungen“ nur den Eingang: die Art steckt in der Spalte, kein Kanal', () => {
    renderOne({ order_type: 'delivery', channel: 'manual' });

    expect(visibleText(subOf('0600'))).toBe('Eingang 18:05');
    expect(subOf('0600').textContent).not.toMatch(/Lieferung|Von Hand/);
  });

  it('nennt auch bei einer quittierten KI-Bestellung keinen Kanal in der Zeile', () => {
    renderOne({ order_type: 'delivery', channel: 'voice', acknowledged: true });

    expect(visibleText(subOf('0600'))).toBe('Eingang 18:05');
  });

  it.each([
    ['pickup', 'Abholung · Eingang 18:05'],
    ['takeaway', 'Mitnehmen · Eingang 18:05'],
  ] as const)(
    'nennt in „Abholung und Mitnehmen“ die Art, denn dort unterscheidet sie sich (%s)',
    (orderType, expected) => {
      renderOne({ order_type: orderType, delivery_address: null });

      expect(visibleText(subOf('0600'))).toBe(expected);
    },
  );

  it('zeigt in „Quittieren“ „KI“ als Wort, die Bestellart nur für Vorleser', () => {
    renderOne({ order_type: 'delivery', channel: 'voice', acknowledged: false });

    const sub = subOf('0600');
    expect(visibleText(sub)).toBe('KI · Eingang 18:05');
    expect(sub.querySelector('.is-ack')?.textContent).toContain('KI');
    expect(sub.querySelector('.visually-hidden')?.textContent).toContain('Lieferung');
  });

  // Die Website ist ein eigener Kanal (ADR 0081 Punkt 1) und wird wie die KI als Wort genannt.
  it('zeigt in „Quittieren“ „Website“ als Wort, die Bestellart nur für Vorleser', () => {
    renderOne({ order_type: 'delivery', channel: 'website', acknowledged: false });

    const sub = subOf('0600');
    expect(visibleText(sub)).toBe('Website · Eingang 18:05');
    expect(sub.querySelector('.is-ack')?.textContent).toBe('Website · ');
    expect(sub.querySelector('.visually-hidden')?.textContent).toContain('Lieferung');
  });

  it('nennt ohne KI in „Quittieren“ keinen Kanal und behauptet kein „KI“', () => {
    renderOne({
      order_type: 'pickup',
      channel: 'manual',
      acknowledged: false,
      delivery_address: null,
    });

    expect(visibleText(subOf('0600'))).toBe('Eingang 18:05');
    expect(subOf('0600').querySelector('.visually-hidden')?.textContent).toContain('Abholung');
  });

  it('wiederholt „Noch nicht quittiert“ nicht: die Spalte und der Knopf sagen es', () => {
    renderOne({ channel: 'voice', acknowledged: false });

    expect(subOf('0600').textContent).not.toMatch(/nicht quittiert/i);
    expect(screen.getByRole('button', { name: /^Quittieren/ })).toBeDefined();
  });

  it('behält die Marke „Vortag“ als Wort', () => {
    renderOne({ business_date: '2026-10-05' });

    expect(visibleText(subOf('0600'))).toBe('Eingang 18:05 · Vortag');
  });

  it('nennt den Ortsteil in der Adresszeile, wenn der Server ihn liefert, sonst nur die Straße', () => {
    render(
      <OrderColumns
        orders={[
          order({
            id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000611',
            order_number: '0611',
            delivery_address: {
              street: 'Musterweg',
              house_number: '12',
              city_district: 'Altdorf (erfunden)',
            },
          }),
          order({ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000612', order_number: '0612' }),
        ]}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={() => undefined}
        onAdvance={() => undefined}
        onAcknowledge={() => undefined}
      />,
    );

    const addressOf = (orderNumber: string) =>
      screen
        .getByRole('button', { name: `Bestellung ${orderNumber} öffnen` })
        .closest('li')
        ?.querySelector('.row__addr')?.textContent;
    expect(addressOf('0611')).toBe('Musterweg 12, Altdorf (erfunden)');
    expect(addressOf('0612')).toBe('Musterweg 12');
  });
});

describe('Zeile: Lieferung mit Lücke in der Adresse', () => {
  it.each([
    {
      title: 'nur den Ortsteil',
      address: { street: null, house_number: null, city_district: 'Altdorf (erfunden)' },
      expected: 'Altdorf (erfunden)',
    },
    {
      title: 'nur die Straße',
      address: { street: 'Musterweg', house_number: null, city_district: null },
      expected: 'Musterweg',
    },
    {
      title: '„ohne Adresse“',
      address: { street: null, house_number: null, city_district: null },
      expected: 'ohne Adresse',
    },
  ])('nennt $title und nie „null“', ({ address, expected }) => {
    const { container } = render(
      <OrderColumns
        orders={[order({ delivery_address: address, delivery_address_pending: true })]}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={() => undefined}
        onAdvance={() => undefined}
        onAcknowledge={() => undefined}
      />,
    );

    expect(container.querySelector('.row__addr')?.textContent).toBe(expected);
    expect(container.textContent ?? '').not.toMatch(/null|undefined/);
  });
});

describe('Zeile: offener Pflicht-Hinweis', () => {
  function renderFlagged(fields: Partial<OpenOrderListItem>) {
    const onOpen = vi.fn();
    render(
      <OrderColumns
        orders={[order(fields)]}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={onOpen}
        onAdvance={() => undefined}
        onAcknowledge={() => undefined}
      />,
    );
    return onOpen;
  }

  it('zeigt „Fahrer-Bon prüfen“ als Text mit Warnzeichen, nicht nur als Farbe', () => {
    renderFlagged({ reprint_notice_open: true });

    const mark = screen.getByText('Fahrer-Bon prüfen');
    expect(mark.closest('.warn-note')).not.toBeNull();
    const icon = mark.closest('.warn-note')?.querySelector('svg');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });

  it('nennt den Hinweis im Namen der Zeile, und ein Tipp öffnet das Detail', () => {
    const onOpen = renderFlagged({ reprint_notice_open: true });

    const open = screen.getByRole('button', { name: 'Bestellung 0600 öffnen, Fahrer-Bon prüfen' });
    fireEvent.click(open);

    expect(onOpen).toHaveBeenCalledWith('0f0f0f0f-0f0f-4f0f-8f0f-000000000600', '0600', open);
  });

  it('Vorleser hören den Hinweis einmal, im Namen der Zeile: Das sichtbare Zeichen ist für sie verborgen', () => {
    renderFlagged({ reprint_notice_open: true });

    expect(screen.getByText('Fahrer-Bon prüfen').closest('[aria-hidden="true"]')).not.toBeNull();
    expect(
      screen.getByRole('button', { name: 'Bestellung 0600 öffnen, Fahrer-Bon prüfen' }),
    ).toBeTruthy();
  });

  it('ohne offenen Hinweis steht nichts davon da', () => {
    renderFlagged({});

    expect(screen.queryByText('Fahrer-Bon prüfen')).toBeNull();
    expect(screen.getByRole('button', { name: 'Bestellung 0600 öffnen' })).toBeTruthy();
  });
});

describe('Zeile: ohne Quittieren gedruckt', () => {
  function renderOne(fields: Partial<OpenOrderListItem>) {
    const onAcknowledge = vi.fn();
    render(
      <OrderColumns
        orders={[order({ channel: 'voice', ...fields })]}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={() => undefined}
        onAdvance={() => undefined}
        onAcknowledge={onAcknowledge}
      />,
    );
    return onAcknowledge;
  }

  it('sagt in „Quittieren“ als Text, dass der Bon schon gedruckt ist', () => {
    renderOne({ acknowledged: false, printed_unacknowledged: true });

    const lane = screen.getByRole('region', { name: /^Quittieren/ });
    const mark = within(lane).getByText('unquittiert gedruckt');
    expect(mark.closest('.row__sub')).not.toBeNull();
    expect(mark.closest('.visually-hidden')).toBeNull();
    // Der Knopf, der die Bestellung öffnet, nennt es schon: Vorgelesen wird es nur einmal.
    expect(mark.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('nennt es auch im Namen des Knopfs, der die Bestellung öffnet, neben „Adresse nachtragen“ in der Zeile', () => {
    renderOne({
      acknowledged: false,
      printed_unacknowledged: true,
      delivery_address_pending: true,
    });

    expect(
      screen.getByRole('button', { name: 'Bestellung 0600 öffnen, unquittiert gedruckt' }),
    ).toBeDefined();
    expect(screen.getByText('Adresse nachtragen')).toBeDefined();
  });

  it('lässt den Knopf „Quittieren“ stehen, ein Tipp quittiert', () => {
    const onAcknowledge = renderOne({ acknowledged: false, printed_unacknowledged: true });
    expect(screen.getByText('unquittiert gedruckt')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /^Quittieren/ }));

    expect(onAcknowledge).toHaveBeenCalledWith('0f0f0f0f-0f0f-4f0f-8f0f-000000000600', '0600');
  });

  it.each([
    ['nach dem Quittieren', { acknowledged: true, printed_unacknowledged: true }],
    ['solange nichts gedruckt ist', { acknowledged: false }],
  ] as const)('sagt es nicht %s', (_label, fields) => {
    renderOne(fields);

    expect(screen.queryByText(/unquittiert gedruckt/)).toBeNull();
  });
});

describe('OrderColumns: Hinweise zu einer Bestellung am Telefon', () => {
  function show(overrides: Partial<OpenOrderListItem>): void {
    render(
      <OrderColumns
        orders={[order({ channel: 'voice', ...overrides })]}
        timezone="Europe/Berlin"
        businessDay={BUSINESS_DAY}
        onOpen={vi.fn()}
        onAdvance={vi.fn()}
        onAcknowledge={vi.fn()}
      />,
    );
  }

  it.each([false, true])(
    'sagt in der Zeile, dass niemand den Gast zurückrufen kann (quittiert: %s)',
    (acknowledged) => {
      show({ acknowledged, without_phone: true });

      expect(screen.getByText('ohne Rufnummer').closest('.row__sub')).not.toBeNull();
    },
  );

  // Auch die Website-Bestellung hat niemand vom Personal angenommen (ADR 0081 Punkt 1).
  it('sagt es auch bei einer Website-Bestellung ohne Rufnummer', () => {
    show({ channel: 'website', acknowledged: false, without_phone: true });

    expect(screen.getByText('ohne Rufnummer').closest('.row__sub')).not.toBeNull();
  });

  it('lässt eine Lieferung von Hand ohne Rufnummer, wie sie ist', () => {
    show({ channel: 'manual', without_phone: true });

    expect(screen.queryByText('ohne Rufnummer')).toBeNull();
  });

  it.each([false, true])(
    'nennt die Bestellung, der diese womöglich gleicht (quittiert: %s)',
    (acknowledged) => {
      show({ acknowledged, possible_duplicate_of: '0598' });

      const mark = screen.getByText('vielleicht doppelt, wie 0598');
      expect(mark.closest('.row__sub')).not.toBeNull();
      expect(mark.closest('[aria-hidden="true"]')).toBeNull();
    },
  );

  // Den zweiten Anruf nimmt oft ein Mensch an, während die erste Bestellung von der KI kommt.
  it('nennt sie auch, wenn die zweite von Hand aufgenommen wurde', () => {
    show({ channel: 'manual', possible_duplicate_of: '0598' });

    expect(screen.getByText('vielleicht doppelt, wie 0598')).not.toBeNull();
  });
});
