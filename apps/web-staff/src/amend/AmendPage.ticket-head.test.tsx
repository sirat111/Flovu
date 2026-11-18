import { cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { historySettled } from '../../test/history-settle';
import {
  detail,
  focused,
  listenToStatus,
  moreOf,
  opened,
  renderPage,
  saveButton,
} from './amend-page.test-support';

// Kopf des Zettels in der Ansicht „Bestellung ändern“: Kontakt nur zum Lesen, die Adresse mit „neu“ und ihren
// Hinweisen, der Weg zum Schritt „Adresse“ und Positionen, die nicht mehr auf der Karte stehen. Erfundene
// Testdaten.

let listening: ReturnType<typeof listenToStatus> | null = null;

afterEach(async () => {
  listening?.stop();
  listening = null;
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

function ticketOf(page: HTMLElement): HTMLElement {
  return within(page).getByRole('complementary', { name: 'Bestellzettel' });
}

const BASE = detail();
const BASE_CUSTOMER = BASE.customer;
if (BASE_CUSTOMER === null || BASE_CUSTOMER.address === null) throw new Error('Kunde fehlt');
const ADDRESS = BASE_CUSTOMER.address;

describe('the contact', () => {
  it('stands read-only with name, phone and the address with its floor', async () => {
    renderPage({
      order: detail({ customer: { ...BASE_CUSTOMER, address: { ...ADDRESS, floor: '2. OG' } } }),
    });
    const page = await opened();
    const ticket = ticketOf(page);

    expect(within(ticket).getByText('Erika Beispiel (erfunden)')).toBeTruthy();
    expect(within(ticket).getByText('+49 30 23125 915')).toBeTruthy();
    expect(
      within(ticket).getByText(/^Probeweg \(erfunden\) 7R, Nordviertel.* · 2\. OG$/),
    ).toBeTruthy();
    expect(within(ticket).getByText('Kontakt hier nur zum Lesen.')).toBeTruthy();
    expect(within(ticket).queryByText('neu')).toBeNull();
    expect(within(page).queryByRole('textbox', { name: /Name|Rufnummer/ })).toBeNull();
  });

  it('without a name or phone shows neither', async () => {
    renderPage({
      order: detail({ customer: { ...BASE_CUSTOMER, contact_name: null, contact_phone: null } }),
    });
    const page = await opened();

    expect(within(ticketOf(page)).queryByText('Erika Beispiel (erfunden)')).toBeNull();
    expect(within(ticketOf(page)).queryByText('+49 30 23125 915')).toBeNull();
  });

  it('a pickup has no address line and no way to change one', async () => {
    renderPage({
      order: detail({
        order_type: 'pickup',
        delivery: null,
        customer: { ...BASE_CUSTOMER, address: null },
      }),
    });
    const page = await opened();
    const ticket = ticketOf(page);

    expect(within(ticket).queryByText(/Probeweg/)).toBeNull();
    expect(within(ticket).queryByText('ohne Adresse')).toBeNull();
    expect(within(ticket).queryByRole('button', { name: 'Ändern: Adresse' })).toBeNull();
    expect(within(ticket).getByText('Kontakt hier nur zum Lesen.')).toBeTruthy();
  });
});

describe('the address on the ticket', () => {
  it('offers „Ändern: Adresse“ on the items step only', async () => {
    renderPage();
    const page = await opened();
    expect(within(ticketOf(page)).getByRole('button', { name: 'Ändern: Adresse' })).toBeTruthy();

    fireEvent.click(within(page).getByRole('tab', { name: /Adresse/ }));
    await within(page).findByRole('heading', { name: 'Adresse ändern' });

    expect(within(ticketOf(page)).queryByRole('button', { name: 'Ändern: Adresse' })).toBeNull();
  });

  it('a changed house number is marked as new', async () => {
    renderPage();
    const page = await opened();
    fireEvent.click(within(ticketOf(page)).getByRole('button', { name: 'Ändern: Adresse' }));
    await within(page).findByRole('heading', { name: 'Adresse ändern' });

    fireEvent.change(within(page).getByRole('textbox', { name: 'Hausnummer' }), {
      target: { value: '9R' },
    });

    const ticket = ticketOf(page);
    expect(within(ticket).getByText('neu')).toBeTruthy();
    expect(within(ticket).getByText(/^Probeweg \(erfunden\) 9R, Nordviertel/)).toBeTruthy();
  });

  it('a locked ticket offers no way to the address', async () => {
    renderPage({ answers: [{ status: 'unclear' }] });
    const page = await opened();
    fireEvent.click(moreOf(page));
    await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(saveButton(page));
    await within(page).findByRole('button', { name: 'Erneut versuchen' });

    expect(within(ticketOf(page)).queryByRole('button', { name: 'Ändern: Adresse' })).toBeNull();
  });

  it('a gap in the address points to the detail sheet and offers no step', async () => {
    renderPage({
      order: detail({
        delivery_address_pending: true,
        customer: {
          ...BASE_CUSTOMER,
          address: { ...ADDRESS, street: null, house_number: null },
        },
      }),
    });
    const page = await opened();
    const ticket = ticketOf(page);

    expect(
      within(ticket).getByText('Adresse nachtragen: im Detailblatt der Übersicht.'),
    ).toBeTruthy();
    expect(within(ticket).queryByRole('button', { name: 'Ändern: Adresse' })).toBeNull();
  });

  it('a zone no longer offered is flagged and the address stands without it', async () => {
    renderPage({
      order: detail({ delivery: { zone_name: 'Altviertel (erfunden)', fee_cents: 250 } }),
    });
    const page = await opened();
    const ticket = ticketOf(page);

    expect(
      within(ticket).getByText(
        'Zone neu wählen: Die Zone der Bestellung wird nicht mehr angeboten.',
      ),
    ).toBeTruthy();
    expect(within(ticket).getByText('Probeweg (erfunden) 7R')).toBeTruthy();
  });
});

describe('positions no longer on the menu', () => {
  const GONE = detail({
    positions: [
      {
        position_no: 1,
        quantity: 2,
        item_number: '99',
        item_name: 'Pizza Hawaii',
        variant_name: 'groß',
        unit_price_cents: 1100,
        line_total_cents: 2200,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: 'gut durch (erfunden)',
        offer: null,
      },
      {
        position_no: 2,
        quantity: 1,
        item_number: '41',
        item_name: 'Tiramisu',
        variant_name: 'Standard',
        unit_price_cents: 500,
        line_total_cents: 500,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
  });

  it('stand in their own list with amount, reason and note', async () => {
    renderPage({ order: GONE });
    const page = await opened();

    const gone = within(page).getByRole('list', { name: 'Nicht mehr auf der Karte' });
    expect(within(gone).getByText('2')).toBeTruthy();
    // Der Name steht als Position und im Namen des Knopfs „Entfernen“.
    expect(within(gone).getAllByText(/Pizza Hawaii/)).toHaveLength(2);
    expect(within(gone).getByText('Artikel nicht mehr auf der Karte')).toBeTruthy();
    expect(within(gone).getByText('Notiz: gut durch (erfunden)')).toBeTruthy();
  });

  it('removing one says so, focuses the ticket and empties the list', async () => {
    renderPage({ order: GONE });
    const page = await opened();
    const gone = within(page).getByRole('list', { name: 'Nicht mehr auf der Karte' });
    const remove = within(gone).getByRole('button', { name: /^Entfernen: .*Pizza Hawaii/ });
    const label = (remove.textContent ?? '').replace(/^Entfernen: /, '');
    listening = listenToStatus();

    fireEvent.click(remove);

    expect(listening.heard()).toEqual([`${label} entfernt`]);
    await waitFor(() =>
      expect(focused()).toBe(within(page).getByRole('heading', { name: 'Bestellzettel' })),
    );
    expect(within(page).queryByRole('list', { name: 'Nicht mehr auf der Karte' })).toBeNull();
    expect(within(ticketOf(page)).queryByText(/Pizza Hawaii/)).toBeNull();
  });
});
