import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  CustomerDataCallbackTicket,
  CustomerDataOrder,
  CustomerDataReport,
  EraseCustomerDataBody,
} from '@fluvo/schemas';
import type { EraseOutcome, OwnerCustomerDataApi } from '../api/owner-customer-data';
import type { OwnerRetentionApi } from '../api/owner-retention';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerCustomerData } from './OwnerCustomerData';

// Rückrufe der Telefon-KI in Auskunft und Löschung (ADR 0074): Was der Server zu einer Nummer findet und löscht, zeigt
// die Seite auch. Erfundene Testdaten.

const PHONE = '+49 30 23125 017';
const OTHER_PHONE = '+49 30 23125 042';
const NOW = new Date('2026-10-16T17:42:00.000Z');

function ticket(overrides: Partial<CustomerDataCallbackTicket> = {}): CustomerDataCallbackTicket {
  return {
    ticket_id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
    created_at: '2026-10-16T16:40:00.000Z',
    resolved_at: null,
    reason: 'large_order',
    callback_phone: PHONE,
    contact_name: 'Testanrufer B (erfunden)',
    street: 'Probeweg (erfunden)',
    house_number: '3',
    postal_code: '99902',
    city_district: null,
    floor: null,
    item_count: 2,
    ...overrides,
  };
}

const DONE = ticket({
  ticket_id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000002',
  created_at: '2026-10-14T16:40:00.000Z',
  resolved_at: '2026-10-14T17:05:00.000Z',
  reason: 'complaint',
  contact_name: null,
  street: null,
  house_number: null,
  postal_code: null,
  item_count: 0,
});

const ORDER: CustomerDataOrder = {
  order_id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000001',
  order_number: '415',
  created_at: '2026-10-16T17:02:00.000Z',
  order_type: 'pickup',
  contact_name: 'Testkunde A (erfunden)',
  contact_phone: null,
  delivery_street: null,
  delivery_house_number: null,
  delivery_postal_code: null,
  delivery_city_district: null,
  delivery_floor: null,
  note: null,
  end_reason_note: null,
  position_notes: [],
};

const ENTRY: CustomerDataReport['customer'] = {
  phone_display: PHONE,
  name: 'Testkunde A (erfunden)',
  street: null,
  house_number: null,
  postal_code: null,
  city_district: null,
  floor: null,
  created_at: '2026-03-14T18:00:00.000Z',
  last_order_at: null,
};

const retentionApi: OwnerRetentionApi = {
  read: () =>
    Promise.resolve({
      status: 'ok',
      settings: { customer_entry_months: 24, order_customer_data_months: 24 },
    }),
  save: () => Promise.resolve({ status: 'ok', changed: true }),
};

function renderPage(
  report: CustomerDataReport,
  outcome: EraseOutcome = { status: 'ok', customerEntries: 0, orders: 0, callbackTickets: 1 },
) {
  const erased: EraseCustomerDataBody[] = [];
  const api: OwnerCustomerDataApi = {
    search: vi.fn(() => Promise.resolve({ status: 'ok', report } as const)),
    erase: (body) => {
      erased.push(body);
      return Promise.resolve(outcome);
    },
  };
  const saveFile = vi.fn<(name: string, text: string) => void>();
  render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerCustomerData
        api={api}
        retentionApi={retentionApi}
        connection="online"
        timezone="Europe/Berlin"
        restaurantName="Pizzeria Beispiel (erfunden)"
        now={() => NOW}
        saveFile={saveFile}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
        onShowOverview={vi.fn()}
      />
    </WorkHoldsProvider>,
  );
  return { api, erased, saveFile };
}

async function search(by: 'Rufnummer' | 'Bestellnummer', term: string) {
  fireEvent.click(screen.getByRole('button', { name: by }));
  fireEvent.change(screen.getByLabelText(by), { target: { value: term } });
  fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
  return screen.findByRole('heading', { level: 2, name: /^Gespeichert zu|^Nichts gespeichert/ });
}

function openErase(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }));
  return screen.getByRole('dialog');
}

const NOTHING_IN_ORDER: CustomerDataOrder = { ...ORDER, contact_name: null };

