import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type OrderingMenu } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type {
  CreateIngredientOutcome,
  IngredientCommandOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { renderForPendingEffects } from '../../test/pending-effects';
import { createWorkHolds, WorkHoldsProvider, type WorkHolds } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';
import { answer } from './unsaved-question.test-support';

// Inhaberbereich, Seite „Speisekarte“ mit der Zutatenpflege (Prototyp inhaber-speisekarte, ADR 0049 Punkt 8).
// Gelesen wird über die Karte, geschrieben je Zutat einzeln. Die Euro-Eingabe wird nur zum Senden in Cent
// gewandelt; jeder Betrag, der danach dasteht, kommt aus der Karte des Servers. API hereingereicht, ein Server im
// Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const PLAIN = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const OFF = '0b0b0b0b-0b0b-4b0b-8b0b-000000000003';
const COLA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000004';
const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const ONION = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const SAUCE_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000001';
const MUSHROOMS_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000002';
const NEW_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000099';

const SAUCE = 'Tomatensoße (erfunden)';
const MUSHROOMS = 'Champignons (erfunden)';
const CORN = 'Mais (erfunden)';
const FUNGHI_NAME = 'Pizza Funghi (erfunden)';

const CREDIT_ERROR = 'Bitte einen Betrag eingeben, zum Beispiel 1,50.';
const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';

interface Stored {
  readonly id: string;
  readonly name: string;
  readonly credit_cents: number;
}

function menuWith(ingredients: readonly Stored[]): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: [
      {
        id: PIZZA,
        name: 'Pizza (erfunden)',
        items: [
          {
            id: FUNGHI,
            name: FUNGHI_NAME,
            item_number: '23',
            available: true,
            variants: [
              { id: SMALL, name: 'klein', price_cents: 850 },
              { id: LARGE, name: 'groß', price_cents: 1150 },
            ],
            options: [
              {
                id: ONION,
                name: 'Zwiebeln (erfunden)',
                surcharges: [{ variant_id: SMALL, surcharge_cents: 120 }],
              },
            ],
            ingredients,
          },
          {
            id: PLAIN,
            name: 'Pizza Pur (erfunden)',
            item_number: '30',
            available: true,
            variants: [
              { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000003', name: 'klein', price_cents: 800 },
            ],
            options: [],
            ingredients: [],
          },
          {
            id: OFF,
            name: 'Pizza Aus (erfunden)',
            item_number: '31',
            available: false,
            variants: [
              { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000004', name: 'klein', price_cents: 900 },
            ],
            options: [],
            ingredients: [],
          },
        ],
      },
      {
        id: DRINKS,
        name: 'Getränke (erfunden)',
        items: [
          {
            id: COLA,
            name: 'Cola (erfunden)',
            item_number: null,
            available: true,
            variants: [
              { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000005', name: 'Standard', price_cents: 250 },
            ],
            options: [],
            ingredients: [],
          },
        ],
      },
    ],
    incomplete: [],
  });
}

const START: readonly Stored[] = [
  { id: SAUCE_ID, name: SAUCE, credit_cents: 0 },
  { id: MUSHROOMS_ID, name: MUSHROOMS, credit_cents: 120 },
];

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface FakeOptions {
  readonly ingredients?: readonly Stored[];
  readonly menu?: () => GetMenuResult | Promise<GetMenuResult>;
  // Antwort anstelle des Servers; `undefined`: Er nimmt die Änderung an, auch erst nach einem Warten.
  readonly create?: () => CreateIngredientOutcome | undefined | Promise<undefined>;
  readonly update?: () => IngredientCommandOutcome | undefined | Promise<undefined>;
  readonly archive?: () => IngredientCommandOutcome | undefined | Promise<undefined>;
}

// Ein Server im Speicher: Ohne Sondervorgabe nimmt er die Änderung an, und die Karte zeigt danach ihren Stand.
function fakeApi(options: FakeOptions = {}) {
  const state = { ingredients: [...(options.ingredients ?? START)] };
  const calls = {
    menu: 0,
    create: [] as { itemId: string; body: unknown }[],
    update: [] as { id: string; body: unknown }[],
    archive: [] as string[],
  };
  const api: OwnerMenuApi = {
    getMenu: () => {
      calls.menu += 1;
      return Promise.resolve(
        options.menu?.() ?? { status: 'ok', menu: menuWith(state.ingredients) },
      );
    },
    createIngredient: async (itemId, body) => {
      calls.create.push({ itemId, body });
      const special = await options.create?.();
      if (special !== undefined) return special;
      state.ingredients.push({ id: NEW_ID, name: body.name, credit_cents: body.credit_cents });
      return { status: 'ok', ingredientId: NEW_ID };
    },
    updateIngredient: async (id, body) => {
      calls.update.push({ id, body });
      const special = await options.update?.();
      if (special !== undefined) return special;
      state.ingredients = state.ingredients.map((i) =>
        i.id === id
          ? {
              ...i,
              name: body.name ?? i.name,
              credit_cents: body.credit_cents ?? i.credit_cents,
            }
          : i,
      );
      return { status: 'ok', changed: true };
    },
    archiveIngredient: async (id) => {
      calls.archive.push(id);
      const special = await options.archive?.();
      if (special !== undefined) return special;
      state.ingredients = state.ingredients.filter((i) => i.id !== id);
      return { status: 'ok', changed: true };
    },
    createOption: async () => ({ status: 'unclear' }),
    changeOptionPrices: async () => ({ status: 'unclear' }),
    archiveOption: async () => ({ status: 'unclear' }),
    restoreOption: async () => ({ status: 'unclear' }),
    createCategory: async () => ({ status: 'unclear' }),
    renameCategory: async () => ({ status: 'unclear' }),
    moveCategory: async () => ({ status: 'unclear' }),
    removeCategory: async () => ({ status: 'unclear' }),
    createSize: async () => ({ status: 'unclear' }),
    renameSize: async () => ({ status: 'unclear' }),
    moveSize: async () => ({ status: 'unclear' }),
    removeSize: async () => ({ status: 'unclear' }),
    setSizePrice: async () => ({ status: 'unclear' }),
    removeSizePrice: async () => ({ status: 'unclear' }),
    createChoiceGroup: async () => ({ status: 'unclear' }),
    renameChoiceGroup: async () => ({ status: 'unclear' }),
    removeChoiceGroup: async () => ({ status: 'unclear' }),
    createChoice: async () => ({ status: 'unclear' }),
    updateChoice: async () => ({ status: 'unclear' }),
    removeChoice: async () => ({ status: 'unclear' }),
    copyChoiceGroups: async () => ({ status: 'unclear' }),
    assignPriceSize: async () => ({ status: 'unclear' }),
    setSinglePrice: async () => ({ status: 'unclear' }),
    // Pflege der Gerichte selbst prüft OwnerShell.items.test.tsx; hier nur eine leere Liste ohne Abgenommenes.
    getMaintenance: () =>
      Promise.resolve({
        status: 'ok',
        maintenance: {
          categories: [
            { id: PIZZA, name: 'Pizza (erfunden)' },
            { id: DRINKS, name: 'Getränke (erfunden)' },
          ],
          archived: [],
          items: [],
        },
      }),
    createItem: () => Promise.resolve({ status: 'unclear' }),
    changePrices: () => Promise.resolve({ status: 'unclear' }),
    setAvailability: () => Promise.resolve({ status: 'unclear' }),
    archiveItem: () => Promise.resolve({ status: 'unclear' }),
    restoreItem: () => Promise.resolve({ status: 'unclear' }),
    changeDetails: () => Promise.resolve({ status: 'unclear' }),
    changeLegal: () => Promise.resolve({ status: 'unclear' }),
  };
  return { api, calls, state };
}

function renderPage(
  fake = fakeApi(),
  connection: ConnectionStatus = 'online',
  extra: { readonly holds?: WorkHolds } = {},
) {
  const onSessionExpired = vi.fn();
  const onSheetChange = vi.fn();
  const element = (status: ConnectionStatus) => (
    <WorkHoldsProvider value={extra.holds ?? createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={status}
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-06T17:38:00.000Z')}
        onSessionExpired={onSessionExpired}
        onSheetChange={onSheetChange}
      />
    </WorkHoldsProvider>
  );
  const view = render(element(connection));
  return {
    fake,
    onSessionExpired,
    onSheetChange,
    setConnection: (status: ConnectionStatus) => view.rerender(element(status)),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

function readable(text: string | null): string {
  return (text ?? '').replace(/\u00a0/g, ' ');
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

function row(name: string): HTMLElement {
  const label = within(sheet()).getByText(name);
  const found = label.closest('li');
  if (found === null) throw new Error('keine Zeile');
  return found;
}

function button(name: string | RegExp): HTMLElement {
  return within(sheet()).getByRole('button', { name });
}

async function openFunghi(): Promise<void> {
  const edit = await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` });
  fireEvent.click(edit);
  await screen.findByRole('dialog');
}

async function openNewForm(): Promise<void> {
  await openFunghi();
  fireEvent.click(button('Zutat anlegen'));
}

function type(label: string, value: string): void {
  fireEvent.change(within(sheet()).getByLabelText(label), { target: { value } });
}

function save(): void {
  fireEvent.click(button('Zutat speichern'));
}

describe('Speisekarte: Liste', () => {
  it('fokussiert die Überschrift und nennt Artikelzahl und was momentan aus ist', async () => {
    renderPage();
    const heading = await screen.findByRole('heading', { name: 'Speisekarte', level: 1 });
    expect(document.activeElement).toBe(heading);
    expect(await screen.findByText('4 Artikel · 1 momentan aus')).toBeDefined();
  });

  it('zeigt Kategorien mit Anzahl, Nummer, Name und Preisen vom Server', async () => {
    renderPage();
    const pizza = await screen.findByRole('region', { name: 'Pizza (erfunden)' });
    expect(within(pizza).getByText('3')).toBeDefined();
    const funghi = within(pizza).getByText(FUNGHI_NAME).closest('li');
    expect(funghi?.textContent).toContain('23');
    expect(readable(funghi?.textContent ?? null)).toContain('klein 8,50 € · groß 11,50 €');
    expect(within(pizza).getByText('momentan aus')).toBeDefined();
  });

  it('nennt bei einem Artikel ohne Größen nur den Preis, nicht den internen Namen', async () => {
    renderPage();
    const drinks = await screen.findByRole('region', { name: 'Getränke (erfunden)' });
    expect(readable(drinks.textContent)).toContain('2,50 €');
    expect(drinks.textContent).not.toContain('Standard');
  });

  it('sucht nach Name und genauer Nummer und sagt, wenn nichts passt', async () => {
    renderPage();
    const search = await screen.findByRole('searchbox', { name: 'Artikel suchen' });

    fireEvent.change(search, { target: { value: 'funghi' } });
    expect(screen.getByText(FUNGHI_NAME)).toBeDefined();
    expect(screen.queryByText('Cola (erfunden)')).toBeNull();

    fireEvent.change(search, { target: { value: '30' } });
    expect(screen.getByText('Pizza Pur (erfunden)')).toBeDefined();
    expect(screen.queryByText(FUNGHI_NAME)).toBeNull();

    fireEvent.change(search, { target: { value: 'gibt es nicht' } });
    expect(screen.getByText('Nichts gefunden.')).toBeDefined();
  });

  it('filtert nach Kategorie, die gewählte trägt mehr als die Fläche', async () => {
    renderPage();
    await screen.findByText(FUNGHI_NAME);
    const group = screen.getByRole('group', { name: 'Kategorie' });
    expect(within(group).getByRole('button', { name: 'Alle' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    fireEvent.click(within(group).getByRole('button', { name: 'Getränke (erfunden)' }));

    expect(screen.queryByText(FUNGHI_NAME)).toBeNull();
    expect(screen.getByText('Cola (erfunden)')).toBeDefined();
    expect(
      within(group).getByRole('button', { name: 'Getränke (erfunden)' }).querySelector('svg'),
    ).not.toBeNull();
  });

  it('sagt ehrlich, wenn es noch keine Artikel gibt', async () => {
    renderPage(
      fakeApi({ menu: () => ({ status: 'ok', menu: { categories: [], incomplete: [] } }) }),
    );
    expect(await screen.findByRole('heading', { name: 'Noch keine Artikel' })).toBeDefined();
  });

  it('nennt Artikel, die wegen unvollständiger Pflege fehlen, mit ihrer Anzahl', async () => {
    const menu = menuWith(START);
    renderPage(
      fakeApi({
        menu: () => ({
          status: 'ok',
          menu: {
            ...menu,
            incomplete: [{ item_id: '0b0b0b0b-0b0b-4b0b-8b0b-000000000077', problem: 'no_size' }],
          },
        }),
      }),
    );
    expect(
      await screen.findByText('1 Artikel fehlt wegen unvollständiger Pflege der Karte.'),
    ).toBeDefined();
  });

  it('bietet nach einem Ladefehler „Erneut versuchen“ und kein leeres Bild', async () => {
    let failing = true;
    renderPage(
      fakeApi({
        menu: () => (failing ? { status: 'error' } : { status: 'ok', menu: menuWith(START) }),
      }),
    );
    expect(await screen.findByText('Die Karte lädt gerade nicht.')).toBeDefined();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText(FUNGHI_NAME)).toBeDefined();
  });

  it('übergibt eine abgelaufene Sitzung beim Laden an die Anmeldung', async () => {
    const page = renderPage(fakeApi({ menu: () => ({ status: 'session_expired' }) }));
    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalled());
  });
});

describe('Speisekarte: Blatt eines Gerichts', () => {
  it('öffnet als Dialog, Fokus auf „Zurück“, die Seite dahinter ist inert und die Hülle erfährt es', async () => {
    const page = renderPage();
    await openFunghi();

    expect(sheet().getAttribute('aria-modal')).toBe('true');
    expect(within(sheet()).getByRole('heading', { name: FUNGHI_NAME })).toBeDefined();
    expect(sheet().textContent).toContain('Nummer 23 · Pizza (erfunden)');
    await waitFor(() => expect(document.activeElement).toBe(button('Zurück')));
    expect(screen.getByRole('main', { hidden: true }).hasAttribute('inert')).toBe(true);
    await waitFor(() => expect(page.onSheetChange).toHaveBeenLastCalledWith(true));
  });

  it('zeigt die Zutaten mit ihrem Ausgleich, den Hinweis und das Beispiel', async () => {
    renderPage();
    await openFunghi();

    expect(within(sheet()).getByText('Zutaten (2)')).toBeDefined();
    expect(readable(row(MUSHROOMS).textContent)).toContain('Ausgleich 1,20 €');
    expect(readable(row(SAUCE).textContent)).toContain('Ausgleich 0,00 €');
    expect(sheet().textContent).toContain(
      'Fällt eine Zutat weg und kommt ein Extra dazu, wird der Ausgleich vom Aufpreis abgezogen; nur Weglassen macht nie billiger.',
    );
    expect(within(sheet()).getByText('Beispiel')).toBeDefined();
    expect(within(sheet()).getByText('Aufschlag')).toBeDefined();
  });

  it('sagt bei einem Gericht ohne Extras und ohne Zutaten, was das bedeutet', async () => {
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Bearbeiten: Pizza Pur (erfunden)' }),
    );
    await screen.findByRole('dialog');

    expect(within(sheet()).getByText('Ohne Extras greift der Ausgleich hier nicht.')).toBeDefined();
    expect(
      within(sheet()).getByText('Noch keine Zutaten. Die Annahme kann dann nichts weglassen.'),
    ).toBeDefined();
    expect(within(sheet()).queryByText('Beispiel')).toBeNull();
  });

  it('schließt mit Escape und „Zurück“, der Fokus kehrt zu „Bearbeiten“ zurück', async () => {
    const page = renderPage();
    await openFunghi();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    const edit = screen.getByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` });
    await waitFor(() => expect(document.activeElement).toBe(edit));
    await waitFor(() => expect(page.onSheetChange).toHaveBeenLastCalledWith(false));

    fireEvent.click(edit);
    fireEvent.click(await screen.findByRole('button', { name: 'Zurück' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Zutat anlegen', () => {
  it('öffnet das Formular mit Fokus auf dem Namen und vorbelegtem Ausgleich', async () => {
    renderPage();
    await openNewForm();

    expect(within(sheet()).getByRole('heading', { name: 'Neue Zutat' })).toBeDefined();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sheet()).getByLabelText('Name')),
    );
    const credit = within(sheet()).getByLabelText('Ausgleich in €');
    expect(credit).toHaveProperty('value', '0,00');
    expect(within(sheet()).getByLabelText('Name').getAttribute('maxlength')).toBe('100');
    expect(button('Abbrechen')).toBeDefined();
    expect(within(sheet()).queryByRole('button', { name: 'Entfernen' })).toBeNull();
  });

  it('sendet Name und Betrag in Cent an das Gericht und zeigt danach den Stand des Servers', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openNewForm();
    type('Name', `  ${CORN} `);
    type('Ausgleich in €', '1,15');
    save();

    await within(sheet()).findByText('Zutaten (3)');
    expect(fake.calls.create).toEqual([
      { itemId: FUNGHI, body: { name: CORN, credit_cents: 115 } },
    ]);
    expect(readable(row(CORN).textContent)).toContain('Ausgleich 1,15 €');
    expect(row(CORN).textContent).toContain('Gespeichert');
    expect(
      await screen.findByText(`${CORN} angelegt. Gilt ab sofort für neue Bestellungen.`, {
        selector: '.toast',
      }),
    ).toBeDefined();
    await waitFor(() => expect(fake.calls.menu).toBe(2));
    await waitFor(() => expect(document.activeElement).toBe(button(`Ändern: ${CORN}`)));
  });

  it('rechnet Euro ohne Gleitkomma in Cent um', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openNewForm();
    type('Name', CORN);
    type('Ausgleich in €', '19,99');
    save();
    await waitFor(() =>
      expect(fake.calls.create[0]?.body).toEqual({ name: CORN, credit_cents: 1999 }),
    );
  });

  it('zeigt während des Speicherns die Zeile mit „Wird gespeichert“ und sperrt anderes mit Grund', async () => {
    const gate = deferred<undefined>();
    const fake = fakeApi({ create: () => gate.promise });
    renderPage(fake);
    await openNewForm();
    type('Name', CORN);
    type('Ausgleich in €', '1,20');
    save();

    expect(row(CORN).textContent).toContain('Wird gespeichert');
    expect(readable(row(CORN).textContent)).toContain('Ausgleich 1,20 €');
    const lock = button(/^Zutat anlegen/);
    expect(lock.getAttribute('aria-disabled')).toBe('true');
    expect(lock.textContent).toContain('Wird gerade gespeichert.');
    fireEvent.click(lock);
    expect(within(sheet()).queryByRole('heading', { name: 'Neue Zutat' })).toBeNull();

    await act(async () => {
      gate.resolve(undefined);
      await gate.promise;
    });
    await waitFor(() => expect(button('Zutat anlegen').hasAttribute('aria-disabled')).toBe(false));
  });

  it('sendet bei doppeltem Tipp nur einmal', async () => {
    const gate = deferred<undefined>();
    const fake = fakeApi({ create: () => gate.promise });
    renderPage(fake);
    await openNewForm();
    type('Name', CORN);
    const saveButton = button('Zutat speichern');
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);
    expect(fake.calls.create).toHaveLength(1);
    await act(async () => {
      gate.resolve(undefined);
      await gate.promise;
    });
  });

  it('verlangt einen Namen und sendet ohne ihn nichts', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openNewForm();
    type('Name', '   ');
    save();

    expect(await within(sheet()).findByText('Bitte einen Namen eingeben.')).toBeDefined();
    const field = within(sheet()).getByLabelText('Name');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(fake.calls.create).toHaveLength(0);
  });

  it.each(['1,2x', '', '-1', '1,234', '1.000,00'])(
    'weist den Betrag „%s“ ab und sendet nichts',
    async (credit) => {
      const fake = fakeApi();
      renderPage(fake);
      await openNewForm();
      type('Name', CORN);
      type('Ausgleich in €', credit);
      save();

      expect(await within(sheet()).findByText(CREDIT_ERROR)).toBeDefined();
      const field = within(sheet()).getByLabelText('Ausgleich in €');
      expect(field.getAttribute('aria-invalid')).toBe('true');
      await waitFor(() => expect(document.activeElement).toBe(field));
      expect(fake.calls.create).toHaveLength(0);
    },
  );

  it('sagt bei name_taken am Feld, dass es den Namen schon gibt, und behält die Eingabe', async () => {
    const fake = fakeApi({ create: () => ({ status: 'name_taken' }) });
    renderPage(fake);
    await openNewForm();
    type('Name', 'champignons (erfunden)');
    type('Ausgleich in €', '1,20');
    save();

    const error = await within(sheet()).findByText(
      'champignons (erfunden) gibt es bei diesem Gericht schon.',
    );
    expect(error.getAttribute('role')).toBe('alert');
    const field = within(sheet()).getByLabelText('Name');
    expect(field).toHaveProperty('value', 'champignons (erfunden)');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(within(sheet()).getByLabelText('Ausgleich in €')).toHaveProperty('value', '1,20');
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('speichert mit Enter im Feld und bricht mit Escape nur die Zutat ab, nicht das Blatt', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openNewForm();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeDefined();
    expect(within(sheet()).queryByRole('heading', { name: 'Neue Zutat' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button('Zutat anlegen')));

    fireEvent.click(button('Zutat anlegen'));
    type('Name', CORN);
    fireEvent.keyDown(within(sheet()).getByLabelText('Name'), { key: 'Enter' });
    await waitFor(() => expect(fake.calls.create).toHaveLength(1));
  });

  it('nimmt beim Eintritt ins Betragsfeld die Vorbelegung, damit Tippen sie ersetzt', async () => {
    renderPage();
    await openNewForm();
    const credit = within(sheet()).getByLabelText('Ausgleich in €');
    if (!(credit instanceof HTMLInputElement)) throw new Error('kein Feld');
    const select = vi.spyOn(credit, 'select');
    fireEvent.focus(credit);
    expect(select).toHaveBeenCalled();
  });

  it('hält eine offene Eingabe gegen ein Neuladen fest', async () => {
    const holds = createWorkHolds();
    renderPage(fakeApi(), 'online', { holds });
    await openFunghi();
    expect(holds.isHeld()).toBe(false);
    fireEvent.click(button('Zutat anlegen'));
    await waitFor(() => expect(holds.isHeld()).toBe(true));
    fireEvent.click(button('Abbrechen'));
    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });

  it('bringt das Speichern zu Ende, auch wenn das Blatt inzwischen zu ist', async () => {
    const gate = deferred<undefined>();
    const fake = fakeApi({ create: () => gate.promise });
    renderPage(fake);
    await openNewForm();
    type('Name', CORN);
    save();
    fireEvent.click(button('Zurück'));
    expect(screen.queryByRole('dialog')).toBeNull();

    await act(async () => {
      gate.resolve(undefined);
      await gate.promise;
    });
    expect(
      await screen.findByText(`${CORN} angelegt. Gilt ab sofort für neue Bestellungen.`, {
        selector: '.toast',
      }),
    ).toBeDefined();
    await openFunghi();
    expect(row(CORN)).toBeDefined();
  });
});

