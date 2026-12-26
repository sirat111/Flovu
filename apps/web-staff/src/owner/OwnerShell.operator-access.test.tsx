import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OPERATOR_PERMISSIONS,
  OrderingMenuSchema,
  type MenuMaintenance,
  type OperatorPermission,
} from '@fluvo/schemas';
import type { OwnerMenuApi } from '../api/owner-menu';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { IngredientsSheet } from './IngredientsSheet';
import { OwnerShell } from './OwnerShell';
import {
  LOCK_REASON,
  expectLockedWithReason,
  expectReadOnly,
  expectReasonOnlyUnderTitle,
  expectVisibleReason,
  renderLocked,
  sheetReasons,
  visibleReasonCount,
} from './operator-access.test-support';

// Speisekarte im Betreiber-Zugriff (ADR 0075): Die Liste steht da. Was nur im Blatt eines Gerichts oder der
// Kategorien steht (Extras, Pflicht-Auswahl, Zutaten, Allergene, Größen), bleibt lesbar: Die Blätter öffnen sich, ihre
// Felder nehmen nichts an, jeder Knopf, der etwas ändert, ist gesperrt mit Grund. Anlegen ist schon auf der Seite
// gesperrt. Das gilt ohne Befugnisse wie mit allen außer `menu`. API hereingereicht, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const SIZE_SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000011';
const SIZE_LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000012';
const ONION = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const FUNGHI_NAME = 'Pizza Funghi (erfunden)';

const MENU = OrderingMenuSchema.parse({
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
              surcharges: [
                { variant_id: SMALL, surcharge_cents: 120 },
                { variant_id: LARGE, surcharge_cents: 150 },
              ],
            },
          ],
          ingredients: [
            {
              id: '0e0e0e0e-0e0e-4e0e-8e0e-000000000001',
              name: 'Tomatensoße (erfunden)',
              credit_cents: 0,
            },
          ],
          choice_groups: [
            {
              id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000001',
              name: 'Teig (erfunden)',
              choices: [
                { id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000002', name: 'dünn', surcharge_cents: 0 },
                { id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000003', name: 'dick', surcharge_cents: 50 },
              ],
            },
          ],
        },
      ],
    },
  ],
  incomplete: [],
});

const HAWAII_NAME = 'Pizza Hawaii (erfunden)';
const SPINACI_NAME = 'Pizza Spinaci (erfunden)';

const MAINTENANCE: MenuMaintenance = {
  categories: [
    {
      id: PIZZA,
      name: 'Pizza (erfunden)',
      item_count: 1,
      sizes: [
        { id: SIZE_SMALL, name: 'klein', priced_items: 1, sole_items: 0 },
        { id: SIZE_LARGE, name: 'groß', priced_items: 1, sole_items: 0 },
      ],
    },
  ],
  archived: [],
  items: [
    {
      id: FUNGHI,
      tax_rate: 'reduced',
      allergens: ['gluten'],
      removed_options: [],
      sizes: [
        { variant_id: SMALL, size_id: SIZE_SMALL },
        { variant_id: LARGE, size_id: SIZE_LARGE },
      ],
    },
  ],
};

