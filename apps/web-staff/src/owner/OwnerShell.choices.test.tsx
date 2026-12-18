import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  type CreateMenuChoiceBody,
  type CopyMenuChoiceGroupsBody,
  type CreateMenuChoiceGroupBody,
  type MenuMaintenance,
  type OrderingMenu,
  type UpdateMenuChoiceBody,
} from '@fluvo/schemas';
import type {
  ChoiceCommandOutcome,
  CopyChoiceGroupsOutcome,
  CreateChoiceGroupOutcome,
  CreateChoiceOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { formatCents } from '../orders/format';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { renderForPendingEffects } from '../../test/pending-effects';
import { OwnerShell } from './OwnerShell';

// Pflicht-Auswahl im Blatt des Gerichts (Prototyp inhaber-speisekarte, Abschnitt „Pflicht-Auswahl“, ADR 0055):
// Wahlgruppe mit Optionen anlegen, umbenennen und entfernen; Option anlegen, ändern und entfernen, die letzte bleibt;
// von einem anderen Gericht übernehmen. Die Euro-Eingabe wird nur zum Senden in Cent gewandelt; was danach dasteht,
// kommt vom Server. Ein Server im Speicher, erfundene Testdaten.

const PASTA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const LASAGNE = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const CASA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const LASAGNE_V = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const CASA_V = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const NOODLES = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const SPAGHETTI = '0e0e0e0e-0e0e-4e0e-8e0e-000000000001';
const RIGATONI = '0e0e0e0e-0e0e-4e0e-8e0e-000000000002';

const LASAGNE_NAME = 'Lasagne (erfunden)';
const CASA_NAME = 'Pasta della Casa (erfunden)';
const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
// Wie Testing Library den Text vergleicht: Leerraum (auch das geschützte Leerzeichen vor €) als ein Leerzeichen.
const plus = (cents: number) => `+${formatCents(cents)}`.replace(/\s/g, ' ');
const UNCLEAR_TEXT =
  'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal speichern schadet nicht.';
const LAST_WHY = 'Die letzte Option bleibt. Ohne Optionen erst die ganze Gruppe entfernen.';

interface Choice {
  readonly id: string;
  readonly name: string;
  readonly surcharge_cents: number;
}
interface Group {
  readonly id: string;
  readonly name: string;
  readonly choices: readonly Choice[];
}
type Groups = Record<string, readonly Group[]>;

function menuOf(groups: Groups): OrderingMenu {
  const dish = (id: string, name: string, variant: string) => ({
    id,
    name,
    item_number: null,
    available: true,
    variants: [{ id: variant, name: 'Standard', price_cents: 990 }],
    options: [],
    ingredients: [],
    choice_groups: groups[id] ?? [],
  });
  return OrderingMenuSchema.parse({
    categories: [
      {
        id: PASTA,
        name: 'Pasta (erfunden)',
        items: [dish(LASAGNE, LASAGNE_NAME, LASAGNE_V), dish(CASA, CASA_NAME, CASA_V)],
      },
    ],
    incomplete: [],
  });
}

const maintenance: MenuMaintenance = {
  categories: [{ id: PASTA, name: 'Pasta (erfunden)', sizes: [] }],
  archived: [],
  items: [LASAGNE, CASA].map((id) => ({
    id,
    tax_rate: 'reduced',
    allergens: [],
    removed_options: [],
  })),
};

type Answer<T> = T | 'commit-unclear';

// Antworten der Reihe nach; `commit-unclear`: Der Server schreibt, die Antwort geht aber verloren.
interface FakeOptions {
  readonly createGroup?: readonly Answer<CreateChoiceGroupOutcome>[];
  readonly createChoice?: readonly Answer<CreateChoiceOutcome>[];
  readonly removeChoice?: readonly Answer<ChoiceCommandOutcome>[];
  readonly removeGroup?: readonly Answer<ChoiceCommandOutcome>[];
  readonly renameGroup?: readonly ChoiceCommandOutcome[];
  readonly copy?: readonly Answer<CopyChoiceGroupsOutcome>[];
}

function fakeApi(options: FakeOptions = {}) {
  let n = 0;
  const id = () => `0f0f0f0f-0f0f-4f0f-8f0f-${String((n += 1)).padStart(12, '0')}`;
  const groups: Groups = {
    [CASA]: [
      {
        id: NOODLES,
        name: 'Nudelsorte',
        choices: [
          { id: SPAGHETTI, name: 'Spaghetti', surcharge_cents: 0 },
          { id: RIGATONI, name: 'Rigatoni', surcharge_cents: 50 },
        ],
      },
    ],
  };
  const queues = {
    createGroup: [...(options.createGroup ?? [])],
    createChoice: [...(options.createChoice ?? [])],
    removeChoice: [...(options.removeChoice ?? [])],
    removeGroup: [...(options.removeGroup ?? [])],
    renameGroup: [...(options.renameGroup ?? [])],
    copy: [...(options.copy ?? [])],
  };
  // Wie der Server: Derselbe Schlüssel liefert dieselbe Antwort, ohne noch einmal zu schreiben.
  const done = {
    createGroup: new Map<string, CreateChoiceGroupOutcome>(),
    createChoice: new Map<string, CreateChoiceOutcome>(),
    copy: new Map<string, CopyChoiceGroupsOutcome>(),
  };
  // Die nächste Lesung der Karte: scheitern oder warten, bis der Test sie freigibt.
  let nextMenu:
    { readonly kind: 'fail' } | { readonly kind: 'hold'; readonly wait: Promise<void> } | null =
    null;
  const mapGroups = (f: (g: Group) => Group | null) => {
    for (const [item, list] of Object.entries(groups)) {
      groups[item] = list.flatMap((g) => {
        const next = f(g);
        return next === null ? [] : [next];
      });
    }
  };
  const calls = {
    createGroup: [] as { itemId: string; body: CreateMenuChoiceGroupBody }[],
    renameGroup: [] as { id: string; name: string }[],
    removeGroup: [] as string[],
    createChoice: [] as { groupId: string; body: CreateMenuChoiceBody }[],
    updateChoice: [] as { id: string; body: UpdateMenuChoiceBody }[],
    removeChoice: [] as string[],
    copy: [] as { itemId: string; body: CopyMenuChoiceGroupsBody }[],
  };
  function keyed<T extends { readonly status: string }>(
    key: string,
    queue: Answer<T>[],
    store: Map<string, T>,
    commit: () => T,
  ): Promise<T | { readonly status: 'unclear' }> {
    const known = store.get(key);
    if (known !== undefined) return Promise.resolve(known);
    const answer = queue.shift();
    if (answer !== undefined && answer !== 'commit-unclear') return Promise.resolve(answer);
    const result = commit();
    store.set(key, result);
    return Promise.resolve(answer === 'commit-unclear' ? { status: 'unclear' } : result);
  }
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: async () => {
      const behaviour = nextMenu;
      nextMenu = null;
      if (behaviour?.kind === 'fail') return { status: 'network' };
      if (behaviour?.kind === 'hold') await behaviour.wait;
      return { status: 'ok', menu: menuOf(groups) };
    },
    getMaintenance: () => Promise.resolve({ status: 'ok', maintenance }),
    createItem: unclear,
    changePrices: unclear,
    changeDetails: unclear,
    changeLegal: unclear,
    setAvailability: unclear,
    archiveItem: unclear,
    restoreItem: unclear,
    createIngredient: unclear,
    updateIngredient: unclear,
    archiveIngredient: unclear,
    createOption: unclear,
    changeOptionPrices: unclear,
    archiveOption: unclear,
    restoreOption: unclear,
    createCategory: unclear,
    renameCategory: unclear,
    moveCategory: unclear,
    removeCategory: unclear,
    createSize: unclear,
    renameSize: unclear,
    moveSize: unclear,
    removeSize: unclear,
    setSizePrice: unclear,
    removeSizePrice: unclear,
    createChoiceGroup: (itemId, body) => {
      calls.createGroup.push({ itemId, body });
      return keyed<CreateChoiceGroupOutcome>(
        body.idempotency_key,
        queues.createGroup,
        done.createGroup,
        () => {
          const groupId = id();
          groups[itemId] = [
            ...(groups[itemId] ?? []),
            {
              id: groupId,
              name: body.name,
              choices: body.choices.map((c) => ({ id: id(), ...c })),
            },
          ];
          return { status: 'ok', groupId };
        },
      );
    },
    renameChoiceGroup: (groupId, name) => {
      calls.renameGroup.push({ id: groupId, name });
      const special = queues.renameGroup.shift();
      if (special !== undefined) return Promise.resolve(special);
      mapGroups((g) => (g.id === groupId ? { ...g, name } : g));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    removeChoiceGroup: (groupId) => {
      calls.removeGroup.push(groupId);
      const special = queues.removeGroup.shift();
      if (special !== undefined && special !== 'commit-unclear') return Promise.resolve(special);
      mapGroups((g) => (g.id === groupId ? null : g));
      return Promise.resolve(
        special === 'commit-unclear' ? { status: 'unclear' } : { status: 'ok', changed: true },
      );
    },
    createChoice: (groupId, body) => {
      calls.createChoice.push({ groupId, body });
      return keyed<CreateChoiceOutcome>(
        body.idempotency_key,
        queues.createChoice,
        done.createChoice,
        () => {
          const choiceId = id();
          mapGroups((g) =>
            g.id === groupId
              ? {
                  ...g,
                  choices: [
                    ...g.choices,
                    { id: choiceId, name: body.name, surcharge_cents: body.surcharge_cents },
                  ],
                }
              : g,
          );
          return { status: 'ok', choiceId };
        },
      );
    },
    updateChoice: (choiceId, body) => {
      calls.updateChoice.push({ id: choiceId, body });
      mapGroups((g) => ({
        ...g,
        choices: g.choices.map((c) =>
          c.id === choiceId
            ? {
                ...c,
                name: body.name ?? c.name,
                surcharge_cents: body.surcharge_cents ?? c.surcharge_cents,
              }
            : c,
        ),
      }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    removeChoice: (choiceId) => {
      calls.removeChoice.push(choiceId);
      const special = queues.removeChoice.shift();
      if (special !== undefined && special !== 'commit-unclear') return Promise.resolve(special);
      mapGroups((g) => ({ ...g, choices: g.choices.filter((c) => c.id !== choiceId) }));
      return Promise.resolve(
        special === 'commit-unclear' ? { status: 'unclear' } : { status: 'ok', changed: true },
      );
    },
    copyChoiceGroups: (itemId, body) => {
      calls.copy.push({ itemId, body });
      return keyed<CopyChoiceGroupsOutcome>(body.idempotency_key, queues.copy, done.copy, () => {
        const copied = (groups[body.from_item_id] ?? []).map((g) => ({
          ...g,
          id: id(),
          choices: g.choices.map((c) => ({ ...c, id: id() })),
        }));
        groups[itemId] = [...(groups[itemId] ?? []), ...copied];
        return { status: 'ok', groupIds: copied.map((g) => g.id) };
      });
    },
    assignPriceSize: () => Promise.resolve({ status: 'unclear' }),
    setSinglePrice: () => Promise.resolve({ status: 'unclear' }),
  };
  return {
    api,
    calls,
    // Eine Änderung von anderswo, etwa von einem zweiten Gerät.
    removeGroupNow: (groupId: string) => {
      mapGroups((g) => (g.id === groupId ? null : g));
    },
    failNextMenu: () => {
      nextMenu = { kind: 'fail' };
    },
    // Die nächste Lesung der Karte wartet; die Rückgabe gibt sie frei.
    holdNextMenu: (): (() => void) => {
      let release!: () => void;
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      nextMenu = { kind: 'hold', wait };
      return release;
    },
  };
}

type Fake = ReturnType<typeof fakeApi>;

function renderPage(fake: Fake = fakeApi(), connection: ConnectionStatus = 'online') {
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

// Wie `renderPage`, aber die Verbindung lässt sich wechseln: Die Rückkehr nach online lädt die Karte neu.
function renderSwitchable(fake: Fake): (connection: ConnectionStatus) => void {
  const page = (connection: ConnectionStatus) => (
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={connection}
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>
  );
  const view = render(page('online'));
  return (connection) => view.rerender(page(connection));
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

async function openChoices(dish: string): Promise<HTMLDetailsElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${dish}` }));
  await screen.findByRole('dialog');
  const summary = await within(sheet()).findByText(/^Pflicht-Auswahl/);
  const details = summary.closest('details');
  if (details === null) throw new Error('kein Abschnitt Pflicht-Auswahl');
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

describe('Speisekarte: Pflicht-Auswahl', () => {
  it('zeigt die Wahlgruppen zugeklappt mit Anzahl, je Option den Aufpreis vom Server', async () => {
    renderPage();
    const details = await openChoices(CASA_NAME);
    expect(details.querySelector('summary')?.textContent).toContain('Pflicht-Auswahl (1)');
    const group = within(details).getByRole('group', { name: 'Nudelsorte' });
    expect(within(group).getByText('Spaghetti')).toBeTruthy();
    expect(within(group).getByText('ohne Aufpreis')).toBeTruthy();
    expect(within(group).getByText(plus(50))).toBeTruthy();
  });

  it('legt eine Wahlgruppe mit Optionen an, schickt Aufpreise in Cent und zeigt sie danach', async () => {
    const fake = renderPage();
    await openChoices(LASAGNE_NAME);
    expect(
      within(sheet()).getByText('Noch keine Wahlgruppe. Die Annahme wählt dann nichts aus.'),
    ).toBeTruthy();
    press('Wahlgruppe anlegen');
    expect(document.activeElement).toBe(field('Name der Wahlgruppe'));
    // Ein offenes Formular hat sein eigenes Speichern; das des Blatts ist weg.
    expect(within(sheet()).queryByRole('button', { name: 'Speichern' })).toBeNull();
    type('Name der Wahlgruppe', ' Nudelsorte ');
    type('Option 1', 'Spaghetti');
    type('Aufpreis in €: Option 1', '0');
    type('Option 2', 'Rigatoni');
    type('Aufpreis in €: Option 2', '0,50');
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(1));
    expect(fake.calls.createGroup[0]).toEqual({
      itemId: LASAGNE,
      body: {
        name: 'Nudelsorte',
        choices: [
          { name: 'Spaghetti', surcharge_cents: 0 },
          { name: 'Rigatoni', surcharge_cents: 50 },
        ],
        idempotency_key: expect.any(String),
      },
    });
    const group = await within(sheet()).findByRole('group', { name: 'Nudelsorte' });
    expect(within(group).getByText('Rigatoni')).toBeTruthy();
    expect(await screen.findAllByText(/Nudelsorte angelegt\./)).not.toHaveLength(0);
    expect(within(sheet()).getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });

  it('verlangt Name, mindestens eine Option und gültige Aufpreise, bevor es etwas schickt', async () => {
    const fake = renderPage();
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Option 1', '');
    press('Gruppe speichern');
    expect(field('Name der Wahlgruppe').getAttribute('aria-invalid')).toBe('true');
    // Der Fokus geht ins Feld, das seine Meldung über aria-describedby nennt: keine zweite Ansage als Alarm.
    const nameError = document.getElementById(`${field('Name der Wahlgruppe').id}-err`);
    expect(nameError?.textContent).toBe('Bitte einen Namen eingeben.');
    expect(nameError?.getAttribute('role')).toBeNull();
    expect(document.activeElement).toBe(field('Name der Wahlgruppe'));
    type('Name der Wahlgruppe', 'Nudelsorte');
    press('Gruppe speichern');
    expect(within(sheet()).getByRole('alert').textContent).toBe(
      'Mindestens eine Option eintragen.',
    );
    type('Option 1', 'Penne');
    type('Aufpreis in €: Option 1', '0,5x');
    press('Gruppe speichern');
    expect(field('Aufpreis in €: Option 1').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field('Aufpreis in €: Option 1'));
    type('Aufpreis in €: Option 1', '0');
    type('Option 2', 'PENNE');
    press('Gruppe speichern');
    expect(field('Option 2').getAttribute('aria-invalid')).toBe('true');
    expect(fake.calls.createGroup).toEqual([]);
  });

  it('zeigt einen schon vergebenen Gruppennamen am Feld, ohne zu schicken', async () => {
    const fake = renderPage();
    await openChoices(CASA_NAME);
    press('Wahlgruppe anlegen');
    expect(within(sheet()).queryByRole('button', { name: 'Speichern' })).toBeNull();
    type('Name der Wahlgruppe', 'nudelsorte');
    press('Gruppe speichern');
    const input = field('Name der Wahlgruppe');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(`${input.id}-err`)?.textContent).toBe(
      'Nudelsorte gibt es bei diesem Gericht schon.',
    );
    expect(fake.calls.createGroup).toEqual([]);
  });

  it('meldet too_many_groups vom Server über den Knöpfen und lässt das Formular offen', async () => {
    renderPage(fakeApi({ createGroup: [{ status: 'too_many_groups' }] }));
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', 'Sauce');
    type('Option 1', 'Tomate');
    press('Gruppe speichern');
    expect(await within(sheet()).findByText('Höchstens 5 Wahlgruppen je Gericht.')).toBeTruthy();
    expect(field('Name der Wahlgruppe').value).toBe('Sauce');
  });

  it('benennt eine Gruppe um und entfernt sie nach Rückfrage', async () => {
    const fake = renderPage();
    await openChoices(CASA_NAME);
    press('Umbenennen: Nudelsorte');
    type('Name der Wahlgruppe', 'Nudeln');
    fireEvent.keyDown(field('Name der Wahlgruppe'), { key: 'Enter' });
    await waitFor(() => expect(fake.calls.renameGroup).toEqual([{ id: NOODLES, name: 'Nudeln' }]));
    await within(sheet()).findByRole('group', { name: 'Nudeln' });

    press('Entfernen: Nudeln');
    expect(within(sheet()).getByText('Nudeln entfernen?')).toBeTruthy();
    press(/^Entfernen$/);
    await waitFor(() => expect(fake.calls.removeGroup).toEqual([NOODLES]));
    expect(await within(sheet()).findByText(/Pflicht-Auswahl \(0\)/)).toBeTruthy();
  });

  it('legt eine Option an und ändert Name und Aufpreis einer Option', async () => {
    const fake = renderPage();
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    expect(field('Aufpreis in €').value).toBe('0,00');
    type('Name', 'Tagliatelle');
    type('Aufpreis in €', '0,70');
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    expect(fake.calls.createChoice[0]).toEqual({
      groupId: NOODLES,
      body: { name: 'Tagliatelle', surcharge_cents: 70, idempotency_key: expect.any(String) },
    });
    await within(sheet()).findByText('Tagliatelle');

    press('Ändern: Rigatoni');
    type('Aufpreis in €', '0,60');
    press('Option speichern');
    await waitFor(() =>
      expect(fake.calls.updateChoice).toEqual([{ id: RIGATONI, body: { surcharge_cents: 60 } }]),
    );
    expect(await within(sheet()).findByText(plus(60))).toBeTruthy();
  });

  it('entfernt eine Option nach Rückfrage; die letzte bleibt und sagt warum', async () => {
    const fake = renderPage();
    await openChoices(CASA_NAME);
    press('Entfernen: Spaghetti');
    press(/^Entfernen$/);
    await waitFor(() => expect(fake.calls.removeChoice).toEqual([SPAGHETTI]));
    await waitFor(() => expect(within(sheet()).queryByText('Spaghetti')).toBeNull());

    const last = within(sheet()).getByRole('button', { name: /^Entfernen: Rigatoni/ });
    expect(last.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(last);
    expect(await screen.findAllByText(LAST_WHY)).not.toHaveLength(0);
    expect(fake.calls.removeChoice).toEqual([SPAGHETTI]);
  });

  it('zeigt last_choice vom Server in der Rückfrage', async () => {
    renderPage(fakeApi({ removeChoice: [{ status: 'last_choice' }] }));
    await openChoices(CASA_NAME);
    press('Entfernen: Spaghetti');
    press(/^Entfernen$/);
    expect(await within(sheet()).findByRole('alert')).toHaveProperty('textContent', LAST_WHY);
  });

  it('übernimmt die Wahlgruppen eines anderen Gerichts als Kopie', async () => {
    const fake = renderPage();
    await openChoices(LASAGNE_NAME);
    press('Übernehmen von …');
    const pick = within(sheet()).getByRole('button', { name: CASA_NAME });
    expect(document.activeElement).toBe(pick);
    fireEvent.click(pick);
    expect(pick.getAttribute('aria-pressed')).toBe('true');
    expect(within(sheet()).getByText('Nudelsorte: Spaghetti, Rigatoni')).toBeTruthy();
    press('Übernehmen');
    await waitFor(() =>
      expect(fake.calls.copy).toEqual([
        { itemId: LASAGNE, body: { from_item_id: CASA, idempotency_key: expect.any(String) } },
      ]),
    );
    expect(await within(sheet()).findByRole('group', { name: 'Nudelsorte' })).toBeTruthy();
    expect(
      await screen.findAllByText(/Wahlgruppen von Pasta della Casa \(erfunden\) übernommen\./),
    ).not.toHaveLength(0);
  });

  it('übernimmt nichts, wenn ein Gruppenname schon da ist, und sagt welcher', async () => {
    const fake = renderPage(fakeApi({ copy: [{ status: 'name_taken' }] }));
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', 'Nudelsorte');
    type('Option 1', 'Penne');
    press('Gruppe speichern');
    await within(sheet()).findByRole('group', { name: 'Nudelsorte' });
    press('Übernehmen von …');
    fireEvent.click(within(sheet()).getByRole('button', { name: CASA_NAME }));
    press('Übernehmen');
    expect(within(sheet()).getByRole('alert').textContent).toBe(
      'Nudelsorte gibt es bei diesem Gericht schon. Erst hier umbenennen oder entfernen, dann übernehmen.',
    );
    expect(fake.calls.copy).toEqual([]);
  });

  it('bietet „Übernehmen von“ nur, wenn ein anderes Gericht Wahlgruppen hat', async () => {
    renderPage();
    await openChoices(CASA_NAME);
    expect(within(sheet()).queryByRole('button', { name: 'Übernehmen von …' })).toBeNull();
  });

  it('sperrt offline jede Änderung sichtbar und nennt den Grund', async () => {
    const fake = renderPage(fakeApi(), 'offline');
    await openChoices(CASA_NAME);
    const add = within(sheet()).getByRole('button', { name: /^Wahlgruppe anlegen/ });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    expect(await screen.findAllByText(OFFLINE_WHY)).not.toHaveLength(0);
    expect(fake.calls.createGroup).toEqual([]);
  });

  it('bricht ein offenes Formular mit Escape ab, ohne das Blatt zu schließen', async () => {
    renderPage();
    await openChoices(CASA_NAME);
    press('Umbenennen: Nudelsorte');
    fireEvent.keyDown(field('Name der Wahlgruppe'), { key: 'Escape' });
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name der Wahlgruppe')).toBeNull());
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.activeElement).toBe(
      within(sheet()).getByRole('button', { name: 'Umbenennen: Nudelsorte' }),
    );
  });
});

describe('Speisekarte: Pflicht-Auswahl, Sperre, Fokus und Wiederholen', () => {
  function focusedName(): string {
    return document.activeElement?.textContent ?? '';
  }

  async function newGroup(name: string, option: string): Promise<void> {
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', name);
    type('Option 1', option);
  }

  async function pickCasa(): Promise<void> {
    press('Übernehmen von …');
    fireEvent.click(within(sheet()).getByRole('button', { name: CASA_NAME }));
  }

  it('hält die Sperre, bis die neue Karte da ist: Ein zweiter Tipp übernimmt nicht noch einmal', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    await pickCasa();
    const release = fake.holdNextMenu();
    press('Übernehmen');
    await waitFor(() => expect(fake.calls.copy).toHaveLength(1));
    const again = within(sheet()).getByRole('button', { name: /^Übernehmen\b(?! von)/ });
    expect(again.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(again);
    expect(fake.calls.copy).toHaveLength(1);
    release();
    expect(await within(sheet()).findByRole('group', { name: 'Nudelsorte' })).toBeTruthy();
    expect(within(sheet()).queryByText('Wahlgruppen übernehmen von')).toBeNull();
    expect(fake.calls.copy).toHaveLength(1);
  });

  it('setzt den Fokus nach dem Speichern auf einen Knopf, den es sicher gibt', async () => {
    renderPage();
    await openChoices(LASAGNE_NAME);
    await newGroup('Sauce', 'Tomate');
    press('Gruppe speichern');
    await within(sheet()).findByRole('group', { name: 'Sauce' });
    await waitFor(() => expect(focusedName()).toMatch(/^Wahlgruppe anlegen/));
  });

  it('setzt den Fokus nach dem Ändern einer Option auf ihr „Ändern“ und nach Abbrechen zurück', async () => {
    renderPage();
    await openChoices(CASA_NAME);
    press('Ändern: Rigatoni');
    type('Aufpreis in €', '0,70');
    press('Option speichern');
    await waitFor(() => expect(focusedName()).toMatch(/^Ändern: Rigatoni/));
    press('Option anlegen: Nudelsorte');
    press(/^Abbrechen$/);
    await waitFor(() => expect(focusedName()).toMatch(/^Option anlegen: Nudelsorte/));
  });

  it('lässt den Fokus nicht ins Leere fallen, wenn die neue Karte nicht kommt', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    fake.failNextMenu();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    await waitFor(() => expect(focusedName()).toMatch(/^Option anlegen: Nudelsorte/));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('schickt eine Gruppe nach unklarer Antwort mit demselben Schlüssel, ohne den eigenen Namen anzumahnen', async () => {
    const fake = fakeApi({ createGroup: ['commit-unclear'] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    await newGroup('Sauce', 'Tomate');
    press('Gruppe speichern');
    expect(await within(sheet()).findByText(UNCLEAR_TEXT)).toBeTruthy();
    // Die neue Karte zeigt die Gruppe schon; das Formular bleibt offen.
    await within(sheet()).findByRole('group', { name: 'Sauce' });
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(2));
    const [first, second] = fake.calls.createGroup;
    expect(second?.body.idempotency_key).toBe(first?.body.idempotency_key);
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name der Wahlgruppe')).toBeNull());
    expect(within(sheet()).getAllByRole('group', { name: 'Sauce' })).toHaveLength(1);
  });

  it('nimmt für eine Gruppe nach idempotency_key_reused einen neuen Schlüssel', async () => {
    const fake = fakeApi({ createGroup: [{ status: 'idempotency_key_reused' }] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    await newGroup('Sauce', 'Tomate');
    press('Gruppe speichern');
    expect(await within(sheet()).findByRole('alert')).toBeTruthy();
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(2));
    const [first, second] = fake.calls.createGroup;
    expect(second?.body.idempotency_key).not.toBe(first?.body.idempotency_key);
  });

  it('schickt eine Option nach unklarer Antwort mit demselben Schlüssel, nach idempotency_key_reused mit neuem', async () => {
    const fake = fakeApi({
      createChoice: ['commit-unclear', { status: 'idempotency_key_reused' }],
    });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    press('Option speichern');
    expect(await within(sheet()).findByText(UNCLEAR_TEXT)).toBeTruthy();
    await within(sheet()).findByText('Penne');
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(2));
    expect(fake.calls.createChoice[1]?.body.idempotency_key).toBe(
      fake.calls.createChoice[0]?.body.idempotency_key,
    );
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name')).toBeNull());

    press('Option anlegen: Nudelsorte');
    type('Name', 'Fusilli');
    press('Option speichern');
    expect(
      await within(sheet()).findByText(
        'Das ließ sich nicht eindeutig zuordnen. Bitte noch einmal anlegen.',
      ),
    ).toBeTruthy();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(4));
    expect(fake.calls.createChoice[3]?.body.idempotency_key).not.toBe(
      fake.calls.createChoice[2]?.body.idempotency_key,
    );
  });

  it('übernimmt nach unklarer Antwort mit demselben Schlüssel, ohne „gibt es schon“ zu melden', async () => {
    const fake = fakeApi({ copy: ['commit-unclear'] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    await pickCasa();
    press('Übernehmen');
    expect(await within(sheet()).findByText(UNCLEAR_TEXT)).toBeTruthy();
    await within(sheet()).findByRole('group', { name: 'Nudelsorte' });
    press('Übernehmen');
    await waitFor(() => expect(fake.calls.copy).toHaveLength(2));
    expect(fake.calls.copy[1]?.body.idempotency_key).toBe(fake.calls.copy[0]?.body.idempotency_key);
    expect(within(sheet()).queryByText(/gibt es bei diesem Gericht schon/)).toBeNull();
    await waitFor(() =>
      expect(within(sheet()).queryByText('Wahlgruppen übernehmen von')).toBeNull(),
    );
    expect(within(sheet()).getAllByRole('group', { name: 'Nudelsorte' })).toHaveLength(1);
  });

  it('übernimmt nach idempotency_key_reused mit neuem Schlüssel', async () => {
    const fake = fakeApi({ copy: [{ status: 'idempotency_key_reused' }] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    await pickCasa();
    press('Übernehmen');
    expect(await within(sheet()).findByRole('alert')).toBeTruthy();
    press('Übernehmen');
    await waitFor(() => expect(fake.calls.copy).toHaveLength(2));
    expect(fake.calls.copy[1]?.body.idempotency_key).not.toBe(
      fake.calls.copy[0]?.body.idempotency_key,
    );
  });

  it('zeigt nothing_to_copy vom Server als Satz', async () => {
    renderPage(fakeApi({ copy: [{ status: 'nothing_to_copy' }] }));
    await openChoices(LASAGNE_NAME);
    await pickCasa();
    press('Übernehmen');
    expect(
      await within(sheet()).findByText(
        'Dieses Gericht hat keine Wahlgruppe mehr. Die Liste ist neu geladen.',
      ),
    ).toBeTruthy();
  });

  it('zeigt too_many_choices vom Server über den Knöpfen', async () => {
    renderPage(fakeApi({ createChoice: [{ status: 'too_many_choices' }] }));
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    press('Option speichern');
    expect(await within(sheet()).findByText('Höchstens 20 Optionen je Gruppe.')).toBeTruthy();
  });

  it('meldet eine Zeile mit Aufpreis, aber ohne Namen, statt sie still zu verwerfen', async () => {
    const fake = renderPage();
    await openChoices(LASAGNE_NAME);
    await newGroup('Sauce', 'Tomate');
    type('Aufpreis in €: Option 2', '0,50');
    press('Gruppe speichern');
    expect(field('Option 2').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field('Option 2'));
    expect(fake.calls.createGroup).toEqual([]);
  });
});

describe('Speisekarte: Pflicht-Auswahl nach dem Neuladen', () => {
  function focusedName(): string {
    return document.activeElement?.textContent ?? '';
  }

  it('sagt nach verlorener Antwort „entfernt“, wenn die neue Karte die Option nicht mehr hat', async () => {
    const fake = fakeApi({ removeChoice: ['commit-unclear'] });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Entfernen: Spaghetti');
    press(/^Entfernen$/);
    await waitFor(() => expect(within(sheet()).queryByText('Spaghetti')).toBeNull());
    expect(within(sheet()).queryByText('Spaghetti entfernen?')).toBeNull();
    expect(await screen.findAllByText(/Spaghetti entfernt\./)).not.toHaveLength(0);
    await waitFor(() => expect(focusedName()).toMatch(/^Option anlegen: Nudelsorte/));
    expect(within(sheet()).getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });

  it('sagt nach verlorener Antwort „entfernt“, wenn die neue Karte die Gruppe nicht mehr hat', async () => {
    const fake = fakeApi({ removeGroup: ['commit-unclear'] });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Entfernen: Nudelsorte');
    press(/^Entfernen$/);
    expect(await within(sheet()).findByText(/Pflicht-Auswahl \(0\)/)).toBeTruthy();
    expect(within(sheet()).queryByText('Nudelsorte entfernen?')).toBeNull();
    expect(await screen.findAllByText(/Nudelsorte entfernt\./)).not.toHaveLength(0);
    await waitFor(() => expect(focusedName()).toMatch(/^Wahlgruppe anlegen/));
    expect(within(sheet()).getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });

  it('schließt das Formular, wenn die Gruppe inzwischen anderswo entfernt wurde', async () => {
    const fake = fakeApi({ renameGroup: [{ status: 'unclear' }] });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Umbenennen: Nudelsorte');
    type('Name der Wahlgruppe', 'Nudeln');
    fake.removeGroupNow(NOODLES);
    press('Speichern');
    expect(await within(sheet()).findByText(/Pflicht-Auswahl \(0\)/)).toBeTruthy();
    expect(within(sheet()).queryByLabelText('Name der Wahlgruppe')).toBeNull();
    expect(
      await screen.findAllByText('Das gibt es nicht mehr. Die Liste ist neu geladen.'),
    ).not.toHaveLength(0);
    await waitFor(() => expect(focusedName()).toMatch(/^Wahlgruppe anlegen/));
    const add = within(sheet()).getByRole('button', { name: /^Wahlgruppe anlegen/ });
    expect(add.getAttribute('aria-disabled')).toBeNull();
    expect(within(sheet()).getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });

  it('sperrt Abbrechen während des Sendens und zeigt danach die Ablehnung im Formular', async () => {
    const fake = fakeApi({ createGroup: [{ status: 'too_many_groups' }] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', 'Sauce');
    type('Option 1', 'Tomate');
    const release = fake.holdNextMenu();
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(1));
    const abort = within(sheet()).getByRole('button', { name: /^Abbrechen/ });
    expect(abort.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(abort);
    fireEvent.keyDown(field('Name der Wahlgruppe'), { key: 'Escape' });
    expect(field('Name der Wahlgruppe')).toBeTruthy();
    release();
    expect(await within(sheet()).findByText('Höchstens 5 Wahlgruppen je Gericht.')).toBeTruthy();
    expect(field('Name der Wahlgruppe').value).toBe('Sauce');
  });

  it('nennt nach dem Wiederholen den Namen, den der Server gespeichert hat, nicht die neue Eingabe', async () => {
    const fake = fakeApi({ createGroup: ['commit-unclear'] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', 'Sauce');
    type('Option 1', 'Tomate');
    press('Gruppe speichern');
    expect(await within(sheet()).findByText(UNCLEAR_TEXT)).toBeTruthy();
    type('Name der Wahlgruppe', 'Dip');
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(2));
    expect(await screen.findAllByText(/Sauce angelegt\./)).not.toHaveLength(0);
    expect(screen.queryAllByText(/Dip angelegt/)).toEqual([]);
  });

  it('sagt ehrlich, wenn gespeichert ist, die Karte sich aber nicht neu laden ließ', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', 'Sauce');
    type('Option 1', 'Tomate');
    fake.failNextMenu();
    press('Gruppe speichern');
    expect(
      await screen.findAllByText('Gespeichert. Die Karte ließ sich nicht neu laden.'),
    ).not.toHaveLength(0);
    expect(screen.queryAllByText(/Sauce angelegt/)).toEqual([]);
  });
});

describe('Speisekarte: Pflicht-Auswahl, Eingabe beim Senden und fremdes Neuladen', () => {
  function focusedName(): string {
    return document.activeElement?.textContent ?? '';
  }

  it('hält die Felder während des Sendens fest; das Ergebnis gilt für das Gesendete', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    const release = fake.holdNextMenu();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    const input = field('Name');
    expect(input.readOnly).toBe(true);
    expect(input.getAttribute('aria-readonly')).toBe('true');
    type('Name', 'Penne rigate');
    expect(field('Name').value).toBe('Penne');
    release();
    expect(await screen.findAllByText(/Penne angelegt\./)).not.toHaveLength(0);
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name')).toBeNull());
    expect(fake.calls.createChoice).toHaveLength(1);
  });

  it('zeigt eine Ablehnung nach dem Senden, auch wenn währenddessen getippt wurde', async () => {
    const fake = fakeApi({ createChoice: [{ status: 'too_many_choices' }] });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    const release = fake.holdNextMenu();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    type('Name', 'Penne!');
    release();
    expect(await within(sheet()).findByText('Höchstens 20 Optionen je Gruppe.')).toBeTruthy();
    expect(field('Name').value).toBe('Penne');
  });

  it('meldet eine unklare Antwort auch nach Tippen beim Senden und wiederholt ohne falsches „gibt es schon“', async () => {
    const fake = fakeApi({ createGroup: ['commit-unclear'] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', 'Sauce');
    type('Option 1', 'Tomate');
    const release = fake.holdNextMenu();
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(1));
    const more = within(sheet()).getByRole('button', { name: /^Weitere Option/ });
    expect(more.getAttribute('aria-disabled')).toBe('true');
    type('Option 2', 'Sahne');
    release();
    expect(await within(sheet()).findByText(UNCLEAR_TEXT)).toBeTruthy();
    expect(field('Option 2').value).toBe('');
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(2));
    expect(fake.calls.createGroup[1]?.body.idempotency_key).toBe(
      fake.calls.createGroup[0]?.body.idempotency_key,
    );
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name der Wahlgruppe')).toBeNull());
  });

  it('sperrt die Quellen bei „Übernehmen von“ während des Sendens', async () => {
    const fake = fakeApi({ copy: [{ status: 'nothing_to_copy' }] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    press('Übernehmen von …');
    const source = within(sheet()).getByRole('button', { name: CASA_NAME });
    fireEvent.click(source);
    const release = fake.holdNextMenu();
    press('Übernehmen');
    await waitFor(() => expect(fake.calls.copy).toHaveLength(1));
    const locked = within(sheet()).getByRole('button', {
      name: new RegExp(`^${CASA_NAME.replace(/[()]/g, '\\$&')}`),
    });
    expect(locked.getAttribute('aria-disabled')).toBe('true');
    release();
    expect(
      await within(sheet()).findByText(
        'Dieses Gericht hat keine Wahlgruppe mehr. Die Liste ist neu geladen.',
      ),
    ).toBeTruthy();
  });

  it('schließt ein Formular, dessen Gruppe nach einem fremden Neuladen fehlt', async () => {
    const fake = fakeApi();
    const connect = renderSwitchable(fake);
    await openChoices(CASA_NAME);
    press('Umbenennen: Nudelsorte');
    type('Name der Wahlgruppe', 'Nudeln');
    fake.removeGroupNow(NOODLES);
    connect('offline');
    connect('online');
    expect(await within(sheet()).findByText(/Pflicht-Auswahl \(0\)/)).toBeTruthy();
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name der Wahlgruppe')).toBeNull());
    expect(
      await screen.findAllByText('Das gibt es nicht mehr. Die Liste ist neu geladen.'),
    ).not.toHaveLength(0);
    const add = within(sheet()).getByRole('button', { name: /^Wahlgruppe anlegen/ });
    expect(add.getAttribute('aria-disabled')).toBeNull();
    await waitFor(() => expect(focusedName()).toMatch(/^Wahlgruppe anlegen/));
    expect(within(sheet()).getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });

  it('nimmt die neuere Karte, wenn ein fremdes Neuladen das eigene überholt', async () => {
    const fake = fakeApi();
    const connect = renderSwitchable(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    const release = fake.holdNextMenu();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    connect('offline');
    connect('online');
    await within(sheet()).findByText('Penne');
    release();
    expect(await screen.findAllByText(/Penne angelegt\./)).not.toHaveLength(0);
    expect(screen.queryAllByText('Gespeichert. Die Karte ließ sich nicht neu laden.')).toEqual([]);
  });

  it('sagt „entfernt“ und schließt die Rückfrage, wenn ein fremdes Neuladen die unklare Entfernung zeigt', async () => {
    const fake = fakeApi({ removeChoice: ['commit-unclear'] });
    const connect = renderSwitchable(fake);
    await openChoices(CASA_NAME);
    press('Entfernen: Spaghetti');
    const release = fake.holdNextMenu();
    press(/^Entfernen$/);
    await waitFor(() => expect(fake.calls.removeChoice).toHaveLength(1));
    connect('offline');
    connect('online');
    await waitFor(() => expect(within(sheet()).queryByText('Spaghetti')).toBeNull());
    release();
    expect(await screen.findAllByText(/Spaghetti entfernt\./)).not.toHaveLength(0);
    await waitFor(() => expect(within(sheet()).queryByText('Spaghetti entfernen?')).toBeNull());
    expect(within(sheet()).getByRole('button', { name: 'Speichern' })).toBeTruthy();
    await waitFor(() => expect(focusedName()).toMatch(/^Option anlegen: Nudelsorte/));
  });
});

describe('Speisekarte: Pflicht-Auswahl nach „Zurück“, Fokus und Sperren', () => {
  it('sagt eine Ablehnung an, wenn das Blatt während des Sendens geschlossen wurde', async () => {
    const fake = fakeApi({ createChoice: [{ status: 'too_many_choices' }] });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    const release = fake.holdNextMenu();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    release();
    expect(await screen.findAllByText('Höchstens 20 Optionen je Gruppe.')).not.toHaveLength(0);
  });

  it('sagt eine unklare Antwort an, wenn das Blatt während des Sendens geschlossen wurde', async () => {
    const fake = fakeApi({ createGroup: [{ status: 'unclear' }] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    press('Wahlgruppe anlegen');
    type('Name der Wahlgruppe', 'Sauce');
    type('Option 1', 'Tomate');
    const release = fake.holdNextMenu();
    press('Gruppe speichern');
    await waitFor(() => expect(fake.calls.createGroup).toHaveLength(1));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    release();
    expect(await screen.findAllByText(UNCLEAR_TEXT)).not.toHaveLength(0);
  });

  it('lässt den Fokus im Feld, das der Inhaber während des Sendens angetippt hat (gespeichert)', async () => {
    const fake = fakeApi();
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    const release = fake.holdNextMenu();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    field('Preis in €').focus();
    release();
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name')).toBeNull());
    expect(document.activeElement).toBe(field('Preis in €'));
  });

  it('lässt den Fokus im Feld, das der Inhaber während des Sendens angetippt hat (abgelehnt)', async () => {
    const fake = fakeApi({ createChoice: [{ status: 'too_many_choices' }] });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    const release = fake.holdNextMenu();
    press('Option speichern');
    await waitFor(() => expect(fake.calls.createChoice).toHaveLength(1));
    field('Preis in €').focus();
    release();
    expect(await within(sheet()).findByText('Höchstens 20 Optionen je Gruppe.')).toBeTruthy();
    expect(document.activeElement).toBe(field('Preis in €'));
  });

  it('lässt den Fokus im Preisfeld, wenn ein Formular ohne Ziel sich schließt', async () => {
    const fake = fakeApi();
    const connect = renderSwitchable(fake);
    await openChoices(CASA_NAME);
    press('Umbenennen: Nudelsorte');
    type('Name der Wahlgruppe', 'Nudeln');
    connect('offline');
    field('Preis in €').focus();
    fake.removeGroupNow(NOODLES);
    connect('online');
    expect(await within(sheet()).findByText(/Pflicht-Auswahl \(0\)/)).toBeTruthy();
    expect(
      await screen.findAllByText('Das gibt es nicht mehr. Die Liste ist neu geladen.'),
    ).not.toHaveLength(0);
    expect(document.activeElement).toBe(field('Preis in €'));
  });

  it('sperrt „Von der Karte nehmen“, solange ein Formular der Pflicht-Auswahl offen ist', async () => {
    renderPage();
    await openChoices(CASA_NAME);
    press('Option anlegen: Nudelsorte');
    type('Name', 'Penne');
    const take = within(sheet()).getByRole('button', { name: /^Von der Karte nehmen/ });
    expect(take.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(take);
    expect(
      await screen.findAllByText('Erst dieses Formular speichern oder abbrechen.'),
    ).not.toHaveLength(0);
    expect(field('Name').value).toBe('Penne');
  });

  it('sagt „entfernt“, wenn ein Wiederholen nach unklarer Antwort ohne Karte not_found bekommt', async () => {
    const fake = fakeApi({ removeChoice: ['commit-unclear', { status: 'not_found' }] });
    renderPage(fake);
    await openChoices(CASA_NAME);
    press('Entfernen: Spaghetti');
    fake.failNextMenu();
    press(/^Entfernen$/);
    expect(await within(sheet()).findByText(UNCLEAR_TEXT)).toBeTruthy();
    press(/^Entfernen$/);
    await waitFor(() => expect(fake.calls.removeChoice).toHaveLength(2));
    expect(await screen.findAllByText(/Spaghetti entfernt\./)).not.toHaveLength(0);
    expect(screen.queryAllByText(/Das gibt es nicht mehr/)).toEqual([]);
  });

  it('nennt den Grund einer gesperrten Quelle bei „Übernehmen von“ im Namen', async () => {
    const fake = fakeApi({ copy: [{ status: 'nothing_to_copy' }] });
    renderPage(fake);
    await openChoices(LASAGNE_NAME);
    press('Übernehmen von …');
    fireEvent.click(within(sheet()).getByRole('button', { name: CASA_NAME }));
    const release = fake.holdNextMenu();
    press('Übernehmen');
    await waitFor(() => expect(fake.calls.copy).toHaveLength(1));
    expect(
      within(sheet()).getByRole('button', {
        name: `${CASA_NAME}. Gesperrt. Wird gerade gespeichert.`,
      }),
    ).toBeTruthy();
    release();
    await within(sheet()).findByText(
      'Dieses Gericht hat keine Wahlgruppe mehr. Die Liste ist neu geladen.',
    );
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
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={() => undefined}
        onSheetChange={() => undefined}
      />
    </WorkHoldsProvider>
  ));
}

describe('Pflicht-Auswahl: Fokus mit ausstehenden Effekten', () => {
  it('geht mit „Wahlgruppe anlegen“ in das Namensfeld', async () => {
    const { tapBeforeEffects } = setupPending(fakeApi());
    await openChoices(LASAGNE_NAME);

    await tapBeforeEffects(() =>
      within(sheet()).getByRole('button', { name: 'Wahlgruppe anlegen' }).click(),
    );

    expect(document.activeElement).toBe(field('Name der Wahlgruppe'));
  });

  it('geht mit „Abbrechen“ zurück auf „Umbenennen“ der Gruppe', async () => {
    const { tapBeforeEffects } = setupPending(fakeApi());
    await openChoices(CASA_NAME);
    press(/^Umbenennen/);

    await tapBeforeEffects(() =>
      within(sheet()).getByRole('button', { name: 'Abbrechen' }).click(),
    );

    expect(document.activeElement).toBe(
      within(sheet()).getByRole('button', { name: /^Umbenennen/ }),
    );
  });
});
