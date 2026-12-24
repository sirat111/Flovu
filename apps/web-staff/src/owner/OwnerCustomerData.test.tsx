import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  CustomerDataLookupBody,
  CustomerDataOrder,
  CustomerDataReport,
  EraseCustomerDataBody,
} from '@fluvo/schemas';
import type { EraseOutcome, OwnerCustomerDataApi, SearchOutcome } from '../api/owner-customer-data';
import type { OwnerRetentionApi } from '../api/owner-retention';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerCustomerData } from './OwnerCustomerData';

// Inhaberbereich, Seite „Kundendaten“ (Prototyp inhaber-kundendaten, ADR 0066): Auskunft und Löschung per Rufnummer
// oder Bestellnummer. Der Suchbegriff steht nie in Adresse, Verlauf oder Speicher. Die Auskunft zeigt nur Kundendaten
// und lässt sich als Datei ohne Personendatum im Namen speichern. Gelöscht wird erst nach einem Bestätigungsschritt;
// offene Bestellungen löscht der Server nicht. API hereingereicht, erfundene Testdaten.

const PHONE = '+49 30 23125 017';
const ORDER_A = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const ORDER_B = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const NOW = new Date('2026-10-16T17:42:00.000Z');
const TZ = 'Europe/Berlin';
const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';

function order(overrides: Partial<CustomerDataOrder> = {}): CustomerDataOrder {
  return {
    order_id: ORDER_A,
    order_number: '415',
    created_at: '2026-10-16T17:02:00.000Z',
    order_type: 'delivery',
    contact_name: 'Testkunde A (erfunden)',
    contact_phone: PHONE,
    delivery_street: 'Musterstraße (erfunden)',
    delivery_house_number: '12',
    delivery_postal_code: '99901',
    delivery_city_district: 'Beispielstadt/Mitte (erfunden)',
    delivery_floor: '2. OG',
    note: 'Klingel geht nicht (erfunden)',
    end_reason_note: null,
    position_notes: ['gut durchgebacken (erfunden)'],
    ...overrides,
  };
}

const FULL: CustomerDataReport = {
  customer: {
    phone_display: PHONE,
    name: 'Testkunde A (erfunden)',
    street: 'Musterstraße (erfunden)',
    house_number: '12',
    postal_code: '99901',
    city_district: 'Beispielstadt/Mitte (erfunden)',
    floor: '2. OG',
    created_at: '2026-03-14T18:00:00.000Z',
    last_order_at: '2026-10-16T17:02:00.000Z',
  },
  orders: [
    order(),
    order({
      order_id: ORDER_B,
      order_number: '233',
      created_at: '2026-09-11T10:40:00.000Z',
      order_type: 'pickup',
      delivery_street: null,
      delivery_house_number: null,
      delivery_postal_code: null,
      delivery_city_district: null,
      delivery_floor: null,
      note: null,
      position_notes: [],
    }),
  ],
};

interface FakeOptions {
  readonly search?: (lookup: CustomerDataLookupBody) => SearchOutcome | Promise<SearchOutcome>;
  readonly erase?: (body: EraseCustomerDataBody) => EraseOutcome;
}

function fakeApi(options: FakeOptions = {}) {
  const calls = { search: [] as CustomerDataLookupBody[], erase: [] as EraseCustomerDataBody[] };
  const api: OwnerCustomerDataApi = {
    search: (lookup) => {
      calls.search.push(lookup);
      return Promise.resolve(options.search?.(lookup) ?? { status: 'ok', report: FULL });
    },
    erase: (body) => {
      calls.erase.push(body);
      return Promise.resolve(
        options.erase?.(body) ?? {
          status: 'ok',
          customerEntries: 1,
          orders: 2,
          callbackTickets: 0,
        },
      );
    },
  };
  return { api, calls };
}

const retentionApi: OwnerRetentionApi = {
  read: () =>
    Promise.resolve({
      status: 'ok',
      settings: { customer_entry_months: 24, order_customer_data_months: 24 },
    }),
  save: () => Promise.resolve({ status: 'ok', changed: true }),
};

const BACKUPS_IN_SHEET =
  'Kopien in älteren Sicherungen, bis diese ablaufen. Wird eine zurückgespielt, wird erneut gelöscht.';

