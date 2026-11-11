import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  type ChangeMenuOptionPricesBody,
  type CreateMenuOptionBody,
  type MenuMaintenance,
  type OrderingMenu,
} from '@fluvo/schemas';
import type {
  CreateOptionOutcome,
  MaintenanceResult,
  OptionCommandOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';

// Extras je Größe im Blatt des Gerichts (Prototyp inhaber-speisekarte, Abschnitt „Extras und Aufpreise“, FA-12):
// Aufpreis je Größe ändern mit dem gemeinsamen „Speichern“, ein Extra anlegen, entfernen und wiederherstellen. Die
// Euro-Eingabe wird nur zum Senden in Cent gewandelt; was danach dasteht, kommt vom Server. Ein Server im Speicher,
// erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const CHEESE = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const NEW_OPTION = '0d0d0d0d-0d0d-4d0d-8d0d-000000000099';
// Größen der Kategorie (ADR 0054); „Party“ hat noch keinen Preis.
const SIZE_SMALL = '0e0e0e0e-0e0e-4e0e-8e0e-000000000001';
const SIZE_LARGE = '0e0e0e0e-0e0e-4e0e-8e0e-000000000002';
const SIZE_PARTY = '0e0e0e0e-0e0e-4e0e-8e0e-000000000003';

const FUNGHI_NAME = 'Pizza Funghi (erfunden)';
const CHEESE_NAME = 'Käse (erfunden)';
const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const AMOUNT_ERROR = 'Bitte einen Betrag eingeben, zum Beispiel 10,50.';

interface Extra {
  readonly id: string;
  readonly name: string;
  readonly removed: boolean;
  readonly surcharges: readonly { variant_id: string; surcharge_cents: number }[];
}

function menuOf(extras: readonly Extra[]): OrderingMenu {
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
            options: extras
              .filter((e) => !e.removed)
              .map((e) => ({ id: e.id, name: e.name, surcharges: e.surcharges })),
            ingredients: [],
          },
        ],
      },
    ],
    incomplete: [],
  });
}

function maintenanceOf(extras: readonly Extra[]): MenuMaintenance {
  return {
    categories: [
      {
        id: PIZZA,
        name: 'Pizza (erfunden)',
        sizes: [
          { id: SIZE_SMALL, name: 'klein' },
          { id: SIZE_LARGE, name: 'groß' },
          { id: SIZE_PARTY, name: 'Party' },
        ],
      },
    ],
    archived: [],
    items: [
      {
        id: FUNGHI,
        tax_rate: 'reduced',
        allergens: [],
        removed_options: extras.filter((e) => e.removed).map((e) => ({ id: e.id, name: e.name })),
        sizes: [
          { variant_id: SMALL, size_id: SIZE_SMALL },
          { variant_id: LARGE, size_id: SIZE_LARGE },
        ],
      },
    ],
  };
}

interface FakeOptions {
  readonly create?: () => CreateOptionOutcome | undefined;
  readonly prices?: () => OptionCommandOutcome | undefined;
  readonly restore?: () => OptionCommandOutcome | undefined;
  readonly maintenance?: () => MaintenanceResult;
  // Gesetzt: Das Anlegen antwortet erst, wenn das Versprechen erfüllt ist.
  readonly createWait?: Promise<void>;
}