function descriptionOf(dialog: HTMLElement): string {
  const ids = (dialog.getAttribute('aria-describedby') ?? '').split(' ');
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

const statusTexts = () => screen.getAllByRole('status').map((region) => region.textContent ?? '');

describe('OwnerCustomerData with callback tickets', () => {
  it('shows a number that is only on a callback ticket', async () => {
    renderPage({ customer: null, orders: [], callback_tickets: [ticket(), DONE] });
    const heading = await search('Rufnummer', '030 23125 017');
    expect(heading.textContent).toBe('Gespeichert zu 030 23125 017');
    expect(
      screen.getByText('Kein Kundeneintrag · 0 Bestellungen · 2 Rückrufe mit Kundendaten'),
    ).toBeDefined();
    expect(statusTexts()).toContain(
      'Kein Kundeneintrag, 0 Bestellungen, 2 Rückrufe mit Kundendaten gefunden.',
    );

    expect(screen.getByRole('heading', { level: 3, name: 'Rückrufe' })).toBeDefined();
    const open = screen.getByRole('heading', { level: 4, name: /^Rückruf vom Fr 16\.10\.2026/ });
    expect(open.textContent).toContain('18:40');
    expect(open.textContent).toContain('noch offen');
    const record = open.parentElement;
    if (record === null) throw new Error('Rückruf fehlt');
    expect(within(record).getByText('Große Bestellung')).toBeDefined();
    expect(within(record).getByText('Testanrufer B (erfunden)')).toBeDefined();
    expect(within(record).getByText(PHONE)).toBeDefined();
    expect(within(record).getByText('Probeweg (erfunden) 3, 99902')).toBeDefined();
    expect(within(record).getByText('2 Positionen')).toBeDefined();
    // Offen gesagt: Die Auskunft nennt die Gerichte nicht (Q10).
    expect(
      screen.getByText(/^Welche Gerichte gewünscht waren, steht nicht in dieser Auskunft/),
    ).toBeDefined();
    expect(screen.queryByText('Belege bleiben 10 Jahre')).toBeNull();

    const done = screen.getByRole('heading', { level: 4, name: /^Rückruf vom Mi 14\.10\.2026/ });
    expect(done.textContent).toContain('erledigt Mi 14.10.2026, 19:05');
    expect(done.parentElement?.textContent).not.toContain('Position');
  });

  it('keeps the page without callbacks as it was', async () => {
    renderPage({ customer: ENTRY, orders: [ORDER] });
    await search('Rufnummer', '030 23125 017');
    expect(screen.queryByRole('heading', { level: 3, name: 'Rückrufe' })).toBeNull();
    expect(screen.getByText('1 Kundeneintrag · 1 Bestellung mit Kundendaten')).toBeDefined();
  });

  it('erases the searched number, not the one of an order the ticket led to', async () => {
    const { erased } = renderPage({
      customer: null,
      orders: [{ ...ORDER, contact_phone: OTHER_PHONE }],
      callback_tickets: [ticket()],
    });
    await search('Rufnummer', '030 23125 017');
    const dialog = openErase('Alles löschen');
    expect(within(dialog).queryByText(OTHER_PHONE)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    await screen.findByRole('heading', { level: 2, name: 'Kundendaten gelöscht' });
    expect(erased).toEqual([{ scope: 'all_by_phone', phone: '030 23125 017' }]);
  });

  it('warns that an open callback disappears, names no orders and no receipts, and says what was erased', async () => {
    renderPage({ customer: null, orders: [], callback_tickets: [ticket()] });
    await search('Rufnummer', '030 23125 017');
    expect(screen.getByText(/Wenn der Kunde um Löschung bittet/).textContent).toBe(
      'Wenn der Kunde um Löschung bittet. Alle Angaben in 1 Rückruf.',
    );
    const dialog = openErase('Alles löschen');
    expect(
      within(dialog).getByText('Kein Kundeneintrag · 0 Bestellungen · 1 Rückruf'),
    ).toBeDefined();
    expect(
      within(dialog).getByText(
        '1 Rückruf mit allen Angaben. Noch offen: 1. Danach steht er nicht mehr unter „Zurückrufen“.',
      ),
    ).toBeDefined();
    expect(within(dialog).queryByText(/In 0 Bestellungen/)).toBeNull();
    expect(within(dialog).queryByText(/Beleg/)).toBeNull();
    // Auch ohne Bestellung bleiben Kopien in den Sicherungen; beim Öffnen wird es mit vorgelesen.
    expect(within(dialog).getByRole('heading', { name: 'Bleibt' })).toBeDefined();
    expect(descriptionOf(dialog)).toContain('Kopien in älteren Sicherungen, bis diese ablaufen.');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    await screen.findByRole('heading', { level: 2, name: 'Kundendaten gelöscht' });
    expect(screen.getByText('1 Rückruf ist gelöscht.')).toBeDefined();
    expect(screen.queryByText(/Die Belege bleiben/)).toBeNull();
    expect(statusTexts()).toContain(
      'Kundendaten gelöscht. 1 Rückruf ist gelöscht. Bestellungen ohne Rufnummer sind nicht dabei.',
    );
  });

  it('says that callbacks stay when only the entry is erased', async () => {
    renderPage({ customer: ENTRY, orders: [], callback_tickets: [ticket(), DONE] });
    await search('Rufnummer', '030 23125 017');
    expect(screen.getByText(/Bitte nicht mehr merken/).textContent).toContain(
      'In Rückrufen bleiben die Kundendaten bis zu ihrer Frist.',
    );
    const dialog = openErase('Eintrag löschen');
    expect(
      within(dialog).getByText(
        'Die Angaben in 2 Rückrufen, bis 7 Tage nach „Erledigt“, spätestens 30 Tage nach dem Anruf. Soll alles weg: „Alles löschen“.',
      ),
    ).toBeDefined();
    expect(within(dialog).queryByText(/in 0 Bestellungen/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eintrag löschen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(statusTexts()).toContain(
      'Kundeneintrag gelöscht. In Rückrufen bleiben die Kundendaten bis zu ihrer Frist.',
    );
    // Der alte Treffer nennt den gelöschten Eintrag noch; er wird nicht noch einmal angesagt.
    expect(statusTexts().join(' ')).not.toContain('1 Kundeneintrag');
  });

  it('shows the callback of an order and offers the number that is only on it', async () => {
    const { api } = renderPage({
      customer: null,
      orders: [ORDER],
      callback_tickets: [ticket({ resolved_at: '2026-10-16T17:05:00.000Z' })],
    });
    await search('Bestellnummer', '0415');
    expect(screen.getByRole('heading', { level: 3, name: 'Rückrufe' })).toBeDefined();
    const dialog = openErase(/Kundendaten der Bestellung 415/);
    expect(within(dialog).getByText('1 Rückruf mit allen Angaben.')).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }));
    expect(statusTexts()).toContain('1 Bestellung, 1 Rückruf mit Kundendaten gefunden.');
    fireEvent.click(screen.getByRole('button', { name: 'Alles zu dieser Rufnummer zeigen' }));
    await waitFor(() => expect(api.search).toHaveBeenLastCalledWith({ by: 'phone', phone: PHONE }));
  });

  it('puts the callbacks into the file, only with the number of positions', async () => {
    const { saveFile } = renderPage({
      customer: null,
      orders: [],
      callback_tickets: [ticket(), DONE],
    });
    await search('Rufnummer', '030 23125 017');
    fireEvent.click(screen.getByRole('button', { name: /Als Datei herunterladen/ }));
    const data: unknown = JSON.parse(saveFile.mock.calls[0]?.[1] ?? 'null');
    expect(data).toMatchObject({
      rueckrufe: [
        {
          datum: '2026-10-16',
          uhrzeit: '18:40',
          erledigt: null,
          erledigt_uhrzeit: null,
          grund: 'Große Bestellung',
          name: 'Testanrufer B (erfunden)',
          rufnummer: PHONE,
          adresse: { strasse: 'Probeweg (erfunden)', hausnummer: '3', postleitzahl: '99902' },
          aufgenommene_positionen: 2,
          hinweis: expect.stringContaining('nicht in dieser Auskunft'),
        },
        {
          erledigt: '2026-10-14',
          erledigt_uhrzeit: '19:05',
          grund: 'Beschwerde',
          adresse: null,
          aufgenommene_positionen: 0,
        },
      ],
    });
  });

  it('points to the order number when the caller gave the number only for the callback', async () => {
    renderPage({ customer: null, orders: [] });
    await search('Rufnummer', '030 23125 099');
    expect(
      screen.getByText(
        'Zu dieser Rufnummer gibt es keinen Kundeneintrag, keine Bestellung mit Kundendaten und keinen Rückruf.',
      ),
    ).toBeDefined();
    expect(
      screen.getByText(
        'Hat der Kunde ohne Rufnummer bestellt oder sie nur für einen Rückruf genannt, über die Bestellnummer suchen.',
      ),
    ).toBeDefined();
    expect(
      screen.getByText(
        'Einen Rückruf ohne Rufnummer und ohne Bestellung findet die Suche nicht. Er wird spätestens 30 Tage nach dem Anruf gelöscht.',
      ),
    ).toBeDefined();
  });

  it('says for sure that nothing was erased when the server was overtaken', async () => {
    renderPage({ customer: ENTRY, orders: [ORDER] }, { status: 'busy' });
    await search('Rufnummer', '030 23125 017');
    const dialog = openErase('Alles löschen');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Gerade hat sich dazu etwas geändert. Es wurde nichts gelöscht. Bitte neu suchen und noch einmal löschen.',
    );
  });

  it('names every number of an order when order and callback carry different ones', async () => {
    const { api } = renderPage({
      customer: null,
      orders: [{ ...ORDER, contact_phone: OTHER_PHONE }],
      callback_tickets: [ticket()],
    });
    await search('Bestellnummer', '415');
    expect(screen.queryByRole('button', { name: 'Alles zu dieser Rufnummer zeigen' })).toBeNull();
    expect(screen.getByRole('button', { name: `Alles zu ${OTHER_PHONE} zeigen` })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: `Alles zu ${PHONE} zeigen` }));
    await waitFor(() => expect(api.search).toHaveBeenLastCalledWith({ by: 'phone', phone: PHONE }));
  });

  it('promises nothing for an order that carries no customer data itself', async () => {
    renderPage({
      customer: null,
      orders: [NOTHING_IN_ORDER],
      callback_tickets: [ticket()],
    });
    await search('Bestellnummer', '415');
    expect(
      screen.getByText('An der Bestellung selbst sind keine Kundendaten gespeichert.'),
    ).toBeDefined();
    expect(screen.getByRole('heading', { level: 3, name: 'Bestellung zum Rückruf' })).toBeDefined();
    expect(
      screen.getByText(
        'Alle Angaben in ihrem Rückruf. Ein Kundeneintrag bleibt; dafür nach Rufnummer suchen.',
      ),
    ).toBeDefined();
    const dialog = openErase(/Kundendaten der Bestellung 415/);
    expect(descriptionOf(dialog)).toContain('1 Rückruf');
    expect(within(dialog).queryByText(/In dieser Bestellung/)).toBeNull();
    expect(within(dialog).queryByText(/Kundendaten gelöscht/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    await screen.findByRole('heading', { level: 2, name: 'Kundendaten gelöscht' });
    expect(screen.getByText('1 Rückruf ist gelöscht.')).toBeDefined();
  });

  it('counts only orders with customer data of their own', async () => {
    renderPage({
      customer: null,
      orders: [NOTHING_IN_ORDER],
      callback_tickets: [ticket()],
    });
    await search('Rufnummer', '030 23125 017');
    expect(
      screen.getByText('Kein Kundeneintrag · 0 Bestellungen · 1 Rückruf mit Kundendaten'),
    ).toBeDefined();
  });

  it('lists entry, orders and callbacks together, in the page, the sheet and the result', async () => {
    renderPage(
      {
        customer: ENTRY,
        orders: [ORDER],
        callback_tickets: [ticket(), ticket({ ticket_id: DONE.ticket_id })],
      },
      { status: 'ok', customerEntries: 1, orders: 1, callbackTickets: 2 },
    );
    await search('Rufnummer', '030 23125 017');
    expect(screen.getByText(/Wenn der Kunde um Löschung bittet/).textContent).toBe(
      'Wenn der Kunde um Löschung bittet. Der Kundeneintrag, die Kundendaten in 1 Bestellung und alle Angaben in 2 Rückrufen.',
    );
    const dialog = openErase('Alles löschen');
    expect(
      within(dialog).getByText(
        '2 Rückrufe mit allen Angaben. Noch offen: 2. Danach stehen sie nicht mehr unter „Zurückrufen“.',
      ),
    ).toBeDefined();
    expect(
      within(dialog).getByText('In 1 Bestellung: Name, Rufnummer, Adresse und Notizen.'),
    ).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    await screen.findByRole('heading', { level: 2, name: 'Kundendaten gelöscht' });
    expect(screen.getByText('2 Rückrufe sind gelöscht.')).toBeDefined();
    expect(statusTexts()).toContain(
      'Kundendaten gelöscht. 2 Rückrufe sind gelöscht. Die Belege bleiben. Bestellungen ohne Rufnummer sind nicht dabei.',
    );
    expect(screen.getByText(/Die Belege bleiben/, { selector: 'li' })).toBeDefined();
  });

  it('says how long callbacks are kept', async () => {
    renderPage({ customer: null, orders: [] });
    expect(
      await screen.findByText(
        'Rückrufe der Telefon-KI löscht flovu 7 Tage nach „Erledigt“, spätestens 30 Tage nach dem Anruf.',
      ),
    ).toBeDefined();
  });

  it('reads out what is lost when the sheet opens', async () => {
    renderPage({ customer: null, orders: [], callback_tickets: [ticket()] });
    await search('Rufnummer', '030 23125 017');
    const text = descriptionOf(openErase('Alles löschen'));
    expect(text).toContain('030 23125 017');
    expect(text).toContain('nicht mehr unter „Zurückrufen“');
    expect(text).toContain('Lässt sich nicht rückgängig machen.');
  });

  it('erases by order id and says that the callback is gone', async () => {
    const { erased } = renderPage(
      { customer: null, orders: [ORDER], callback_tickets: [ticket()] },
      { status: 'ok', customerEntries: 0, orders: 1, callbackTickets: 1 },
    );
    await search('Bestellnummer', '415');
    const dialog = openErase(/Kundendaten der Bestellung 415/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    await screen.findByRole('heading', { level: 2, name: 'Kundendaten der Bestellung gelöscht' });
    expect(erased).toEqual([{ scope: 'order', order_id: ORDER.order_id }]);
    expect(statusTexts()).toContain(
      'Kundendaten gelöscht. 1 Rückruf ist gelöscht. Die Belege bleiben.',
    );
  });

  it('treats an order without any customer data and without callback as nothing stored', async () => {
    renderPage({ customer: null, orders: [NOTHING_IN_ORDER] });
    const heading = await search('Bestellnummer', '415');
    expect(heading.textContent).toBe('Nichts gespeichert');
  });

  it('explains why there can be two numbers', async () => {
    renderPage({
      customer: null,
      orders: [{ ...ORDER, contact_phone: OTHER_PHONE }],
      callback_tickets: [ticket()],
    });
    await search('Bestellnummer', '415');
    expect(
      screen.getByText(
        'Bestellung und Rückruf haben verschiedene Nummern. Bei einer Rufumleitung kann an der Bestellung die Nummer des Restaurants stehen.',
      ),
    ).toBeDefined();
  });

  it('keeps the focus on the page when the follow-up search fails', async () => {
    const { api } = renderPage({ customer: null, orders: [ORDER], callback_tickets: [ticket()] });
    await search('Bestellnummer', '415');
    vi.mocked(api.search).mockResolvedValue({ status: 'failed' });
    const button = screen.getByRole('button', { name: 'Alles zu dieser Rufnummer zeigen' });
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement?.tagName).toBe('H2');
    await screen.findByText('Suche hat nicht geklappt');
    expect(document.activeElement).toBe(screen.getByLabelText('Rufnummer'));
  });
});