// Die Zeilen unter einer Überschrift des Löschblatts.
function linesUnder(dialog: HTMLElement, heading: string): string[] {
  const group = within(dialog).getByRole('heading', { name: heading }).parentElement;
  if (group === null) throw new Error('Überschrift ohne Gruppe');
  return within(group)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function renderPage(
  api: OwnerCustomerDataApi,
  extra: {
    readonly connection?: ConnectionStatus;
    readonly saveFile?: (name: string, text: string) => void;
    readonly onSessionExpired?: () => void;
  } = {},
) {
  const onSheetChange = vi.fn();
  const view = render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerCustomerData
        api={api}
        retentionApi={retentionApi}
        connection={extra.connection ?? 'online'}
        timezone={TZ}
        restaurantName="Pizzeria Beispiel (erfunden)"
        now={() => NOW}
        saveFile={extra.saveFile ?? vi.fn()}
        onSessionExpired={extra.onSessionExpired ?? vi.fn()}
        onSheetChange={onSheetChange}
        onShowOverview={vi.fn()}
      />
    </WorkHoldsProvider>,
  );
  return { ...view, onSheetChange };
}

async function searchFor(term: string) {
  fireEvent.change(screen.getByLabelText('Rufnummer'), { target: { value: term } });
  fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
  await screen.findByRole('heading', { level: 2, name: /^Gespeichert zu|^Nichts gespeichert/ });
}