describe('Zutat ändern', () => {
  async function openEdit(): Promise<void> {
    await openFunghi();
    fireEvent.click(button(`Ändern: ${MUSHROOMS}`));
  }

  it('füllt das Formular vor und nennt die Zutat in der Überschrift', async () => {
    renderPage();
    await openEdit();

    expect(within(sheet()).getByRole('heading', { name: `${MUSHROOMS} ändern` })).toBeDefined();
    expect(within(sheet()).getByLabelText('Name')).toHaveProperty('value', MUSHROOMS);
    expect(within(sheet()).getByLabelText('Ausgleich in €')).toHaveProperty('value', '1,20');
  });

  it('sendet die Änderung an die Zutat und zeigt den neuen Stand', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openEdit();
    type('Ausgleich in €', '0,50');
    save();

    await waitFor(() => expect(readable(row(MUSHROOMS).textContent)).toContain('Ausgleich 0,50 €'));
    expect(fake.calls.update).toEqual([
      { id: MUSHROOMS_ID, body: { name: MUSHROOMS, credit_cents: 50 } },
    ]);
    expect(
      await screen.findByText(`${MUSHROOMS} gespeichert. Gilt ab sofort für neue Bestellungen.`, {
        selector: '.toast',
      }),
    ).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(button(`Ändern: ${MUSHROOMS}`)));
  });

  it('bricht nach der Rückfrage ab, ohne etwas zu senden, und bringt den Fokus zurück zur Zeile', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openEdit();
    type('Ausgleich in €', '9,99');
    fireEvent.click(button('Abbrechen'));
    answer('Verwerfen');

    expect(fake.calls.update).toHaveLength(0);
    expect(readable(row(MUSHROOMS).textContent)).toContain('Ausgleich 1,20 €');
    await waitFor(() => expect(document.activeElement).toBe(button(`Ändern: ${MUSHROOMS}`)));
  });

  it('sagt bei name_taken am Feld, dass es den Namen schon gibt', async () => {
    renderPage(fakeApi({ update: () => ({ status: 'name_taken' }) }));
    await openEdit();
    type('Name', SAUCE);
    save();
    expect(
      await within(sheet()).findByText(`${SAUCE} gibt es bei diesem Gericht schon.`),
    ).toBeDefined();
    expect(within(sheet()).getByLabelText('Name')).toHaveProperty('value', SAUCE);
  });

  it('sperrt andere Zeilen, solange eine Zutat offen ist, und nennt den Grund', async () => {
    renderPage();
    await openEdit();
    const other = button(new RegExp(`^Ändern: ${SAUCE.replace(/[()]/g, '\\$&')}`));
    expect(other.getAttribute('aria-disabled')).toBe('true');
    expect(other.textContent).toContain('Erst diese Zutat speichern oder abbrechen.');
    fireEvent.click(other);
    expect(within(sheet()).getByRole('heading', { name: `${MUSHROOMS} ändern` })).toBeDefined();
  });
});