// Von der Karte genommen: eines mit Preisen (wiederherstellen), eines ohne Preis (Preis eintragen).
const WITH_ARCHIVED: MenuMaintenance = {
  ...MAINTENANCE,
  archived: [
    {
      id: '0b0b0b0b-0b0b-4b0b-8b0b-000000000005',
      name: HAWAII_NAME,
      item_number: '31',
      category_id: PIZZA,
      archived_at: '2026-10-01T16:00:00.000Z',
      variants: [{ id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000007', name: 'klein', price_cents: 800 }],
      options: [],
    },
    {
      id: '0b0b0b0b-0b0b-4b0b-8b0b-000000000006',
      name: SPINACI_NAME,
      item_number: '32',
      category_id: PIZZA,
      archived_at: '2026-10-01T16:00:00.000Z',
      variants: [],
      options: [],
    },
  ],
};

// Alle Befugnisse des Zugriffs außer der für die Karte.
const ALL_BUT_MENU: readonly OperatorPermission[] = OPERATOR_PERMISSIONS.filter(
  (permission) => permission !== 'menu',
);

// Ohne Angabe: Der Server nennt keine Befugnisse.
const LOCKED_CASES: readonly (readonly [string, readonly OperatorPermission[] | undefined])[] = [
  ['ohne Befugnisse', undefined],
  ['mit allen Befugnissen außer „menu“', ALL_BUT_MENU],
];

// Jede ändernde Anfrage zählt; der Server sagt „unklar“, falls doch eine hinausginge.
function menuApi(maintenance: MenuMaintenance = MAINTENANCE) {
  const writes: string[] = [];
  const write = (name: string) => () => {
    writes.push(name);
    return Promise.resolve({ status: 'unclear' } as const);
  };
  const api: OwnerMenuApi = {
    getMenu: () => Promise.resolve({ status: 'ok', menu: MENU }),
    getMaintenance: () => Promise.resolve({ status: 'ok', maintenance }),
    createItem: write('createItem'),
    changePrices: write('changePrices'),
    changeDetails: write('changeDetails'),
    changeLegal: write('changeLegal'),
    setAvailability: write('setAvailability'),
    archiveItem: write('archiveItem'),
    restoreItem: write('restoreItem'),
    createIngredient: write('createIngredient'),
    updateIngredient: write('updateIngredient'),
    archiveIngredient: write('archiveIngredient'),
    createOption: write('createOption'),
    changeOptionPrices: write('changeOptionPrices'),
    archiveOption: write('archiveOption'),
    restoreOption: write('restoreOption'),
    createCategory: write('createCategory'),
    renameCategory: write('renameCategory'),
    moveCategory: write('moveCategory'),
    removeCategory: write('removeCategory'),
    createSize: write('createSize'),
    renameSize: write('renameSize'),
    moveSize: write('moveSize'),
    removeSize: write('removeSize'),
    setSizePrice: write('setSizePrice'),
    removeSizePrice: write('removeSizePrice'),
    createChoiceGroup: write('createChoiceGroup'),
    renameChoiceGroup: write('renameChoiceGroup'),
    removeChoiceGroup: write('removeChoiceGroup'),
    createChoice: write('createChoice'),
    updateChoice: write('updateChoice'),
    removeChoice: write('removeChoice'),
    copyChoiceGroups: write('copyChoiceGroups'),
    assignPriceSize: write('assignPriceSize'),
    setSinglePrice: write('setSinglePrice'),
  };
  return { api, writes };
}

// `false`: ohne Zugriff; sonst im Zugriff mit diesen Befugnissen (ohne Angabe keine).
function renderMenu(
  access: false | { readonly permissions?: readonly OperatorPermission[] | undefined } = {},
  maintenance: MenuMaintenance = MAINTENANCE,
) {
  const fake = menuApi(maintenance);
  const ui = (
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection="online"
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-06T17:38:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>
  );
  if (access === false) render(ui);
  else renderLocked(ui, access.permissions);
  return fake;
}

// Ein offenes Blatt zeigt den Grund auf breitem Bildschirm nicht noch einmal und keine rote Zeile; er steht unter dem Seitentitel.
function expectNoReasonIn(sheet: HTMLElement): void {
  expect(visibleReasonCount(sheet)).toBe(0);
  expect(sheet.querySelectorAll('.blocked')).toHaveLength(0);
}

// Kein leerer Fuß: Steht dort nur der Grund des Zugriffs, der schon im Kopf steht, fehlt der Fuß ganz.
function expectNoEmptyActions(sheet: HTMLElement): void {
  for (const actions of sheet.querySelectorAll('.sheet__actions')) {
    expect(actions.children.length).toBeGreaterThan(0);
  }
}

// Tippt jeden Knopf an: Er ist gesperrt mit Grund, und es öffnet sich kein weiteres Blatt.
function expectEachLocked(buttons: readonly HTMLElement[], dialogs: number): void {
  for (const button of buttons) {
    expectLockedWithReason(button);
    fireEvent.click(button);
    expect(screen.queryAllByRole('dialog')).toHaveLength(dialogs);
  }
}

// Was die Status-Regionen gerade mit dem Grund sagen; jede Ansage ist ein neu aufgebautes Element.
function saidReasons(): Element[] {
  return screen
    .queryAllByRole('status')
    .flatMap((region) => [...region.children])
    .filter((said) => said.textContent.includes(LOCK_REASON));
}

// Eine Gruppe von Chips: jeder gesperrt und fokussierbar, der Grund einmal an der Gruppe; ein Tipp öffnet nichts und
// sagt den Grund an.
function expectChipGroupLocked(group: HTMLElement): void {
  expectVisibleReason(group);
  const chips = within(group).getAllByRole('button');
  expect(chips.length).toBeGreaterThan(0);
  for (const chip of chips) {
    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(chip.hasAttribute('disabled')).toBe(false);
    expect(chip.hasAttribute('aria-describedby')).toBe(false);
    const before = saidReasons();
    fireEvent.click(chip);
    expect(screen.queryAllByRole('dialog')).toHaveLength(1);
    expect(saidReasons().filter((said) => !before.includes(said))).toHaveLength(1);
  }
}

describe.each(LOCKED_CASES)('Speisekarte im Betreiber-Zugriff %s', (_, permissions) => {
  const renderLockedMenu = (maintenance?: MenuMaintenance) =>
    renderMenu({ permissions }, maintenance);

  it('zeigt die Liste; „Momentan aus“ und „Neuer Artikel“ sind gesperrt mit Grund', async () => {
    const { writes } = renderLockedMenu();

    expect(await screen.findByText(FUNGHI_NAME)).toBeDefined();
    expectReasonOnlyUnderTitle();
    expectEachLocked(
      [
        screen.getByRole('button', { name: /^Momentan aus/ }),
        screen.getByRole('button', { name: /^Neuer Artikel/ }),
      ],
      0,
    );

    expect(writes).toEqual([]);
  });

  it('öffnet das Blatt eines Gerichts lesend: Felder nehmen nichts an, Ändern ist gesperrt', async () => {
    const { writes } = renderLockedMenu();
    fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }));
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByRole('group', { name: 'Allergene' });

    expectNoReasonIn(sheet);
    // Preise je Größe, Aufpreise der Extras, Name und Nummer: alles da, nichts nimmt etwas an.
    const fields = within(sheet).getAllByRole('textbox');
    expect(within(sheet).getByDisplayValue('8,50')).toBeDefined();
    expect(within(sheet).getByDisplayValue(FUNGHI_NAME)).toBeDefined();
    for (const field of fields) expectReadOnly(field);
    expectEachLocked(
      [
        within(sheet).getByRole('button', { name: /^Speichern/ }),
        within(sheet).getByRole('button', { name: /^Von der Karte nehmen/ }),
        within(sheet).getByRole('button', { name: /^Zutat anlegen/ }),
        within(sheet).getByRole('button', { name: /^Extra anlegen/ }),
        within(sheet).getByRole('button', { name: /^Wahlgruppe anlegen/ }),
      ],
      1,
    );
    // Chips nennen den Grund einmal an ihrer Gruppe, nicht an jedem Chip.
    for (const name of ['Allergene', 'Steuersatz', 'Kategorie']) {
      expectChipGroupLocked(within(sheet).getByRole('group', { name }));
    }

    expect(writes).toEqual([]);
  });

  it('verbindet die Felder im Blatt eines Gerichts mit dem Grund im Kopf des Blatts', async () => {
    renderLockedMenu();
    fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }));
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByRole('group', { name: 'Allergene' });

    const fields = within(sheet).getAllByRole('textbox');
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) expectVisibleReason(field);
  });

  it('verbindet die Felder für neue Kategorien und Größen mit dem Grund im Kopf ihres Blatts', async () => {
    renderLockedMenu();
    fireEvent.click(await screen.findByRole('button', { name: /^Kategorien/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Kategorien' });
    await within(sheet).findByText('Pizza (erfunden)');

    expectVisibleReason(within(sheet).getByLabelText('Neue Kategorie'));
    fireEvent.click(within(sheet).getByRole('button', { name: /^Größen/ }));
    const sizes = await screen.findByRole('dialog', { name: /^Größen/ });
    expectVisibleReason(within(sizes).getByLabelText('Neue Größe'));
  });

  it('öffnet Kategorien und Größen lesend; Anlegen, Umbenennen, Verschieben und Entfernen sind gesperrt', async () => {
    const { writes } = renderLockedMenu();
    fireEvent.click(await screen.findByRole('button', { name: /^Kategorien/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Kategorien' });
    await within(sheet).findByText('Pizza (erfunden)');

    expectNoReasonIn(sheet);
    expectNoEmptyActions(sheet);
    expectReadOnly(within(sheet).getByLabelText('Neue Kategorie'));
    expectEachLocked(
      [
        within(sheet).getByRole('button', { name: /^Anlegen/ }),
        within(sheet).getByRole('button', { name: /^Umbenennen/ }),
        within(sheet).getByRole('button', { name: /^Entfernen/ }),
        ...within(sheet).getAllByRole('button', { name: /nach (oben|unten)$/ }),
      ],
      1,
    );

    fireEvent.click(within(sheet).getByRole('button', { name: /^Größen/ }));
    const sizes = await screen.findByRole('dialog', { name: /^Größen/ });
    expect(within(sizes).getByText('klein')).toBeDefined();
    expectNoEmptyActions(sizes);
    expectReadOnly(within(sizes).getByLabelText('Neue Größe'));
    expectEachLocked(
      [
        within(sizes).getByRole('button', { name: /^Anlegen/ }),
        ...within(sizes).getAllByRole('button', { name: /^Umbenennen/ }),
      ],
      1,
    );

    expect(writes).toEqual([]);
  });

  it('sperrt im Abgenommenen „Wiederherstellen“ und „Preis eintragen“ mit Grund und schickt nichts', async () => {
    const { writes } = renderLockedMenu(WITH_ARCHIVED);
    fireEvent.click(await screen.findByRole('button', { name: /^Ansehen \(/ }));

    const restore = await screen.findByRole('button', {
      name: (name) => name.startsWith(`Wiederherstellen: ${HAWAII_NAME}`),
    });
    const price = screen.getByRole('button', {
      name: (name) => name.startsWith(`Preis eintragen: ${SPINACI_NAME}`),
    });
    expectEachLocked([restore, price], 0);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.queryAllByRole('dialog')).toHaveLength(0);
    expect(writes).toEqual([]);
  });
});

describe('Speisekarte ohne Betreiber-Zugriff', () => {
  it('nennt in den Blättern keinen Grund einer Sperre', async () => {
    renderMenu(false);
    fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }));
    const sheet = await screen.findByRole('dialog');
    await within(sheet).findByRole('group', { name: 'Allergene' });

    expect(sheetReasons(sheet)).toEqual([]);
    expect(document.body.textContent).not.toContain(LOCK_REASON);
  });
});

describe('Zutaten-Blatt im Betreiber-Zugriff', () => {
  it('zeigt ohne Handlung unten keinen leeren Fuß', async () => {
    const [item] = MENU.categories[0]?.items ?? [];
    if (item === undefined) throw new Error('Gericht fehlt');
    renderLocked(
      <IngredientsSheet
        item={item}
        categoryName="Pizza (erfunden)"
        blockedReason={LOCK_REASON}
        busy={null}
        anyBusy={false}
        said={null}
        onChange={() => Promise.resolve(null)}
        onBlocked={vi.fn()}
        dirty={false}
        saving={false}
        onClose={vi.fn()}
        onDraftChange={vi.fn()}
      />,
    );
    const sheet = await screen.findByRole('dialog');

    expectNoEmptyActions(sheet);
    expect(sheet.querySelectorAll('.blocked')).toHaveLength(0);
  });
});
