import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderDetailSchema, type OrderDetail, type OrderType } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { GetOrderDetailResult } from '../api/orders';
import { formatCents } from '../orders/format';
import { OrderConfirmation } from './OrderConfirmation';
import { POSITION_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Bestätigung nach dem Anlegen: Sie nennt alles zum Wiederholen am Telefon, je Bestellart wie im Prototyp
// (`doneView`) und durch „ · “ getrennt: Lieferung Straße und Hausnummer, dann Summe; Abholung Name, sonst
// „ohne Name“, dann Summe; Mitnehmen „Aufruf über Nummer N“, mit Name in Klammern, dann Summe. Alles kommt
// aus dem gelesenen Detail des Servers. Der Absatz zum Gesamtpreis von Hand und die Warnung zur Abweichung
// bleiben. Solange das Detail nicht gelesen ist oder das Lesen scheitert, steht nichts davon da. Die
// Status-Region sagt weder Betrag noch Personendaten an. Erfundene Testdaten.

const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';
const ORDER = { orderId: ORDER_ID, orderNumber: '0042' };

const NAME = 'Testkundin Bestätigung (erfunden)';
const PHONE = '+49 30 23125 951';
const NOTE = 'Bitte klingeln (erfunden)';
const STREET = 'Linienweg (erfunden)';
const HOUSE = '7a';
const FLOOR = '3. Stock (erfunden)';
const POSTAL_CODE = '99911';
const DISTRICT = 'Altdorf (erfunden)';

const TOTAL = 1650;
const FEE = 250;

interface Contact {
  readonly name: string | null;
}

// Bestellung, wie sie der Server liest; `contact: null` heißt ganz ohne Kundendaten.
function detailOf(
  orderType: OrderType,
  contact: Contact | null,
  opts: { readonly orderNumber?: string; readonly manualTotal?: number } = {},
): OrderDetail {
  const delivery = orderType === 'delivery';
  const computed = TOTAL;
  const payable = opts.manualTotal ?? computed;
  return OrderDetailSchema.parse({
    id: ORDER_ID,
    order_number: opts.orderNumber ?? ORDER.orderNumber,
    order_type: orderType,
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T10:05:00.000Z',
    due_at: null,
    subtotal_cents: delivery ? computed - FEE : computed,
    total_cents: payable,
    manual_total: opts.manualTotal === undefined ? null : { computed_total_cents: computed },
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '23',
        item_name: 'Pizza Funghi (erfunden)',
        variant_name: 'groß',
        unit_price_cents: delivery ? computed - FEE : computed,
        line_total_cents: delivery ? computed - FEE : computed,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer:
      contact === null
        ? null
        : {
            contact_name: contact.name,
            contact_phone: PHONE,
            note: NOTE,
            address: delivery
              ? {
                  street: STREET,
                  house_number: HOUSE,
                  postal_code: POSTAL_CODE,
                  city_district: DISTRICT,
                  floor: FLOOR,
                }
              : null,
          },
    delivery: delivery ? { zone_name: 'Nord (erfunden)', fee_cents: FEE } : null,
    ended_at: null,
    reason_code: null,
  });
}

function fakeApi(
  detail: (call: number) => GetOrderDetailResult | Promise<GetOrderDetailResult>,
): NewOrderApi {
  let calls = 0;
  return {
    async getMenu() {
      return { status: 'error' };
    },
    async getDeliveryPlaces() {
      return { status: 'ok', places: [], incompleteCount: 0 };
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
    async previewOrder() {
      return { status: 'error' };
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      calls += 1;
      return detail(calls);
    },
  };
}

async function renderConfirmation(
  detail: (call: number) => GetOrderDetailResult | Promise<GetOrderDetailResult>,
  previewTotalCents: number | null = null,
): Promise<void> {
  await act(async () => {
    render(
      <OrderConfirmation
        api={fakeApi(detail)}
        order={ORDER}
        focusHeading
        previewTotalCents={previewTotalCents}
        onSessionExpired={vi.fn()}
        onNewOrder={vi.fn()}
        onShowOverview={vi.fn()}
      />,
    );
    await Promise.resolve();
  });
}

function read(order: OrderDetail): () => GetOrderDetailResult {
  return () => ({ status: 'ok', order });
}

function region(): HTMLElement {
  return screen.getByRole('region', { name: 'Bestellung 0042 angelegt' });
}

// Text wie gelesen; das geschützte Leerzeichen vor dem Euro-Zeichen zählt wie ein normales.
function normal(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function regionText(): string {
  return normal(region().textContent ?? '');
}

function sum(cents: number): string {
  return normal(`Summe ${formatCents(cents)}`);
}

function statusText(): string {
  return within(region()).getByRole('status').textContent ?? '';
}

// Was erst das gelesene Detail nennen darf.
function expectNoReadBackFacts(): void {
  const text = regionText();
  expect(text).not.toContain(STREET);
  expect(text).not.toContain(NAME);
  expect(text).not.toContain('ohne Name');
  expect(text).not.toContain('Aufruf über Nummer');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OrderConfirmation: Lieferung', () => {
  it('nennt Straße und Hausnummer, dann die Summe', async () => {
    await renderConfirmation(read(detailOf('delivery', { name: NAME })));

    expect(regionText()).toContain(`${STREET} ${HOUSE} · ${sum(TOTAL)}`);
  });

  it('nennt nur Straße und Hausnummer: weder Name, Rufnummer, Notiz noch PLZ, Ortsteil oder Stockwerk', async () => {
    await renderConfirmation(read(detailOf('delivery', { name: NAME })));

    const text = regionText();
    expect(text).toContain(`${STREET} ${HOUSE}`);
    for (const absent of [NAME, '23125', NOTE, POSTAL_CODE, DISTRICT, FLOOR]) {
      expect(text).not.toContain(absent);
    }
  });
});

// Lieferung mit Lücke (Q62): Zum Wiederholen am Telefon zählen weiter nur Straße und Hausnummer, so weit
// da; fehlt beides, steht wie im Prototyp (`doneView`) „ohne Adresse“. PLZ und Ortsteil kommen nicht dazu.
describe('OrderConfirmation: Lieferung mit Lücke in der Adresse', () => {
  function deliveryWith(parts: {
    readonly street: string | null;
    readonly house_number: string | null;
  }): OrderDetail {
    return {
      ...detailOf('delivery', { name: NAME }),
      delivery_address_pending: true,
      customer: {
        contact_name: NAME,
        contact_phone: PHONE,
        note: NOTE,
        address: { postal_code: POSTAL_CODE, city_district: DISTRICT, floor: FLOOR, ...parts },
      },
    };
  }

  it('sagt „ohne Adresse“, wenn Straße und Hausnummer fehlen', async () => {
    await renderConfirmation(read(deliveryWith({ street: null, house_number: null })));

    const text = regionText();
    expect(text).toContain(`ohne Adresse · ${sum(TOTAL)}`);
    expect(text).not.toMatch(/null|undefined/);
    expect(text).not.toContain(POSTAL_CODE);
    expect(text).not.toContain(DISTRICT);
  });

  it('nennt nur die Straße, wenn die Hausnummer fehlt', async () => {
    await renderConfirmation(read(deliveryWith({ street: STREET, house_number: null })));

    expect(regionText()).toContain(`${STREET} · ${sum(TOTAL)}`);
    expect(regionText()).not.toMatch(/null|undefined/);
  });

  it('nennt nur die Hausnummer, wenn die Straße fehlt', async () => {
    await renderConfirmation(read(deliveryWith({ street: null, house_number: HOUSE })));

    expect(regionText()).toContain(`${HOUSE} · ${sum(TOTAL)}`);
    expect(regionText()).not.toMatch(/null|undefined/);
  });
});

describe('OrderConfirmation: Abholung', () => {
  it('nennt den Namen, dann die Summe', async () => {
    await renderConfirmation(read(detailOf('pickup', { name: NAME })));

    expect(regionText()).toContain(`${NAME} · ${sum(TOTAL)}`);
  });

  it('sagt „ohne Name“, wenn der Server keinen Namen führt', async () => {
    await renderConfirmation(read(detailOf('pickup', { name: null })));

    expect(regionText()).toContain(`ohne Name · ${sum(TOTAL)}`);
  });

  it('sagt „ohne Name“ auch ganz ohne Kundendaten', async () => {
    await renderConfirmation(read(detailOf('pickup', null)));

    expect(regionText()).toContain(`ohne Name · ${sum(TOTAL)}`);
  });

  it('nennt weder Rufnummer noch Notiz', async () => {
    await renderConfirmation(read(detailOf('pickup', { name: NAME })));

    expect(regionText()).not.toContain('23125');
    expect(regionText()).not.toContain(NOTE);
  });
});

describe('OrderConfirmation: Mitnehmen', () => {
  it('nennt den Aufruf über die Nummer mit dem Namen in Klammern, dann die Summe', async () => {
    await renderConfirmation(read(detailOf('takeaway', { name: NAME })));

    expect(regionText()).toContain(`Aufruf über Nummer 0042 (${NAME}) · ${sum(TOTAL)}`);
  });

  it('lässt die Klammern ohne Namen weg', async () => {
    await renderConfirmation(read(detailOf('takeaway', { name: null })));

    expect(regionText()).toContain(`Aufruf über Nummer 0042 · ${sum(TOTAL)}`);
  });

  it('lässt die Klammern auch ganz ohne Kundendaten weg', async () => {
    await renderConfirmation(read(detailOf('takeaway', null)));

    expect(regionText()).toContain(`Aufruf über Nummer 0042 · ${sum(TOTAL)}`);
  });

  it('nimmt die Nummer des Aufrufs aus dem gelesenen Detail', async () => {
    await renderConfirmation(read(detailOf('takeaway', null, { orderNumber: '0777' })));

    expect(regionText()).toContain('Aufruf über Nummer 0777');
  });
});

describe('OrderConfirmation: Gesamtpreis von Hand und Abweichung bleiben', () => {
  it('nennt den zahlbaren Betrag in der Zeile und darunter den Absatz mit der berechneten Summe', async () => {
    await renderConfirmation(read(detailOf('pickup', { name: NAME }, { manualTotal: 1250 })));

    expect(regionText()).toContain(`${NAME} · ${sum(1250)}`);
    expect(regionText()).toContain(
      normal(`Gesamtpreis von Hand · berechnet ${formatCents(TOTAL)}`),
    );
  });

  it('warnt weiter vor einer Abweichung zur Vorschau', async () => {
    await renderConfirmation(read(detailOf('delivery', { name: NAME })), 900);

    expect(regionText()).toContain(`${STREET} ${HOUSE} · ${sum(TOTAL)}`);
    expect(regionText()).toContain('Summe weicht von der Vorschau ab');
    expect(regionText()).toContain(normal(`Vorschau war ${formatCents(900)}`));
  });

  // Anforderung geändert: Text richtet sich nach dem Druckerzustand. Ohne Druckzustand steht nur, wo die Bestellung
  // steht.
  it('nennt ohne Druckzustand, wo die Bestellung steht, und lässt den Fokus auf der Überschrift', async () => {
    await renderConfirmation(read(detailOf('pickup', { name: NAME })));

    expect(regionText()).toContain('Bestellung steht in der Übersicht.');
    expect(regionText()).not.toMatch(/Bon-Druck|Drucker/);
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Bestellung 0042 angelegt' }),
    );
  });
});

describe('OrderConfirmation: ohne gelesenes Detail steht nichts davon da', () => {
  it('solange gelesen wird', async () => {
    await renderConfirmation(() => new Promise<GetOrderDetailResult>(() => undefined));

    expectNoReadBackFacts();
  });

  for (const result of [
    { status: 'network' },
    { status: 'session_expired' },
    { status: 'not_found' },
  ] as const) {
    it(`wenn das Lesen scheitert (${result.status})`, async () => {
      await renderConfirmation(() => result);

      expectNoReadBackFacts();
    });
  }

  it('nach „Erneut laden“ steht es da, sobald gelesen ist', async () => {
    await renderConfirmation((call) =>
      call === 1
        ? { status: 'network' }
        : { status: 'ok', order: detailOf('delivery', { name: NAME }) },
    );
    expectNoReadBackFacts();

    await act(async () => {
      fireEvent.click(within(region()).getByRole('button', { name: 'Erneut laden' }));
      await Promise.resolve();
    });

    expect(regionText()).toContain(`${STREET} ${HOUSE} · ${sum(TOTAL)}`);
  });
});

describe('OrderConfirmation: Ansage ohne Betrag und ohne Personendaten', () => {
  it('die Status-Region wird als Ganzes angesagt', async () => {
    await renderConfirmation(read(detailOf('pickup', { name: NAME })));

    expect(within(region()).getByRole('status').getAttribute('aria-atomic')).toBe('true');
  });

  for (const [label, order] of [
    ['Lieferung', detailOf('delivery', { name: NAME })],
    ['Abholung', detailOf('pickup', { name: NAME })],
    ['Mitnehmen', detailOf('takeaway', { name: NAME })],
  ] as const) {
    it(`${label}: sagt nur, dass die Summe dasteht`, async () => {
      await renderConfirmation(read(order));

      expect(statusText()).toBe('Summe steht da.');
    });
  }
});