function fakeApi(options: FakeOptions = {}) {
  let extras: Extra[] = [
    {
      id: CHEESE,
      name: CHEESE_NAME,
      removed: false,
      surcharges: [
        { variant_id: SMALL, surcharge_cents: 100 },
        { variant_id: LARGE, surcharge_cents: 150 },
      ],
    },
  ];
  const change = (id: string, f: (e: Extra) => Extra) => {
    extras = extras.map((e) => (e.id === id ? f(e) : e));
  };
  const calls = {
    sizePrice: [] as { id: string; body: unknown }[],
    create: [] as { itemId: string; body: CreateMenuOptionBody }[],
    optionPrices: [] as { id: string; body: ChangeMenuOptionPricesBody }[],
    itemPrices: [] as unknown[],
    archive: [] as string[],
    restore: [] as string[],
  };
  const api: OwnerMenuApi = {
    getMenu: () => Promise.resolve({ status: 'ok', menu: menuOf(extras) }),
    getMaintenance: () =>
      Promise.resolve(
        options.maintenance?.() ?? { status: 'ok', maintenance: maintenanceOf(extras) },
      ),
    createItem: () => Promise.resolve({ status: 'unclear' }),
    changePrices: (_id, body) => {
      calls.itemPrices.push(body);
      return Promise.resolve({ status: 'ok', changed: true });
    },
    changeDetails: () => Promise.resolve({ status: 'unclear' }),
    changeLegal: () => Promise.resolve({ status: 'unclear' }),
    setAvailability: () => Promise.resolve({ status: 'unclear' }),
    archiveItem: () => Promise.resolve({ status: 'unclear' }),
    restoreItem: () => Promise.resolve({ status: 'unclear' }),
    createIngredient: () => Promise.resolve({ status: 'unclear' }),
    updateIngredient: () => Promise.resolve({ status: 'unclear' }),
    archiveIngredient: () => Promise.resolve({ status: 'unclear' }),
    createOption: async (itemId, body) => {
      calls.create.push({ itemId, body });
      if (options.createWait !== undefined) await options.createWait;
      const special = options.create?.();
      if (special !== undefined) return Promise.resolve(special);
      extras.push({ id: NEW_OPTION, name: body.name, removed: false, surcharges: body.surcharges });
      return Promise.resolve({ status: 'ok', optionId: NEW_OPTION });
    },
    changeOptionPrices: (id, body) => {
      calls.optionPrices.push({ id, body });
      const special = options.prices?.();
      if (special !== undefined) return Promise.resolve(special);
      change(id, (e) => ({
        ...e,
        surcharges: e.surcharges.map(
          (s) => body.surcharges.find((n) => n.variant_id === s.variant_id) ?? s,
        ),
      }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    archiveOption: (id) => {
      calls.archive.push(id);
      change(id, (e) => ({ ...e, removed: true }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    restoreOption: (id) => {
      calls.restore.push(id);
      const special = options.restore?.();
      if (special !== undefined) return Promise.resolve(special);
      change(id, (e) => ({ ...e, removed: false }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    createCategory: () => Promise.resolve({ status: 'unclear' }),
    renameCategory: () => Promise.resolve({ status: 'unclear' }),
    moveCategory: () => Promise.resolve({ status: 'unclear' }),
    removeCategory: () => Promise.resolve({ status: 'unclear' }),
    createSize: () => Promise.resolve({ status: 'unclear' }),
    renameSize: () => Promise.resolve({ status: 'unclear' }),
    moveSize: () => Promise.resolve({ status: 'unclear' }),
    removeSize: () => Promise.resolve({ status: 'unclear' }),
    setSizePrice: (id, body) => {
      calls.sizePrice.push({ id, body });
      return Promise.resolve({ status: 'ok', changed: true, variantId: NEW_OPTION });
    },
    removeSizePrice: () => Promise.resolve({ status: 'unclear' }),
    createChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    renameChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    removeChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    createChoice: () => Promise.resolve({ status: 'unclear' }),
    updateChoice: () => Promise.resolve({ status: 'unclear' }),
    removeChoice: () => Promise.resolve({ status: 'unclear' }),
    copyChoiceGroups: () => Promise.resolve({ status: 'unclear' }),
    assignPriceSize: () => Promise.resolve({ status: 'unclear' }),
    setSinglePrice: () => Promise.resolve({ status: 'unclear' }),
  };
  return { api, calls };
}

function renderPage(fake = fakeApi(), connection: ConnectionStatus = 'online') {
  render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={connection}
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>,
  );
  return fake;
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

async function openExtras(): Promise<HTMLDetailsElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }));
  await screen.findByRole('dialog');
  const summary = await within(sheet()).findByText(/^Extras und Aufpreise/);
  const details = summary.closest('details');
  if (details === null) throw new Error('kein Abschnitt Extras');
  details.open = true;
  fireEvent(details, new Event('toggle'));
  return details;
}

function field(label: string): HTMLInputElement {
  const input = within(sheet()).getByLabelText(label);
  if (!(input instanceof HTMLInputElement)) throw new Error('kein Eingabefeld');
  return input;
}

function type(label: string, value: string): void {
  fireEvent.change(field(label), { target: { value } });
}

function press(name: string | RegExp): void {
  fireEvent.click(within(sheet()).getByRole('button', { name }));
}

describe('Speisekarte: Extras und Aufpreise', () => {
  it('zeigt die Extras zugeklappt mit Anzahl und je Größe den Aufpreis vom Server', async () => {
    renderPage();
    const details = await openExtras();
    expect(details.querySelector('summary')?.textContent).toContain('Extras und Aufpreise (1)');
    expect(within(details).getByRole('heading', { name: CHEESE_NAME })).toBeTruthy();
    expect(within(details).getByText('Der Aufpreis gilt je Größe.')).toBeTruthy();
    expect(field(`Klein in €: ${CHEESE_NAME}`).value).toBe('1,00');
    expect(field(`Groß in €: ${CHEESE_NAME}`).value).toBe('1,50');
  });

  it('schickt mit „Speichern“ nur den geänderten Aufpreis in Cent und schließt das Blatt', async () => {
    const fake = renderPage();
    await openExtras();
    type(`Groß in €: ${CHEESE_NAME}`, '1,80');
    press('Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.optionPrices).toEqual([
      { id: CHEESE, body: { surcharges: [{ variant_id: LARGE, surcharge_cents: 180 }] } },
    ]);
    expect(fake.calls.itemPrices).toEqual([]);
  });

  it('lehnt einen Aufpreis, der kein Betrag ist, am Feld ab und schickt nichts', async () => {
    const fake = renderPage();
    await openExtras();
    type(`Klein in €: ${CHEESE_NAME}`, '1,0x');
    press('Speichern');
    const input = field(`Klein in €: ${CHEESE_NAME}`);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      AMOUNT_ERROR,
    );
    expect(document.activeElement).toBe(input);
    expect(fake.calls.optionPrices).toEqual([]);
  });

  it('legt ein Extra mit Aufpreis je Größe an und zeigt es danach', async () => {
    const fake = renderPage();
    await openExtras();
    press('Extra anlegen');
    expect(document.activeElement).toBe(field('Name des Extras'));
    expect(within(sheet()).queryByRole('button', { name: 'Speichern' })).toBeNull();
    type('Name des Extras', '  Rucola (erfunden) ');
    type('Klein in €: neues Extra', '0,50');
    type('Groß in €: neues Extra', '0,80');
    press('Extra speichern');
    await waitFor(() => expect(fake.calls.create).toHaveLength(1));
    const sent = fake.calls.create[0];
    expect(sent?.itemId).toBe(FUNGHI);
    expect(sent?.body).toEqual({
      name: 'Rucola (erfunden)',
      surcharges: [
        { variant_id: SMALL, surcharge_cents: 50 },
        { variant_id: LARGE, surcharge_cents: 80 },
      ],
      idempotency_key: expect.any(String),
    });
    expect(await within(sheet()).findByRole('heading', { name: 'Rucola (erfunden)' })).toBeTruthy();
    expect(field('Klein in €: Rucola (erfunden)').value).toBe('0,50');
    expect(within(sheet()).getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });

  it('verlangt Name und jeden Aufpreis am Feld, bevor es etwas schickt', async () => {
    const fake = renderPage();
    await openExtras();
    press('Extra anlegen');
    type('Klein in €: neues Extra', '');
    press('Extra speichern');
    expect(field('Name des Extras').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field('Name des Extras'));
    type('Name des Extras', 'Mais (erfunden)');
    press('Extra speichern');
    expect(field('Klein in €: neues Extra').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field('Klein in €: neues Extra'));
    expect(fake.calls.create).toEqual([]);
  });

  it('zeigt „gibt es schon“ am Namen und behält denselben Schlüssel für die Wiederholung', async () => {
    let answer: CreateOptionOutcome | undefined = { status: 'name_taken' };
    const fake = renderPage(
      fakeApi({
        create: () => {
          const now = answer;
          answer = { status: 'unclear' };
          return now;
        },
      }),
    );
    await openExtras();
    press('Extra anlegen');
    type('Name des Extras', 'Käse (erfunden)');
    type('Klein in €: neues Extra', '1,00');
    type('Groß in €: neues Extra', '1,00');
    press('Extra speichern');
    expect(
      await within(sheet()).findByText('Käse (erfunden) gibt es bei diesem Gericht schon.'),
    ).toBeTruthy();
    expect(document.activeElement).toBe(field('Name des Extras'));
    press('Extra speichern');
    expect(await within(sheet()).findByText(/Noch einmal speichern schadet nicht/)).toBeTruthy();
    expect(fake.calls.create[1]?.body.idempotency_key).toBe(
      fake.calls.create[0]?.body.idempotency_key,
    );
  });

  it('entfernt ein Extra erst nach der Rückfrage und stellt es wieder her', async () => {
    const fake = renderPage();
    await openExtras();
    press(`Entfernen: ${CHEESE_NAME}`);
    expect(within(sheet()).getByText(`${CHEESE_NAME} entfernen?`)).toBeTruthy();
    expect(document.activeElement).toBe(within(sheet()).getByRole('button', { name: 'Abbrechen' }));
    expect(fake.calls.archive).toEqual([]);
    press('Entfernen');
    await waitFor(() => expect(fake.calls.archive).toEqual([CHEESE]));
    await waitFor(() =>
      expect(within(sheet()).queryByRole('heading', { name: CHEESE_NAME })).toBeNull(),
    );
    const back = await within(sheet()).findByRole('button', {
      name: `Wiederherstellen: ${CHEESE_NAME}`,
    });
    expect(within(sheet()).getByText(/Extras und Aufpreise \(0\)/)).toBeTruthy();
    fireEvent.click(back);
    await waitFor(() => expect(fake.calls.restore).toEqual([CHEESE]));
    expect(await within(sheet()).findByRole('heading', { name: CHEESE_NAME })).toBeTruthy();
  });

  it('sagt beim Wiederherstellen, dass einer neuen Größe der Aufpreis fehlt', async () => {
    const fake = renderPage(fakeApi({ restore: () => ({ status: 'price_missing' }) }));
    await openExtras();
    press(`Entfernen: ${CHEESE_NAME}`);
    press('Entfernen');
    const back = await within(sheet()).findByRole('button', {
      name: `Wiederherstellen: ${CHEESE_NAME}`,
    });
    fireEvent.click(back);
    await waitFor(() => expect(fake.calls.restore).toEqual([CHEESE]));
    expect(
      await screen.findAllByText(
        `${CHEESE_NAME} hat für eine neue Größe keinen Aufpreis und lässt sich so nicht zurückholen. Bitte neu anlegen.`,
      ),
    ).not.toHaveLength(0);
  });

  it('sperrt ohne Verbindung sichtbar und schickt nichts', async () => {
    const fake = renderPage(fakeApi(), 'offline');
    await openExtras();
    const add = within(sheet()).getByRole('button', { name: /^Extra anlegen/ });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    expect(within(sheet()).queryByLabelText('Name des Extras')).toBeNull();
    const remove = within(sheet()).getByRole('button', {
      name: (n) => n.startsWith(`Entfernen: ${CHEESE_NAME}`),
    });
    fireEvent.click(remove);
    expect(fake.calls.archive).toEqual([]);
    expect(screen.getAllByText(OFFLINE_WHY).length).toBeGreaterThan(0);
  });
  it('liest bei der Rückfrage zum Entfernen auch den Folgesatz vor', async () => {
    renderPage();
    await openExtras();
    press(`Entfernen: ${CHEESE_NAME}`);
    const hint = within(sheet()).getByText(
      'Die Annahme bietet es dann nicht mehr an. Aufgenommene Bestellungen ändern sich nicht.',
    );
    const group = within(sheet()).getByRole('group', { name: `${CHEESE_NAME} entfernen?` });
    const remove = within(group).getByRole('button', { name: 'Entfernen' });
    expect(hint.id).not.toBe('');
    for (const element of [group, remove]) {
      expect((element.getAttribute('aria-describedby') ?? '').split(' ')).toContain(hint.id);
    }
  });

  it('lässt nie Zutat und Extra zugleich offen: das jeweils andere Formular ist gesperrt', async () => {
    const fake = renderPage();
    await openExtras();
    press('Extra anlegen');
    const addIngredient = within(sheet()).getByRole('button', { name: /^Zutat anlegen/ });
    expect(addIngredient.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(addIngredient);
    expect(within(sheet()).queryByRole('button', { name: 'Zutat speichern' })).toBeNull();
    expect(
      screen.getAllByText('Erst dieses Extra speichern oder abbrechen.').length,
    ).toBeGreaterThan(0);

    press('Abbrechen');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zutat anlegen' }));
    const addExtra = within(sheet()).getByRole('button', { name: /^Extra anlegen/ });
    expect(addExtra.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(addExtra);
    expect(within(sheet()).queryByRole('button', { name: 'Extra speichern' })).toBeNull();
    const removeCheese = within(sheet()).getByRole('button', {
      name: (n) => n.startsWith(`Entfernen: ${CHEESE_NAME}`),
    });
    expect(removeCheese.getAttribute('aria-disabled')).toBe('true');
    expect(fake.calls.archive).toEqual([]);
  });

  it('klappt den Abschnitt nicht zu, solange das neue Extra offen ist', async () => {
    renderPage();
    const details = await openExtras();
    press('Extra anlegen');
    const summary = details.querySelector('summary');
    if (summary === null) throw new Error('keine Überschrift');
    // `false`: Das Zuklappen wurde verhindert.
    expect(fireEvent.click(summary)).toBe(false);
    expect(details.open).toBe(true);
    expect(within(sheet()).getByRole('button', { name: 'Extra speichern' })).toBeTruthy();
  });

  it.each([
    ['price_missing', 'Für jede Größe fehlt ein Aufpreis. Bitte alle Felder ausfüllen.'],
    ['invalid', 'So lässt sich das nicht speichern. Name und Aufpreise prüfen.'],
  ] as const)('nennt bei %s den Grund statt „keine sichere Antwort“', async (status, text) => {
    renderPage(fakeApi({ create: () => ({ status }) }));
    await openExtras();
    press('Extra anlegen');
    type('Name des Extras', 'Mais (erfunden)');
    type('Klein in €: neues Extra', '0,50');
    type('Groß in €: neues Extra', '0,80');
    press('Extra speichern');
    expect(await within(sheet()).findByText(text)).toBeTruthy();
    expect(within(sheet()).queryByText(/Keine sichere Antwort/)).toBeNull();
  });
});

describe('Speisekarte: Extras nach „Zurück“', () => {
  it('sagt eine unklare Antwort an, wenn das Blatt während des Anlegens geschlossen wurde', async () => {
    let release!: () => void;
    const createWait = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderPage(fakeApi({ createWait, create: () => ({ status: 'unclear' }) }));
    await openExtras();
    press('Extra anlegen');
    type('Name des Extras', 'Rucola (erfunden)');
    type('Klein in €: neues Extra', '0,50');
    type('Groß in €: neues Extra', '0,80');
    press('Extra speichern');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    release();
    expect(
      await screen.findAllByText(
        'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal speichern schadet nicht.',
      ),
    ).not.toHaveLength(0);
  });
});

describe('Speisekarte: Aufpreise für eine neue Größe', () => {
  it('verlangt beim ersten Preis einer Größe den Aufpreis jedes Extras und schickt beides zusammen', async () => {
    const fake = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }));
    await screen.findByRole('dialog');
    fireEvent.change(within(sheet()).getByLabelText('Party in €'), { target: { value: '18,90' } });
    const group = within(sheet()).getByRole('group', { name: 'Aufpreise Party' });
    const surcharge = within(group).getByLabelText(`${CHEESE_NAME} in €`);
    press('Speichern');
    expect(surcharge.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(surcharge);
    expect(fake.calls.sizePrice).toEqual([]);
    // Unter „Preis je Größe“ eine Stufe tiefer.
    expect(
      within(sheet()).getByRole('heading', { level: 4, name: 'Aufpreise Party' }),
    ).toBeTruthy();
    fireEvent.change(surcharge, { target: { value: '2,50' } });
    // Wer tippt, korrigiert: Die Meldung am Feld geht.
    expect(surcharge.getAttribute('aria-invalid')).toBeNull();
    expect(within(group).queryByText('Bitte den Aufpreis eingeben, auch 0,00.')).toBeNull();
    press('Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.sizePrice).toEqual([
      {
        id: FUNGHI,
        body: {
          size_id: SIZE_PARTY,
          price_cents: 1890,
          surcharges: [{ option_id: CHEESE, surcharge_cents: 250 }],
        },
      },
    ]);
  });
});
