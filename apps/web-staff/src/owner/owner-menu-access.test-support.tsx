import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, vi } from 'vitest';
import type { OperatorPermission } from '@fluvo/schemas';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { renderLocked } from './operator-access.test-support';
import {
  CHEESE_NAME,
  COLA_NAME,
  DESSERT_NAME,
  DOUGH_NAME,
  DRINKS_NAME,
  FUNGHI_NAME,
  HAWAII_NAME,
  MARGHERITA_NAME,
  MUSHROOMS_NAME,
  OLIVES_NAME,
  PASTA_NAME,
  PIZZA_NAME,
  SPINACI_NAME,
  TONNO_NAME,
  WATER_NAME,
} from './owner-menu-data.test-support';
import type { MenuServer, WriteName } from './owner-menu-server.test-support';
import { OwnerShell } from './OwnerShell';

// Jede ändernde Handlung der Seite „Speisekarte“ als Folge von Tipps, wie sie der Inhaber macht, dazu die Seite im
// Betreiber-Zugriff oder ohne. Erfundene Testdaten.

// Was eine Ablehnung des Servers (403) sagt, wie in der Annahme.
export const FORBIDDEN = 'Das darfst du nicht.';

// Wie die Seite dasteht: im Betreiber-Zugriff mit diesen Befugnissen oder als Inhaber ohne Zugriff (`owner`).
export type Mode = readonly OperatorPermission[] | 'owner';

export function renderMenuPage(
  server: MenuServer,
  mode: Mode,
): { readonly onSessionExpired: () => void } {
  const onSessionExpired = vi.fn();
  const ui = (
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={server.api}
        connection="online"
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-06T17:38:00.000Z')}
        onSessionExpired={onSessionExpired}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>
  );
  if (mode === 'owner') render(ui);
  else renderLocked(ui, mode);
  return { onSessionExpired };
}

// Die Seite steht, beide Lesungen sind angekommen und nichts steht mehr aus.
export async function pageReady(server: MenuServer): Promise<void> {
  await screen.findByRole('button', {
    name: (name) => name.startsWith(`Bearbeiten: ${FUNGHI_NAME}`),
  });
  await waitFor(() => expect(server.reads.maintenance).toBeGreaterThan(0));
  await screen.findByRole('region', { name: 'Von der Karte genommen' });
  await settle();
}

export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// Das oberste offene Blatt.
export function sheet(): HTMLElement {
  const all = screen.getAllByRole('dialog');
  const top = all[all.length - 1];
  if (top === undefined) throw new Error('kein Blatt offen');
  return top;
}

function field(label: string): HTMLInputElement {
  const found = within(sheet()).getByLabelText(label);
  if (!(found instanceof HTMLInputElement)) throw new Error('kein Eingabefeld');
  return found;
}

function type(label: string, value: string): void {
  fireEvent.change(field(label), { target: { value } });
}

function press(name: string | RegExp): void {
  fireEvent.click(within(sheet()).getByRole('button', { name }));
}

function chip(group: string, name: string): void {
  fireEvent.click(
    within(within(sheet()).getByRole('group', { name: group })).getByRole('button', {
      name: (accessible) => accessible.startsWith(name),
    }),
  );
}

