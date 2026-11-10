import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  DayOrdersResponseSchema,
  type DayOrderListItem,
  type DayOrdersResponse,
} from '@fluvo/schemas';
import type { DayOrdersApi, ListDayOrdersResult } from '../api/orders';
import { TodayView } from './TodayView';

// Seite „Heute" (Prototyp annahme-heute): alle Bestellungen des Geschäftstags, auch erledigte, als
// Tabelle Nr. · Eingang · Art · Kunde · Stand · Summe, neueste zuerst in der Reihenfolge des Servers.
// Stand als Wort mit Zeit bzw. Grund, nie nur als Farbe. Name und Adresse auch bei beendeten
// Bestellungen (die Rückfrage braucht sie). Keine Tagessumme für die Annahme (ADR 0033): Beträge nur je
// Zeile. Der Kopf nennt den Geschäftstag der Antwort, nicht den der Sitzung. Alle Werte vom Server, die
// Ansicht formatiert nur. Erfundene Testdaten.

const TODAY = '2026-10-06'; // ein Dienstag
const TIMEZONE = 'Europe/Berlin';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0c0c0c0c-0c0c-4c0c-8c0c-${String(idCounter).padStart(12, '0')}`;
}

function base(orderNumber: string): DayOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: TODAY,
    received_at: '2026-10-06T14:00:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    status: 'received',
    ended_at: null,
    reason_code: null,
  };
}

// Neueste zuerst, wie der Server sie schickt.
const OPEN_VOICE: DayOrderListItem = {
  ...base('2006'),
  order_type: 'delivery',
  channel: 'voice',
  acknowledged: false,
  received_at: '2026-10-06T16:05:00.000Z', // 18:05 Europe/Berlin
  due_at: null,
  contact_name: 'Erika Beispiel (erfunden)',
  total_cents: 2340,
  delivery_address: {
    street: 'Musterweg',
    house_number: '12',
    city_district: 'Beispielstadt-Mitte',
  },
};
const CANCELLED: DayOrderListItem = {
  ...base('2005'),
  received_at: '2026-10-06T15:40:00.000Z', // 17:40
  due_at: null,
  status: 'cancelled',
  ended_at: '2026-10-06T15:55:00.000Z', // 17:55
  reason_code: 'kunde_abgesagt',
};
const DELIVERED: DayOrderListItem = {
  ...base('2004'),
  order_type: 'delivery',
  received_at: '2026-10-06T15:10:00.000Z', // 17:10
  due_at: null,
  contact_name: 'Büro Probe (erfunden)',
  total_cents: 3190,
  delivery_address: { street: 'Probeweg', house_number: '3', city_district: null },
  status: 'delivered',
  ended_at: '2026-10-06T15:45:00.000Z', // 17:45
};
const HANDED_OVER_NO_NAME: DayOrderListItem = {
  ...base('2003'),
  order_type: 'takeaway',
  contact_name: null,
  received_at: '2026-10-06T14:30:00.000Z', // 16:30
  due_at: null,
  total_cents: 870,
  status: 'handed_over',
  ended_at: '2026-10-06T14:35:00.000Z', // 16:35
};
const UNPAID: DayOrderListItem = {
  ...base('2002'),
  contact_name: 'Abholung Schwund (erfunden)',
  received_at: '2026-10-06T14:00:00.000Z', // 16:00
  due_at: null,
  total_cents: 640,
  status: 'ended_unpaid',
  ended_at: '2026-10-06T15:30:00.000Z', // 17:30
  reason_code: 'nicht_abgeholt',
};
// Am Vortag angenommen, heute beendet.
const FROM_YESTERDAY: DayOrderListItem = {
  ...base('1999'),
  order_type: 'delivery',
  business_date: '2026-10-05',
  received_at: '2026-10-05T21:50:00.000Z', // 23:50 am Vortag
  due_at: null,
  contact_name: 'Spät Bestellt (erfunden)',
  total_cents: 1500,
  delivery_address: { street: 'Nachtweg', house_number: '9', city_district: null },
  status: 'delivered',
  ended_at: '2026-10-06T06:00:00.000Z', // 08:00
};

const ALL = [OPEN_VOICE, CANCELLED, DELIVERED, HANDED_OVER_NO_NAME, UNPAID, FROM_YESTERDAY];

function dayList(
  orders: readonly DayOrderListItem[],
  extra: Partial<DayOrdersResponse> = {},
): ListDayOrdersResult {
  const list: DayOrdersResponse = {
    orders: [...orders],
    incomplete: [],
    truncated: false,
    business_date: TODAY,
    ...extra,
  };
  // Die Testdaten müssen die Form haben, die der Server schicken darf.
  DayOrdersResponseSchema.parse(list);
  return { status: 'ok', list };
}

function apiAnswering(answer: ListDayOrdersResult): DayOrdersApi {
  return {
    async listDayOrders() {
      return answer;
    },
  };
}

async function renderToday(
  answer: ListDayOrdersResult,
  opts: { readonly timezone?: string } = {},
): Promise<HTMLElement> {
  const { container } = render(
    <TodayView
      api={apiAnswering(answer)}
      timezone={opts.timezone ?? TIMEZONE}
      onSessionExpired={() => undefined}
    />,
  );
  await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
  return container;
}

async function table(): Promise<HTMLElement> {
  return screen.findByRole('table');
}

function bodyRows(tbl: HTMLElement): HTMLElement[] {
  return within(tbl)
    .getAllByRole('row')
    .filter((row) => within(row).queryAllByRole('columnheader').length === 0);
}

function rowOf(tbl: HTMLElement, orderNumber: string): HTMLElement {
  const row = bodyRows(tbl).find((r) =>
    (within(r).getByRole('rowheader').textContent ?? '').includes(orderNumber),
  );
  if (row === undefined) throw new Error(`no row for ${orderNumber}`);
  return row;
}

// Zellen nach der Kopfzelle (Nr.): Eingang, Art, Kunde, Stand, Summe.
function cellsOf(tbl: HTMLElement, orderNumber: string) {
  const cells = within(rowOf(tbl, orderNumber)).getAllByRole('cell');
  const text = (i: number) => cells[i]?.textContent ?? '';
  return { time: text(0), type: text(1), customer: text(2), state: text(3), total: text(4) };
}

describe('TodayView: Tabelle', () => {
  it('hat die Spalten Nr., Eingang, Art, Kunde, Stand und Summe in dieser Reihenfolge', async () => {
    await renderToday(dayList(ALL));
    const headers = within(await table())
      .getAllByRole('columnheader')
      .map((th) => (th.textContent ?? '').trim());
    expect(headers).toEqual(['Nr.', 'Eingang', 'Art', 'Kunde', 'Stand', 'Summe']);
  });

  it('zeigt die Bestellungen in der Reihenfolge des Servers (neueste zuerst)', async () => {
    await renderToday(dayList(ALL));
    const numbers = bodyRows(await table()).map((row) =>
      (within(row).getByRole('rowheader').textContent ?? '').trim(),
    );
    expect(numbers.map((n) => n.slice(0, 4))).toEqual([
      '2006',
      '2005',
      '2004',
      '2003',
      '2002',
      '1999',
    ]);
  });

  it('nennt in der Überschrift der Tabelle die Anzahl und „neueste zuerst"', async () => {
    await renderToday(dayList(ALL));
    expect(screen.getByRole('table', { name: '6 Bestellungen, neueste zuerst' })).toBeDefined();
  });

  it('zeigt eine einzelne Bestellung in der Einzahl', async () => {
    await renderToday(dayList([CANCELLED]));
    expect(screen.getByRole('table', { name: '1 Bestellung, neueste zuerst' })).toBeDefined();
  });

  it('zeigt Eingang in der Zeitzone des Restaurants, Art, Name, Adresszeile und Summe einer Lieferung', async () => {
    await renderToday(dayList(ALL));
    const row = cellsOf(await table(), '2006');
    expect(row.time).toBe('18:05');
    expect(row.type).toMatch(/Lieferung/);
    expect(row.customer).toContain('Erika Beispiel (erfunden)');
    expect(row.customer).toContain('Musterweg 12, Beispielstadt-Mitte');
    expect(row.total).toMatch(/^23,40\s€$/);
  });

  it('nimmt die Zeitzone aus den Angaben, nicht aus dem Gerät', async () => {
    // 16:05 UTC ist in New York (Sommerzeit) 12:05.
    await renderToday(dayList(ALL), { timezone: 'America/New_York' });
    expect(cellsOf(await table(), '2006').time).toBe('12:05');
  });

  it('kennzeichnet eine KI-Bestellung in der Spalte Art mit „KI", eine von Hand nicht', async () => {
    await renderToday(dayList(ALL));
    const tbl = await table();
    expect(cellsOf(tbl, '2006').type).toMatch(/KI/);
    expect(cellsOf(tbl, '2005').type).toMatch(/Abholung/);
    expect(cellsOf(tbl, '2005').type).not.toMatch(/KI/);
    expect(cellsOf(tbl, '2003').type).toMatch(/Mitnehmen/);
  });

  it('zeigt bei Abholung keine Adresszeile, bei einer Lieferung ohne Ortsteil kein loses Komma', async () => {
    await renderToday(dayList(ALL));
    const tbl = await table();
    expect(cellsOf(tbl, '2005').customer).not.toMatch(/weg\b|straße/i);
    expect(cellsOf(tbl, '2004').customer).toContain('Probeweg 3');
    expect(cellsOf(tbl, '2004').customer).not.toContain('Probeweg 3,');
  });

  it('zeigt „Gast ohne Namen", wenn kein Name angegeben ist', async () => {
    await renderToday(dayList(ALL));
    expect(cellsOf(await table(), '2003').customer).toContain('Gast ohne Namen');
  });

  it('zeigt Name und Adresse auch bei beendeten und stornierten Bestellungen', async () => {
    await renderToday(dayList(ALL));
    const tbl = await table();
    expect(cellsOf(tbl, '2005').customer).toContain('Max Muster (erfunden)');
    expect(cellsOf(tbl, '2004').customer).toContain('Büro Probe (erfunden)');
    expect(cellsOf(tbl, '2002').customer).toContain('Abholung Schwund (erfunden)');
  });

  it('markiert eine Bestellung vom Vortag mit Text, die von heute nicht', async () => {
    await renderToday(dayList(ALL));
    const tbl = await table();
    expect(rowOf(tbl, '1999').textContent ?? '').toMatch(/Vortag/);
    for (const n of ['2006', '2005', '2004', '2003', '2002']) {
      expect(rowOf(tbl, n).textContent ?? '', n).not.toMatch(/Vortag/);
    }
  });

  it('misst „Vortag" am Geschäftstag der Antwort, nicht an einem anderen Tag', async () => {
    // Die Antwort gehört schon zum nächsten Tag: dann ist auch die Bestellung von „heute" vom Vortag.
    await renderToday(dayList([OPEN_VOICE], { business_date: '2026-10-07' }));
    expect(rowOf(await table(), '2006').textContent ?? '').toMatch(/Vortag/);
  });

  it('macht ohne Blatt-API keine Zeile antippbar (Nummer ist reiner Text)', async () => {
    await renderToday(dayList(ALL));
    const tbl = await table();
    expect(within(tbl).queryAllByRole('button')).toHaveLength(0);
    expect(within(tbl).queryAllByRole('link')).toHaveLength(0);
  });
});

describe('TodayView: Merkmal „Preis von Hand“ (ADR 0048 §7)', () => {
  const MANUAL: DayOrderListItem = { ...base('2010'), total_cents: 1250, manual_total: true };
  const PLAIN: DayOrderListItem = { ...base('2011'), total_cents: 1400 };

  function markIn(tbl: HTMLElement, orderNumber: string): HTMLElement {
    return within(rowOf(tbl, orderNumber)).getByText(/Preis von Hand/);
  }

  it('steht in der Spalte Summe neben dem einen Betrag', async () => {
    await renderToday(dayList([MANUAL, PLAIN]));
    const { total } = cellsOf(await table(), '2010');

    expect(total).toContain('Preis von Hand');
    expect(total.match(/\d+,\d{2}\s€/g)).toHaveLength(1);
    expect(total).toMatch(/12,50\s€/);
  });

  it('nennt in der ganzen Zeile keinen zweiten Betrag', async () => {
    await renderToday(dayList([MANUAL]));
    const tbl = await table();

    expect(markIn(tbl, '2010')).toBeDefined();
    expect((rowOf(tbl, '2010').textContent ?? '').match(/\d+,\d{2}\s€/g)).toHaveLength(1);
  });

  it('ist sichtbarer Text und für Vorleser nicht verborgen', async () => {
    await renderToday(dayList([MANUAL]));
    const tbl = await table();
    const mark = markIn(tbl, '2010');

    expect(mark.closest('.visually-hidden')).toBeNull();
    expect(mark.closest('[aria-hidden="true"]')).toBeNull();
    // Ein Name an der Zeile würde ihren Inhalt für Vorleser überdecken.
    expect(rowOf(tbl, '2010').hasAttribute('aria-label')).toBe(false);
  });

  it('markiert nur die Bestellung mit gesetztem Preis; die andere Summe bleibt der reine Betrag', async () => {
    await renderToday(dayList([MANUAL, PLAIN]));
    const tbl = await table();

    expect(markIn(tbl, '2010')).toBeDefined();
    expect(cellsOf(tbl, '2011').total).toMatch(/^14,00\s€$/);
    expect(rowOf(tbl, '2011').textContent ?? '').not.toContain('Preis von Hand');
  });

  it('ohne gesetzten Preis steht nirgends ein Merkmal', async () => {
    await renderToday(dayList(ALL));
    await table();

    expect(screen.queryByText(/Preis von Hand/)).toBeNull();
  });
});

describe('TodayView: Stand', () => {
  it('nennt eine offene Bestellung „Offen"', async () => {
    await renderToday(dayList(ALL));
    expect(cellsOf(await table(), '2006').state).toMatch(/^Offen/);
  });

  it('nennt geliefert und übergeben mit der Endzeit', async () => {
    await renderToday(dayList(ALL));
    const tbl = await table();
    expect(cellsOf(tbl, '2004').state).toMatch(/Geliefert/);
    expect(cellsOf(tbl, '2004').state).toContain('17:45');
    expect(cellsOf(tbl, '2003').state).toMatch(/Übergeben/);
    expect(cellsOf(tbl, '2003').state).toContain('16:35');
  });

  it('nennt ein Storno mit Endzeit und Grund als Text', async () => {
    await renderToday(dayList(ALL));
    const state = cellsOf(await table(), '2005').state;
    expect(state).toMatch(/Storniert/);
    expect(state).toContain('17:55');
    expect(state).toContain('Kunde hat abgesagt');
    expect(state).not.toContain('kunde_abgesagt');
  });

  it('nennt „nicht abgeholt" mit dem Grund als Wort und der Endzeit', async () => {
    await renderToday(dayList(ALL));
    const state = cellsOf(await table(), '2002').state;
    expect(state).toMatch(/Nicht abgeholt/);
    expect(state).toContain('17:30');
    expect(state).not.toContain('nicht_abgeholt');
  });

  it('nennt „nicht zustellbar" mit seinem Grund', async () => {
    await renderToday(
      dayList([
        {
          ...UNPAID,
          order_type: 'delivery',
          delivery_address: DELIVERED.delivery_address,
          reason_code: 'nicht_zustellbar',
        },
      ]),
    );
    expect(cellsOf(await table(), '2002').state).toMatch(/Nicht zustellbar/);
  });

  it('nennt ein Ende ohne Übergabe mit Grund „Sonstiges" als „Beendet ohne Übergabe"', async () => {
    await renderToday(dayList([{ ...UNPAID, reason_code: 'sonstiges' }]));
    const state = cellsOf(await table(), '2002').state;
    expect(state).toMatch(/Beendet ohne Übergabe/);
    expect(state).toContain('17:30');
  });

  it('zeigt die Endzeit in der Zeitzone des Restaurants', async () => {
    // 15:45 UTC ist in New York (Sommerzeit) 11:45.
    await renderToday(dayList(ALL), { timezone: 'America/New_York' });
    expect(cellsOf(await table(), '2004').state).toContain('11:45');
  });
});

describe('TodayView: kein Gesamtbetrag', () => {
  it('zeigt Beträge nur je Zeile, nie eine Summe über die Zeilen', async () => {
    const container = await renderToday(dayList(ALL));
    await table();
    const text = container.textContent ?? '';
    // 23,40 + 12,50 + 31,90 + 8,70 + 6,40 + 15,00 = 97,90; nur heute angelegt: 82,90.
    expect(text).not.toMatch(/97,90/);
    expect(text).not.toMatch(/82,90/);
    expect(text).not.toMatch(/Gesamt|Umsatz|Tagessumme|Summe heute/i);
    // Genau ein Betrag je Zeile.
    expect(text.match(/\d+,\d{2}\s€/g) ?? []).toHaveLength(ALL.length);
  });
});

describe('TodayView: Kopf und Hinweise', () => {
  it('hat genau eine Hauptüberschrift „Bestellungen heute"', async () => {
    await renderToday(dayList(ALL));
    expect(
      screen.getAllByRole('heading', { level: 1 }).map((h) => (h.textContent ?? '').trim()),
    ).toEqual(['Bestellungen heute']);
  });

  it('nennt den Geschäftstag der Antwort im Format der Übersicht, ohne „Geschäftstag seit"', async () => {
    const container = await renderToday(dayList(ALL, { business_date: '2026-10-07' }));
    await table();
    const text = container.textContent ?? '';
    expect(text).toMatch(/Mi\.?,?\s*7\.10\./);
    expect(text).not.toMatch(/6\.10\./);
    expect(text).not.toMatch(/Geschäftstag seit/);
  });

  it('nennt eine unvollständige Bestellung ohne Nummer, nicht in der Tabelle, und sagt, wer sich kümmert', async () => {
    await renderToday(
      dayList(ALL, {
        incomplete: [
          {
            id: nextId(),
            order_number: '2050',
            business_date: TODAY,
            problem: 'delivery_without_address',
          },
        ],
      }),
    );
    const numbers = bodyRows(await table()).map(
      (r) => within(r).getByRole('rowheader').textContent ?? '',
    );
    expect(numbers.some((n) => n.includes('2050'))).toBe(false);
    expect(
      screen.getByText('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeDefined();
    expect(document.body.textContent ?? '').not.toContain('2050');
  });

  it('zeigt bei gekürzter Liste einen Hinweis', async () => {
    await renderToday(dayList(ALL, { truncated: true }));
    expect(await screen.findByText(/Liste gekürzt/)).toBeDefined();
  });

  it('zeigt ohne Kürzung und ohne unvollständige Bestellung keinen Hinweis', async () => {
    const container = await renderToday(dayList(ALL));
    await table();
    expect(container.textContent ?? '').not.toMatch(/Liste gekürzt|angezeigt werden/);
  });

  it('zeigt beide Hinweise auch an einem Tag ohne vollständige Bestellung', async () => {
    await renderToday(
      dayList([], {
        truncated: true,
        incomplete: [
          { id: nextId(), order_number: '2051', business_date: TODAY, problem: 'invalid_list_row' },
        ],
      }),
    );
    expect(await screen.findByText(/Liste gekürzt/)).toBeDefined();
    expect(
      screen.getByText('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeDefined();
    expect(document.body.textContent ?? '').not.toContain('2051');
  });
});

describe('TodayView: leerer Tag', () => {
  it('sagt an einem Tag ohne Bestellung, dass sie hier erscheinen wird, und zeigt keine Tabelle', async () => {
    await renderToday(dayList([]));
    expect(
      await screen.findByText(
        'Noch keine Bestellung heute. Sobald die erste kommt, steht sie hier, auch nachdem sie geliefert oder abgeholt ist.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('TodayView: frühere Geschäftstage', () => {
  it('markiert nur den genau vorigen Geschäftstag als „Vortag", ältere mit ihrem Datum', async () => {
    const older: DayOrderListItem = {
      ...FROM_YESTERDAY,
      id: nextId(),
      order_number: '1998',
      business_date: '2026-10-03', // ein Samstag
    };
    await renderToday(dayList([FROM_YESTERDAY, older]));
    const tbl = await table();
    expect(rowOf(tbl, '1999').textContent ?? '').toMatch(/Vortag/);
    const olderRow = rowOf(tbl, '1998').textContent ?? '';
    expect(olderRow).not.toMatch(/Vortag/);
    expect(olderRow).toMatch(/Sa\.?,?\s*3\.10\./);
  });
});

describe('TodayView: nur unvollständige Bestellungen', () => {
  it('sagt „Keine Bestellung in der Liste.", nicht „Noch keine Bestellung heute", und nennt die unvollständige ohne Nummer', async () => {
    const container = await renderToday(
      dayList([], {
        incomplete: [
          { id: nextId(), order_number: '2052', business_date: TODAY, problem: 'invalid_list_row' },
        ],
      }),
    );
    expect(await screen.findByText('Keine Bestellung in der Liste.')).toBeDefined();
    expect(container.textContent ?? '').not.toMatch(/Noch keine Bestellung heute|2052/);
    expect(
      screen.getByText('Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.'),
    ).toBeDefined();
    expect(screen.queryByRole('table')).toBeNull();
  });
});