describe('Zutat entfernen', () => {
  async function askRemove(): Promise<void> {
    await openFunghi();
    fireEvent.click(button(`Ändern: ${MUSHROOMS}`));
    fireEvent.click(button('Entfernen'));
  }

  it('fragt nach, sagt, dass aufgenommene Bestellungen bleiben, und steht zuerst auf der sicheren Wahl', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await askRemove();

    expect(within(sheet()).getByText(`${MUSHROOMS} entfernen?`)).toBeDefined();
    expect(within(sheet()).getByText('Aufgenommene Bestellungen ändern sich nicht.')).toBeDefined();
    expect(fake.calls.archive).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(button('Abbrechen')));
  });

  it('nimmt die Zutat nach dem Ja aus der Liste und sagt, dass Bestellungen bleiben', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await askRemove();
    fireEvent.click(button('Entfernen'));

    await within(sheet()).findByText('Zutaten (1)');
    expect(fake.calls.archive).toEqual([MUSHROOMS_ID]);
    expect(within(sheet()).queryByText(MUSHROOMS)).toBeNull();
    expect(
      await screen.findByText(
        `${MUSHROOMS} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`,
        { selector: '.toast' },
      ),
    ).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(button('Zutat anlegen')));
  });

  it('zeigt während des Entfernens „Wird entfernt“', async () => {
    const gate = deferred<undefined>();
    renderPage(fakeApi({ archive: () => gate.promise }));
    await askRemove();
    fireEvent.click(button('Entfernen'));

    expect(row(MUSHROOMS).textContent).toContain('Wird entfernt');
    await act(async () => {
      gate.resolve(undefined);
      await gate.promise;
    });
  });

  it('kehrt mit „Abbrechen“ zum Formular zurück und entfernt nichts', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await askRemove();
    fireEvent.click(button('Abbrechen'));

    expect(within(sheet()).getByRole('heading', { name: `${MUSHROOMS} ändern` })).toBeDefined();
    expect(fake.calls.archive).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(button('Entfernen')));
  });

  it('führt nach einer unklaren Antwort zurück, und ein zweites Entfernen schadet nicht', async () => {
    let lost = true;
    const fake = fakeApi({
      archive: () => {
        if (!lost) return undefined;
        lost = false;
        return { status: 'unclear' };
      },
    });
    renderPage(fake);
    await askRemove();
    fireEvent.click(button('Entfernen'));

    expect(await within(sheet()).findByRole('alert')).toBeDefined();
    fireEvent.click(button('Entfernen'));
    await within(sheet()).findByText('Zutaten (1)');
    expect(fake.calls.archive).toEqual([MUSHROOMS_ID, MUSHROOMS_ID]);
  });
});