export async function openItem(name: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${name}` }));
  const dialog = await screen.findByRole('dialog', { name });
  // Allergene und Steuersatz kommen aus der Pflege-Lesung: Erst dann steht das Blatt ganz.
  await within(dialog).findByRole('group', { name: 'Allergene' });
  return dialog;
}

export async function openSection(summary: RegExp): Promise<void> {
  const found = await within(sheet()).findByText(summary);
  const details = found.closest('details');
  if (details === null) throw new Error('kein Abschnitt');
  details.open = true;
  fireEvent(details, new Event('toggle'));
}

export async function openCategories(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: /^Kategorien/ }));
  const dialog = await screen.findByRole('dialog', { name: 'Kategorien' });
  await within(dialog).findByText(DESSERT_NAME);
  return dialog;
}

export async function openSizes(): Promise<HTMLElement> {
  await openCategories();
  press(/^Größen \(3\): Pizza/);
  const dialog = await screen.findByRole('dialog', { name: `Größen: ${PIZZA_NAME}` });
  await within(dialog).findByText('Party');
  return dialog;
}

export async function openArchive(): Promise<void> {
  const toggle = await screen.findByRole('button', { name: /^(Ansehen \(|Zuklappen$)/ });
  if (toggle.textContent !== 'Zuklappen') fireEvent.click(toggle);
}

export async function openNewItem(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: /^Neuer Artikel/ }));
  return screen.findByRole('dialog', { name: 'Neuer Artikel' });
}

export async function openLegalAsk(): Promise<HTMLElement> {
  await openItem(FUNGHI_NAME);
  chip('Allergene', 'Senf');
  press('Speichern');
  return screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
}

export async function openArchiveAsk(): Promise<HTMLElement> {
  await openItem(COLA_NAME);
  press('Von der Karte nehmen');
  return screen.findByRole('dialog', { name: `${COLA_NAME} von der Karte nehmen?` });
}

export async function openPriceSheet(name: string): Promise<HTMLElement> {
  await openArchive();
  fireEvent.click(await screen.findByRole('button', { name: `Preis eintragen: ${name}` }));
  return screen.findByRole('dialog', { name: `Preis für ${name}` });
}

export interface MenuAction {
  readonly name: string;
  // Was hinausgeht, in dieser Reihenfolge.
  readonly sends: readonly WriteName[];
  // Wie oft Karte und Pflege-Lesung danach neu gelesen werden; so wie beim Inhaber.
  readonly refresh: { readonly menu: number; readonly maintenance: number };
  // Eine Eingabe, die nach einer Ablehnung im offenen Blatt stehen bleibt.
  readonly kept?: { readonly label: string; readonly value: string };
  readonly run: () => Promise<void>;
}

const BOTH = { menu: 1, maintenance: 1 } as const;
const MENU_ONLY = { menu: 1, maintenance: 0 } as const;

export const ACTIONS: readonly MenuAction[] = [
  {
    name: 'Verfügbarkeit umschalten',
    sends: ['setAvailability'],
    refresh: BOTH,
    run: async () => {
      fireEvent.click(await screen.findByRole('button', { name: `Momentan aus: ${FUNGHI_NAME}` }));
    },
  },
  {
    name: 'neuen Artikel anlegen',
    sends: ['createItem'],
    refresh: BOTH,
    kept: { label: 'Name', value: 'Fanta (erfunden)' },
    run: async () => {
      await openNewItem();
      type('Name', 'Fanta (erfunden)');
      press(DRINKS_NAME);
      press('19 %');
      type('Preis in €', '2,50');
      press('Anlegen');
    },
  },
  {
    name: 'Preis ändern',
    sends: ['changePrices'],
    refresh: BOTH,
    kept: { label: 'Groß in €', value: '12,90' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      type('Groß in €', '12,90');
      press('Speichern');
    },
  },
  {
    name: 'Nummer ändern',
    sends: ['changeDetails'],
    refresh: BOTH,
    kept: { label: 'Nummer · freiwillig', value: '26' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      type('Nummer · freiwillig', '26');
      press('Speichern');
    },
  },
  {
    name: 'Kategorie wechseln',
    sends: ['changeDetails'],
    refresh: BOTH,
    run: async () => {
      await openItem(COLA_NAME);
      chip('Kategorie', PASTA_NAME);
      press('Speichern');
    },
  },
  {
    name: 'Allergene nach der Warnung ändern',
    sends: ['changeLegal'],
    refresh: BOTH,
    run: async () => {
      await openLegalAsk();
      press('Änderung bestätigen');
    },
  },
  {
    name: 'Steuersatz nach der Warnung ändern',
    sends: ['changeLegal'],
    refresh: BOTH,
    run: async () => {
      await openItem(FUNGHI_NAME);
      chip('Steuersatz', '19 %');
      press('Speichern');
      await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
      press('Änderung bestätigen');
    },
  },
  {
    name: 'Aufpreis eines Extras ändern',
    sends: ['changeOptionPrices'],
    refresh: BOTH,
    kept: { label: `Groß in €: ${CHEESE_NAME}`, value: '1,80' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Extras und Aufpreise/);
      type(`Groß in €: ${CHEESE_NAME}`, '1,80');
      press('Speichern');
    },
  },
  {
    name: 'von der Karte nehmen',
    sends: ['archiveItem'],
    refresh: BOTH,
    run: async () => {
      await openArchiveAsk();
      press('Von der Karte nehmen');
    },
  },
  {
    name: 'wiederherstellen',
    sends: ['restoreItem'],
    refresh: BOTH,
    run: async () => {
      await openArchive();
      fireEvent.click(
        await screen.findByRole('button', { name: `Wiederherstellen: ${HAWAII_NAME}` }),
      );
    },
  },
  {
    name: 'Preis je Größe eintragen und zurückholen',
    sends: ['setSizePrice', 'restoreItem'],
    refresh: BOTH,
    kept: { label: 'Klein in €', value: '8,50' },
    run: async () => {
      await openPriceSheet(SPINACI_NAME);
      type('Klein in €', '8,50');
      press('Speichern und zurückholen');
    },
  },
  {
    name: 'Einheitspreis eintragen und zurückholen',
    sends: ['setSinglePrice', 'restoreItem'],
    refresh: BOTH,
    kept: { label: 'Preis in €', value: '2,00' },
    run: async () => {
      await openPriceSheet(WATER_NAME);
      type('Preis in €', '2,00');
      press('Speichern und zurückholen');
    },
  },
  {
    name: 'Zutat anlegen',
    sends: ['createIngredient'],
    refresh: BOTH,
    kept: { label: 'Name', value: 'Mais (erfunden)' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      press('Zutat anlegen');
      type('Name', 'Mais (erfunden)');
      press('Zutat speichern');
    },
  },
  {
    name: 'Zutat ändern',
    sends: ['updateIngredient'],
    refresh: BOTH,
    kept: { label: 'Ausgleich in €', value: '0,50' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      press(`Ändern: ${MUSHROOMS_NAME}`);
      type('Ausgleich in €', '0,50');
      press('Zutat speichern');
    },
  },
  {
    name: 'Zutat entfernen',
    sends: ['archiveIngredient'],
    refresh: BOTH,
    run: async () => {
      await openItem(FUNGHI_NAME);
      press(`Ändern: ${MUSHROOMS_NAME}`);
      press('Entfernen');
      press('Entfernen');
    },
  },
  {
    name: 'Extra anlegen',
    sends: ['createOption'],
    refresh: BOTH,
    kept: { label: 'Name des Extras', value: 'Rucola (erfunden)' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Extras und Aufpreise/);
      press('Extra anlegen');
      type('Name des Extras', 'Rucola (erfunden)');
      type('Klein in €: neues Extra', '0,50');
      type('Groß in €: neues Extra', '0,80');
      press('Extra speichern');
    },
  },
  {
    name: 'Extra entfernen',
    sends: ['archiveOption'],
    refresh: BOTH,
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Extras und Aufpreise/);
      press(`Entfernen: ${CHEESE_NAME}`);
      press('Entfernen');
    },
  },
  {
    name: 'Extra wiederherstellen',
    sends: ['restoreOption'],
    refresh: BOTH,
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Extras und Aufpreise/);
      press(`Wiederherstellen: ${OLIVES_NAME}`);
    },
  },
  {
    name: 'Preis in einer neuen Größe',
    sends: ['setSizePrice'],
    refresh: BOTH,
    kept: { label: 'Party in €', value: '18,90' },
    run: async () => {
      await openItem(MARGHERITA_NAME);
      type('Party in €', '18,90');
      press('Speichern');
    },
  },
  {
    name: 'Preis einer Größe entfernen',
    sends: ['removeSizePrice'],
    refresh: BOTH,
    kept: { label: 'Groß in €', value: '' },
    run: async () => {
      await openItem(MARGHERITA_NAME);
      type('Groß in €', '');
      press('Speichern');
    },
  },
  {
    name: 'Einheitspreis einer Größe zuordnen',
    sends: ['assignPriceSize'],
    refresh: BOTH,
    run: async () => {
      await openItem(TONNO_NAME);
      chip('Preis gilt für', 'groß');
      press('Speichern');
    },
  },
  {
    name: 'Kategorie anlegen',
    sends: ['createCategory'],
    refresh: BOTH,
    kept: { label: 'Neue Kategorie', value: 'Salate (erfunden)' },
    run: async () => {
      await openCategories();
      type('Neue Kategorie', 'Salate (erfunden)');
      press('Anlegen');
    },
  },
  {
    name: 'Kategorie umbenennen',
    sends: ['renameCategory'],
    refresh: BOTH,
    kept: { label: 'Name', value: 'Nudeln (erfunden)' },
    run: async () => {
      await openCategories();
      press(`Umbenennen: ${PASTA_NAME}`);
      type('Name', 'Nudeln (erfunden)');
      press('Speichern');
    },
  },
  {
    name: 'Kategorie verschieben',
    sends: ['moveCategory'],
    refresh: BOTH,
    run: async () => {
      await openCategories();
      press(`${DRINKS_NAME} nach oben`);
    },
  },
  {
    name: 'Kategorie entfernen',
    sends: ['removeCategory'],
    refresh: BOTH,
    run: async () => {
      await openCategories();
      press(`Entfernen: ${DESSERT_NAME}`);
      press(/^Entfernen$/);
    },
  },
  {
    name: 'Größe anlegen',
    sends: ['createSize'],
    refresh: BOTH,
    kept: { label: 'Neue Größe', value: 'Familie' },
    run: async () => {
      await openSizes();
      type('Neue Größe', 'Familie');
      press('Anlegen');
    },
  },
  {
    name: 'Größe umbenennen',
    sends: ['renameSize'],
    refresh: BOTH,
    kept: { label: 'Name', value: 'Mittel' },
    run: async () => {
      await openSizes();
      press('Umbenennen: klein');
      type('Name', 'Mittel');
      press('Speichern');
    },
  },
  {
    name: 'Größe verschieben',
    sends: ['moveSize'],
    refresh: BOTH,
    run: async () => {
      await openSizes();
      press('groß nach oben');
    },
  },
  {
    name: 'Größe entfernen',
    sends: ['removeSize'],
    refresh: BOTH,
    run: async () => {
      await openSizes();
      press('Entfernen: Party');
      press(/^Entfernen$/);
    },
  },
  {
    name: 'Wahlgruppe anlegen',
    sends: ['createChoiceGroup'],
    refresh: MENU_ONLY,
    kept: { label: 'Name der Wahlgruppe', value: 'Sauce (erfunden)' },
    run: async () => {
      await openItem(MARGHERITA_NAME);
      await openSection(/^Pflicht-Auswahl/);
      press('Wahlgruppe anlegen');
      type('Name der Wahlgruppe', 'Sauce (erfunden)');
      type('Option 1', 'Tomate');
      press('Gruppe speichern');
    },
  },
  {
    name: 'Wahlgruppe umbenennen',
    sends: ['renameChoiceGroup'],
    refresh: MENU_ONLY,
    kept: { label: 'Name der Wahlgruppe', value: 'Boden (erfunden)' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Pflicht-Auswahl/);
      press(`Umbenennen: ${DOUGH_NAME}`);
      type('Name der Wahlgruppe', 'Boden (erfunden)');
      fireEvent.keyDown(field('Name der Wahlgruppe'), { key: 'Enter' });
    },
  },
  {
    name: 'Wahlgruppe entfernen',
    sends: ['removeChoiceGroup'],
    refresh: MENU_ONLY,
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Pflicht-Auswahl/);
      press(`Entfernen: ${DOUGH_NAME}`);
      press(/^Entfernen$/);
    },
  },
  {
    name: 'Option anlegen',
    sends: ['createChoice'],
    refresh: MENU_ONLY,
    kept: { label: 'Name', value: 'mittel' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Pflicht-Auswahl/);
      press(`Option anlegen: ${DOUGH_NAME}`);
      type('Name', 'mittel');
      press('Option speichern');
    },
  },
  {
    name: 'Option ändern',
    sends: ['updateChoice'],
    refresh: MENU_ONLY,
    kept: { label: 'Aufpreis in €', value: '0,60' },
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Pflicht-Auswahl/);
      press('Ändern: dick');
      type('Aufpreis in €', '0,60');
      press('Option speichern');
    },
  },
  {
    name: 'Option entfernen',
    sends: ['removeChoice'],
    refresh: MENU_ONLY,
    run: async () => {
      await openItem(FUNGHI_NAME);
      await openSection(/^Pflicht-Auswahl/);
      press('Entfernen: dünn');
      press(/^Entfernen$/);
    },
  },
  {
    name: 'Wahlgruppen übernehmen',
    sends: ['copyChoiceGroups'],
    refresh: MENU_ONLY,
    run: async () => {
      await openItem(MARGHERITA_NAME);
      await openSection(/^Pflicht-Auswahl/);
      press('Übernehmen von …');
      press(FUNGHI_NAME);
      press('Übernehmen');
    },
  },
];

// Was gerade angesagt wird: Status- und Alarm-Regionen, die nicht hinter `inert` oder `aria-hidden` liegen.
export function announcedText(): string {
  return [...document.querySelectorAll<HTMLElement>('[role="alert"], [role="status"]')]
    .filter((region) => region.closest('[inert], [aria-hidden="true"]') === null)
    .map((region) => region.textContent)
    .join(' ');
}

// Was sichtbar dasteht: ohne Vorleser-Text und Verborgenes.
export function visibleText(): string {
  const copy = document.body.cloneNode(true);
  if (!(copy instanceof HTMLElement)) throw new Error('Kopie fehlt');
  for (const hidden of copy.querySelectorAll('.visually-hidden, [hidden]')) hidden.remove();
  return copy.textContent;
}