describe('OwnerCustomerData', () => {
  it('opens with the heading focused and a search for a phone number', () => {
    renderPage(fakeApi().api);
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Kundendaten' }),
    );
    expect(screen.getByRole('button', { name: 'Rufnummer' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByLabelText('Rufnummer').getAttribute('type')).toBe('tel');
  });

  it('shows the customer entry and every order with customer data only, and keeps the term out of address and history', async () => {
    const { api, calls } = fakeApi();
    const pushState = vi.spyOn(window.history, 'pushState');
    const replaceState = vi.spyOn(window.history, 'replaceState');
    renderPage(api);
    await searchFor('030 23125 017');

    expect(calls.search).toEqual([{ by: 'phone', phone: '030 23125 017' }]);
    const heading = screen.getByRole('heading', { level: 2, name: `Gespeichert zu ${PHONE}` });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByText('1 Kundeneintrag · 2 Bestellungen mit Kundendaten')).toBeDefined();

    const entry = screen.getByRole('heading', { level: 3, name: 'Kundeneintrag' }).parentElement;
    if (entry === null) throw new Error('Kundeneintrag fehlt');
    expect(within(entry).getByText('Testkunde A (erfunden)')).toBeDefined();
    expect(
      within(entry).getByText(
        'Musterstraße (erfunden) 12, 2. OG, 99901 Beispielstadt/Mitte (erfunden)',
      ),
    ).toBeDefined();

    const first = screen.getByRole('heading', { level: 4, name: /^Bestellung 415/ }).parentElement;
    if (first === null) throw new Error('Bestellung fehlt');
    expect(within(first).getByText(/Fr 16\.10\.2026, 19:02 · Lieferung/)).toBeDefined();
    expect(within(first).getByText('Klingel geht nicht (erfunden)')).toBeDefined();
    expect(within(first).getByText('gut durchgebacken (erfunden)')).toBeDefined();
    expect(screen.getByRole('heading', { level: 4, name: /^Bestellung 233/ })).toBeDefined();
    expect(screen.getByText('Belege bleiben 10 Jahre')).toBeDefined();

    for (const call of [...pushState.mock.calls, ...replaceState.mock.calls]) {
      expect(JSON.stringify(call)).not.toContain('23125');
    }
    expect(window.location.href).not.toContain('23125');
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('23125');
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain('23125');
    pushState.mockRestore();
    replaceState.mockRestore();
  });

  it('asks for the whole number before it searches', async () => {
    const { api, calls } = fakeApi();
    renderPage(api);
    fireEvent.change(screen.getByLabelText('Rufnummer'), { target: { value: '017' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    expect(
      await screen.findByText('Bitte die ganze Rufnummer eingeben, nur Ziffern.', {
        selector: '.field__error',
      }),
    ).toBeDefined();
    expect(screen.getByLabelText('Rufnummer').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(screen.getByLabelText('Rufnummer'));
    expect(calls.search).toEqual([]);
  });

  it('searches by order number and offers everything for the number of that order', async () => {
    const { api, calls } = fakeApi({
      search: (lookup) =>
        lookup.by === 'order_number'
          ? { status: 'ok', report: { customer: null, orders: [order()] } }
          : { status: 'ok', report: FULL },
    });
    renderPage(api);
    fireEvent.click(screen.getByRole('button', { name: 'Bestellnummer' }));
    const field = screen.getByLabelText('Bestellnummer');
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: '0415' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Gespeichert zu Bestellung 415' }),
    ).toBeDefined();
    expect(calls.search).toEqual([{ by: 'order_number', order_number: '0415' }]);
    expect(screen.queryByRole('heading', { level: 3, name: 'Kundeneintrag' })).toBeNull();
    expect(screen.getByRole('button', { name: /Kundendaten der Bestellung 415/ })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Alles zu dieser Rufnummer zeigen' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: `Gespeichert zu ${PHONE}` }),
    ).toBeDefined();
    expect(calls.search[1]).toEqual({ by: 'phone', phone: PHONE });
  });

  it('says plainly when nothing is stored and points to the order number', async () => {
    renderPage(
      fakeApi({ search: () => ({ status: 'ok', report: { customer: null, orders: [] } }) }).api,
    );
    await searchFor('030 23125 099');
    expect(screen.getByRole('heading', { level: 2, name: 'Nichts gespeichert' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Nach Bestellnummer suchen' })).toBeDefined();
    expect(screen.queryByRole('heading', { level: 2, name: 'Löschen' })).toBeNull();
  });

  it('shows a throttled search and a failed search with a retry, and nothing else', async () => {
    let answer: SearchOutcome = { status: 'rate_limited', retryAfterSeconds: 42 };
    const { api, calls } = fakeApi({ search: () => answer });
    renderPage(api);
    fireEvent.change(screen.getByLabelText('Rufnummer'), { target: { value: '030 23125 017' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    expect(await screen.findByText('Zu viele Suchen, kurz warten')).toBeDefined();
    expect(screen.getByText(/In 42 Sekunden geht es wieder/)).toBeDefined();

    answer = { status: 'failed' };
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    expect(await screen.findByText('Suche hat nicht geklappt')).toBeDefined();
    answer = { status: 'ok', report: FULL };
    fireEvent.click(screen.getByRole('button', { name: 'Erneut suchen' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: `Gespeichert zu ${PHONE}` }),
    ).toBeDefined();
    expect(calls.search).toHaveLength(3);
  });

  it('announces the search result and a toast in separate regions, each once', async () => {
    let answer: SearchOutcome = { status: 'ok', report: FULL };
    renderPage(fakeApi({ search: () => answer }).api);
    await searchFor('030 23125 017');
    const texts = () => screen.getAllByRole('status').map((region) => region.textContent ?? '');
    expect(texts()).toContain('1 Kundeneintrag, 2 Bestellungen mit Kundendaten gefunden.');
    fireEvent.click(screen.getByRole('button', { name: /Als Datei herunterladen/ }));
    expect(texts()).toContain('Datei auskunft-kundendaten-2026-10-16.json gespeichert.');
    expect(texts()).toContain('1 Kundeneintrag, 2 Bestellungen mit Kundendaten gefunden.');

    // Gedrosselt sagt nur der Hinweis, nicht noch einmal die Region der Suche.
    answer = { status: 'rate_limited', retryAfterSeconds: 42 };
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await screen.findByText('Zu viele Suchen, kurz warten');
    expect(texts().filter((text) => text.includes('Zu viele Suchen'))).toHaveLength(1);
  });

  it('leaves the area when the session has expired', async () => {
    const onSessionExpired = vi.fn();
    renderPage(fakeApi({ search: () => ({ status: 'session_expired' }) }).api, {
      onSessionExpired,
    });
    fireEvent.change(screen.getByLabelText('Rufnummer'), { target: { value: '030 23125 017' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
  });

  it('saves the information as a JSON file without personal data in its name and without dishes or amounts', async () => {
    const saveFile = vi.fn<(name: string, text: string) => void>();
    renderPage(fakeApi().api, { saveFile });
    await searchFor('030 23125 017');
    fireEvent.click(screen.getByRole('button', { name: /Als Datei herunterladen/ }));
    expect(saveFile).toHaveBeenCalledTimes(1);
    const call = saveFile.mock.calls[0];
    if (call === undefined) throw new Error('keine Datei gespeichert');
    const [name, text] = call;
    expect(name).toBe('auskunft-kundendaten-2026-10-16.json');
    const data: unknown = JSON.parse(text);
    expect(data).toMatchObject({
      art: 'Auskunft über gespeicherte Kundendaten (Art. 15 DSGVO)',
      restaurant: 'Pizzeria Beispiel (erfunden)',
      erstellt: NOW.toISOString(),
      gesucht_nach: 'Rufnummer',
      kundeneintrag: { name: 'Testkunde A (erfunden)', rufnummer: PHONE },
    });
    expect(data).toMatchObject({
      bestellungen: [
        {
          bestellnummer: '415',
          art: 'Lieferung',
          notizen_zu_positionen: ['gut durchgebacken (erfunden)'],
        },
        { bestellnummer: '233', art: 'Abholung' },
      ],
    });
    // Keine Gerichte und keine Beträge: kein Feld, das danach heißt.
    const keys: string[] = [];
    const collect = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(collect);
      else if (typeof value === 'object' && value !== null) {
        for (const [key, inner] of Object.entries(value)) {
          keys.push(key);
          collect(inner);
        }
      }
    };
    collect(data);
    for (const key of keys) {
      expect(key).not.toMatch(/cent|preis|betrag|summe|gericht|total|price|item|menge/i);
    }
    expect(
      screen.getByText(/Datei auskunft-kundendaten-2026-10-16\.json gespeichert/, {
        selector: '.toast',
      }),
    ).toBeDefined();
  });

  it('erases everything for the number only after the confirmation, then shows what happened', async () => {
    const { api, calls } = fakeApi();
    const { onSheetChange } = renderPage(api);
    await searchFor('030 23125 017');
    fireEvent.click(screen.getByRole('button', { name: 'Alles löschen' }));

    const dialog = screen.getByRole('dialog', { name: 'Alles zu dieser Rufnummer löschen?' });
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    expect(within(dialog).getByText(PHONE)).toBeDefined();
    expect(within(dialog).getByText('1 Kundeneintrag · 2 Bestellungen')).toBeDefined();
    expect(within(dialog).getByText('Lässt sich nicht rückgängig machen.')).toBeDefined();
    // Sicherungen laufen nur ab (ADR 0062): Sie stehen nie unter „Wird gelöscht“.
    expect(linesUnder(dialog, 'Wird gelöscht').join(' ')).not.toContain('Sicherung');
    expect(linesUnder(dialog, 'Bleibt')).toEqual([
      'Die Belege: Datum, Gerichte, Beträge. Sie bleiben 10 Jahre und zeigen „Kundendaten gelöscht“.',
      BACKUPS_IN_SHEET,
    ]);
    expect(calls.erase).toEqual([]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Kundendaten gelöscht' }),
    ).toBeDefined();
    expect(calls.erase).toEqual([{ scope: 'all_by_phone', phone: PHONE }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByText(/In 2 Bestellungen sind Name, Rufnummer, Adresse und Notizen gelöscht/),
    ).toBeDefined();
    expect(
      screen.getByText(
        'In älteren Sicherungen bleiben Kopien, bis diese ablaufen. Wird eine zurückgespielt, wird erneut gelöscht.',
      ),
    ).toBeDefined();
    expect(
      screen.getByText(
        'Bestellungen ohne Rufnummer sind nicht dabei. Dafür über die Bestellnummer suchen.',
      ),
    ).toBeDefined();
    // Die Seite „Protokoll“ zeigt keine Löschungen.
    expect(
      screen.getByText('flovu hält fest, dass gelöscht wurde, ohne Personendaten.'),
    ).toBeDefined();
    expect(screen.queryByText(/Im Protokoll/)).toBeNull();
    expect(screen.queryByText('Testkunde A (erfunden)')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Rufnummer').value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Neue Suche' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Rufnummer'));
  });

  it('erases only the customer entry; the orders keep their data', async () => {
    const { api, calls } = fakeApi({
      erase: () => ({ status: 'ok', customerEntries: 1, orders: 0, callbackTickets: 0 }),
    });
    renderPage(api);
    await searchFor('030 23125 017');
    fireEvent.click(screen.getByRole('button', { name: 'Eintrag löschen' }));
    const dialog = screen.getByRole('dialog', { name: 'Nur den Kundeneintrag löschen?' });
    expect(linesUnder(dialog, 'Wird gelöscht')).toContain(
      'flovu hält den Widerruf fest, ohne Personendaten.',
    );
    expect(linesUnder(dialog, 'Bleibt').at(-1)).toBe(BACKUPS_IN_SHEET);
    expect(within(dialog).queryByText(/Im Protokoll/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eintrag löschen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.erase).toEqual([{ scope: 'customer_entry', phone: PHONE }]);
    expect(screen.getByText(/Kein Kundeneintrag gespeichert/)).toBeDefined();
    expect(screen.getByRole('heading', { level: 4, name: /^Bestellung 415/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Eintrag löschen' })).toBeNull();
  });

  it('erases the customer data of one order by its id', async () => {
    const { api, calls } = fakeApi({
      search: () => ({ status: 'ok', report: { customer: null, orders: [order()] } }),
      erase: () => ({ status: 'ok', customerEntries: 0, orders: 1, callbackTickets: 0 }),
    });
    renderPage(api);
    fireEvent.click(screen.getByRole('button', { name: 'Bestellnummer' }));
    fireEvent.change(screen.getByLabelText('Bestellnummer'), { target: { value: '415' } });
    fireEvent.click(screen.getByRole('button', { name: 'Suchen' }));
    fireEvent.click(await screen.findByRole('button', { name: /Kundendaten der Bestellung 415/ }));
    const dialog = screen.getByRole('dialog', { name: 'Kundendaten dieser Bestellung löschen?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Kundendaten der Bestellung gelöscht' }),
    ).toBeDefined();
    expect(screen.queryByText(/Bestellungen ohne Rufnummer sind nicht dabei/)).toBeNull();
    expect(calls.erase).toEqual([{ scope: 'order', order_id: ORDER_A }]);
  });

  it('keeps the sheet open and says why when an order is still open; nothing changes', async () => {
    renderPage(fakeApi({ erase: () => ({ status: 'order_open' }) }).api);
    await searchFor('030 23125 017');
    fireEvent.click(screen.getByRole('button', { name: 'Alles löschen' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(
      /noch offen.*Es wurde nichts gelöscht/,
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Alles löschen' }));
    expect(screen.getAllByText('Testkunde A (erfunden)', { selector: 'dd' }).length).toBe(3);
  });

  it('is honest about an unclear erase', async () => {
    renderPage(fakeApi({ erase: () => ({ status: 'unclear' }) }).api);
    await searchFor('030 23125 017');
    fireEvent.click(screen.getByRole('button', { name: 'Alles löschen' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Endgültig löschen' }));
    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/Keine sichere Antwort/);
  });

  it('blocks erasing without a connection and says why, but keeps the shown data', async () => {
    const { api, calls } = fakeApi();
    const view = renderPage(api);
    await searchFor('030 23125 017');
    view.rerender(
      <WorkHoldsProvider value={createWorkHolds()}>
        <OwnerCustomerData
          api={api}
          retentionApi={retentionApi}
          connection="offline"
          timezone={TZ}
          restaurantName="Pizzeria Beispiel (erfunden)"
          now={() => NOW}
          saveFile={vi.fn()}
          onSessionExpired={vi.fn()}
          onSheetChange={vi.fn()}
          onShowOverview={vi.fn()}
        />
      </WorkHoldsProvider>,
    );
    const eraseAll = screen.getByRole('button', { name: /Alles löschen/ });
    expect(eraseAll.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      fireEvent.click(eraseAll);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText(OFFLINE_WHY).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Suchen/ }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(calls.erase).toEqual([]);
    expect(
      screen.getByRole('heading', { level: 2, name: `Gespeichert zu ${PHONE}` }),
    ).toBeDefined();
  });
});

describe('OwnerCustomerData: Hinweis bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit Verbindung weitergeht', async () => {
    renderPage(fakeApi().api, { connection: 'offline' });
    expect(
      await screen.findByText('Suchen und Löschen gehen erst wieder mit Verbindung.'),
    ).toBeDefined();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderPage(fakeApi().api, { connection: 'degraded' });
    expect(
      await screen.findByText('Suchen und Löschen gehen erst wieder, wenn der Server antwortet.'),
    ).toBeDefined();
    expect(screen.queryByText(/erst wieder mit Verbindung/)).toBeNull();
  });
});