describe('ohne Verbindung', () => {
  it('sagt, von wann der Stand ist und dass Ändern erst mit Verbindung geht', async () => {
    const page = renderPage();
    await screen.findByText(FUNGHI_NAME);
    page.setConnection('offline');

    const note = await screen.findByText('Keine Verbindung');
    expect(note.closest('.note--error')?.textContent).toContain(
      'Angezeigt ist der Stand von 19:38. Ändern geht erst wieder mit Verbindung.',
    );
  });

  it('sperrt Anlegen und Ändern sichtbar mit Grund, die Knöpfe bleiben antippbar', async () => {
    const fake = fakeApi();
    const page = renderPage(fake);
    await screen.findByText(FUNGHI_NAME);
    page.setConnection('offline');
    await openFunghi();

    const add = button(/^Zutat anlegen/);
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.hasAttribute('disabled')).toBe(false);
    expect(add.textContent).toContain(OFFLINE_WHY);
    const change = button(new RegExp(`^Ändern: ${MUSHROOMS.replace(/[()]/g, '\\$&')}`));
    expect(change.getAttribute('aria-disabled')).toBe('true');
    expect(sheet().querySelector('.blocked')?.textContent).toBe(OFFLINE_WHY);

    fireEvent.click(add);
    expect(within(sheet()).queryByRole('heading', { name: 'Neue Zutat' })).toBeNull();
    expect(await screen.findByText(OFFLINE_WHY, { selector: '.toast' })).toBeDefined();
    fireEvent.click(change);
    expect(within(sheet()).queryByLabelText('Name')).toBeNull();
    expect(fake.calls.create).toHaveLength(0);
  });

  it('behält ein offenes Formular, sperrt aber das Speichern', async () => {
    const fake = fakeApi();
    const page = renderPage(fake);
    await openNewForm();
    type('Name', CORN);
    page.setConnection('offline');

    const saveButton = button(/^Zutat speichern/);
    expect(saveButton.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(saveButton);
    fireEvent.keyDown(within(sheet()).getByLabelText('Name'), { key: 'Enter' });

    expect(fake.calls.create).toHaveLength(0);
    expect(within(sheet()).getByLabelText('Name')).toHaveProperty('value', CORN);
  });

  it('sagt bei gestörtem Server dasselbe mit seinem Grund', async () => {
    const page = renderPage();
    await screen.findByText(FUNGHI_NAME);
    page.setConnection('degraded');

    expect(await screen.findByText('Server gestört')).toBeDefined();
    await openFunghi();
    expect(button(/^Zutat anlegen/).textContent).toContain(
      'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.',
    );
  });

  it('sagt beim ersten Laden ohne Verbindung, dass die Karte von selbst kommt, und lädt bei der Rückkehr', async () => {
    let failing = true;
    const fake = fakeApi({
      menu: () => (failing ? { status: 'network' } : { status: 'ok', menu: menuWith(START) }),
    });
    const page = renderPage(fake, 'offline');

    expect(
      await screen.findByText(
        'Die Karte lädt ohne Verbindung nicht. Sie kommt, sobald wieder Verbindung da ist.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();

    failing = false;
    page.setConnection('online');
    expect(await screen.findByText(FUNGHI_NAME)).toBeDefined();
  });

  it('lädt nach der Rückkehr den Stand neu, die Sperren fallen', async () => {
    const fake = fakeApi();
    const page = renderPage(fake);
    await screen.findByText(FUNGHI_NAME);
    expect(fake.calls.menu).toBe(1);

    page.setConnection('offline');
    await screen.findByText('Keine Verbindung');
    page.setConnection('online');

    await waitFor(() => expect(fake.calls.menu).toBe(2));
    expect(screen.queryByText('Keine Verbindung')).toBeNull();
  });
});

describe('Antwort des Servers', () => {
  it('behält nach verlorener Antwort die Eingabe, lädt neu und sagt, dass Wiederholen nicht schadet', async () => {
    let lost = true;
    const fake = fakeApi({
      update: () => {
        if (!lost) return undefined;
        lost = false;
        return { status: 'unclear' };
      },
    });
    renderPage(fake);
    await openFunghi();
    fireEvent.click(button(`Ändern: ${MUSHROOMS}`));
    type('Ausgleich in €', '0,50');
    save();

    const alert = await within(sheet()).findByRole('alert');
    expect(alert.textContent).toBe(
      'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal speichern schadet nicht.',
    );
    expect(within(sheet()).getByLabelText('Ausgleich in €')).toHaveProperty('value', '0,50');
    await waitFor(() => expect(fake.calls.menu).toBe(2));

    save();
    await waitFor(() => expect(readable(row(MUSHROOMS).textContent)).toContain('Ausgleich 0,50 €'));
    expect(fake.calls.update).toHaveLength(2);
  });

  it('nennt eine Bremse des Servers mit der Wartezeit und behält die Eingabe', async () => {
    renderPage(fakeApi({ create: () => ({ status: 'rate_limited', retryAfterSeconds: 30 }) }));
    await openNewForm();
    type('Name', CORN);
    save();

    const alert = await within(sheet()).findByRole('alert');
    expect(alert.textContent).toBe(
      'Gerade zu viele Änderungen. In 30 Sekunden noch einmal speichern.',
    );
    expect(within(sheet()).getByLabelText('Name')).toHaveProperty('value', CORN);
  });

  it('sagt bei einer Ablehnung, dass man das nicht darf', async () => {
    renderPage(fakeApi({ create: () => ({ status: 'forbidden' }) }));
    await openNewForm();
    type('Name', CORN);
    save();
    const alert = await within(sheet()).findByRole('alert');
    expect(alert.textContent).toBe('Das darfst du nicht.');
  });

  it('räumt eine Zutat weg, die es nicht mehr gibt, und sagt es', async () => {
    const fake = fakeApi({ update: () => ({ status: 'not_found' }) });
    renderPage(fake);
    await openFunghi();
    fireEvent.click(button(`Ändern: ${MUSHROOMS}`));
    fake.state.ingredients = fake.state.ingredients.filter((i) => i.id !== MUSHROOMS_ID);
    save();

    expect(
      await screen.findByText('Das gibt es nicht mehr. Die Liste ist neu geladen.', {
        selector: '.toast',
      }),
    ).toBeDefined();
    await within(sheet()).findByText('Zutaten (1)');
    expect(within(sheet()).queryByRole('heading', { name: `${MUSHROOMS} ändern` })).toBeNull();
  });

  it('schließt das Blatt, wenn das Gericht nicht mehr auf der Karte steht', async () => {
    let gone = false;
    const fake = fakeApi({
      create: () => ({ status: 'not_found' }),
      menu: () =>
        gone
          ? { status: 'ok', menu: { categories: [], incomplete: [] } }
          : { status: 'ok', menu: menuWith(START) },
    });
    renderPage(fake);
    await openNewForm();
    type('Name', CORN);
    gone = true;
    save();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const heading = screen.getByRole('heading', { name: 'Speisekarte', level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('übergibt eine abgelaufene Sitzung beim Schreiben an die Anmeldung', async () => {
    const page = renderPage(fakeApi({ create: () => ({ status: 'session_expired' }) }));
    await openNewForm();
    type('Name', CORN);
    save();
    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalled());
  });

  it('sagt das Ergebnis im Blatt an, nicht nur außerhalb des Dialogs', async () => {
    renderPage();
    await openNewForm();
    type('Name', CORN);
    save();
    await within(sheet()).findByText('Zutaten (3)');
    const region = within(sheet())
      .getAllByRole('status')
      .find((node) => node.textContent?.includes('angelegt'));
    expect(region).toBeDefined();
  });
});

// Ein Tipp oder eine Antwort, bevor die Effekte des letzten Zeichnens gelaufen sind.
function setupPending(fake: ReturnType<typeof fakeApi>) {
  const holds = createWorkHolds();
  return renderForPendingEffects(() => (
    <WorkHoldsProvider value={holds}>
      <OwnerShell
        api={fake.api}
        connection="online"
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-06T17:38:00.000Z')}
        onSessionExpired={() => undefined}
        onSheetChange={() => undefined}
      />
    </WorkHoldsProvider>
  ));
}

describe('Fokus mit ausstehenden Effekten', () => {
  it('geht beim Schließen des Blatts zurück auf den Knopf des Gerichts', async () => {
    const { tapBeforeEffects } = setupPending(fakeApi());
    await openFunghi();

    await tapBeforeEffects(() => button('Zurück').click());

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }),
    );
  });

  it('geht mit „Zutat anlegen“ in das Namensfeld', async () => {
    const { tapBeforeEffects } = setupPending(fakeApi());
    await openFunghi();

    await tapBeforeEffects(() => button('Zutat anlegen').click());

    expect(document.activeElement).toBe(within(sheet()).getByLabelText('Name'));
  });

  it('geht mit „Abbrechen“ zurück auf „Zutat anlegen“', async () => {
    const { tapBeforeEffects } = setupPending(fakeApi());
    await openNewForm();

    await tapBeforeEffects(() => button('Abbrechen').click());

    expect(document.activeElement).toBe(button('Zutat anlegen'));
  });
});
