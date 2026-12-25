// Testhelfer für Getipptes, das nicht verloren gehen darf: die ganze App mit Kunden, Vertrag und Preisliste, je Formular
// der Betreiber-App ein Fall und die Wege, auf denen man es verlässt. Namen, Beträge und Codes sind erfunden.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { expect } from 'vitest';
import { OperatorApp } from '../src/OperatorApp';
import {
  ALPHA,
  contractPath,
  contractReply,
  customerPath,
  effectivePath,
  LIST,
  listOn,
  NAME_ALPHA,
  TODAY,
} from './contract-app';
import {
  rawReply,
  stubOperatorServer,
  type OperatorServerDouble,
  type Reply,
} from './operator-server-double';
import { ALL, LIST_PATH, listReply } from './price-list-app';

export const CUSTOMER_PAGE = `/kunden/${ALPHA}`;
export const CONTRACT_FORM = `${CUSTOMER_PAGE}/vertrag/neu`;
export const PRICE_LIST_PAGE = '/preisliste';
export const PRICE_LIST_FORM = '/preisliste/neu';

const CUSTOMER_REPLY = rawReply(
  200,
  JSON.stringify({
    customer: {
      entry: 'complete',
      tenant_id: ALPHA,
      name: NAME_ALPHA,
      created_at: '2026-11-03T09:00:00.000Z',
    },
    can_enter: true,
    has_contract: true,
  }),
);

export function serverForForms(
  replies: Readonly<Record<string, Reply>> = {},
): OperatorServerDouble {
  const server = stubOperatorServer({ session: 200 });
  const gets: Readonly<Record<string, Reply>> = {
    [customerPath(ALPHA)]: CUSTOMER_REPLY,
    [contractPath(ALPHA)]: contractReply(ALPHA, []),
    [effectivePath(TODAY)]: listOn(TODAY, LIST),
    [LIST_PATH]: listReply(ALL),
    ...replies,
  };
  for (const [path, reply] of Object.entries(gets)) server.gets.set(path, reply);
  return server;
}

// Die ganze App auf `path`, davor im Verlauf `from`.
export function startApp(path: string, from: string): void {
  window.history.replaceState(null, '', from);
  window.history.pushState(null, '', path);
  render(
    <StrictMode>
      <OperatorApp />
    </StrictMode>,
  );
}

export const shownPath = (): string =>
  window.location.pathname + window.location.search + window.location.hash;

export interface FormCase {
  readonly name: string;
  // Datei unter `src`, die den Rahmen zeichnet; `test/forms-guarded.test.ts` verlangt für jede einen Fall.
  readonly file: string;
  // Wohin es speichert; `null`: Es zeigt oder prüft nur etwas.
  readonly savesTo: string | null;
  readonly path: string;
  // Seite davor im Verlauf.
  readonly from: string;
  readonly formName: string | null;
  readonly field: string;
  readonly typed: string;
  // Link auf derselben Seite und wohin er führt.
  readonly link: string;
  readonly linkTo: string;
  // Der andere Bereich in der Seitenleiste.
  readonly menu: string;
  readonly menuTo: string;
}

export const FORMS: readonly FormCase[] = [
  {
    name: 'Vertrag',
    file: 'areas/customers/contract/ContractForm.tsx',
    savesTo: contractPath(ALPHA),
    path: CONTRACT_FORM,
    from: '/kunden',
    formName: `Erste Fassung für ${NAME_ALPHA}`,
    field: 'Basis, Preis im Monat, in Euro',
    typed: '19,19',
    link: 'Zum Kunden',
    linkTo: CUSTOMER_PAGE,
    menu: 'Preisliste',
    menuTo: PRICE_LIST_PAGE,
  },
  {
    name: 'Preisliste',
    file: 'areas/price-list/NewVersionPage.tsx',
    savesTo: LIST_PATH,
    path: PRICE_LIST_FORM,
    from: '/kunden',
    formName: 'Neue Fassung',
    field: 'Basis',
    typed: '19,19',
    link: 'Zur Preisliste',
    linkTo: PRICE_LIST_PAGE,
    menu: 'Kunden',
    menuTo: '/kunden',
  },
  {
    name: 'Stichtag',
    file: 'areas/price-list/DayPrices.tsx',
    savesTo: null,
    path: PRICE_LIST_PAGE,
    from: '/kunden',
    formName: null,
    field: 'Stichtag',
    typed: '2027-03-01',
    link: 'Neue Fassung',
    linkTo: PRICE_LIST_FORM,
    menu: 'Kunden',
    menuTo: '/kunden',
  },
  {
    name: 'Einmal-Code',
    file: 'areas/customers/EnterRestaurant.tsx',
    savesTo: null,
    path: CUSTOMER_PAGE,
    from: PRICE_LIST_PAGE,
    formName: 'Code bestätigen',
    field: 'Code',
    typed: '1234',
    link: 'Alle Kunden',
    linkTo: '/kunden',
    menu: 'Preisliste',
    menuTo: PRICE_LIST_PAGE,
  },
];

export function fieldOf(form: Pick<FormCase, 'field'>): HTMLInputElement {
  const element = screen.getByLabelText(form.field);
  if (!(element instanceof HTMLInputElement)) throw new Error(`${form.field} ist kein Feld`);
  return element;
}

export async function openForm(form: FormCase): Promise<void> {
  startApp(form.path, form.from);
  if (form.name === 'Einmal-Code') {
    fireEvent.click(await screen.findByRole('button', { name: 'In den Betrieb gehen' }));
  }
  if (form.formName !== null) await screen.findByRole('form', { name: form.formName });
  await screen.findByLabelText(form.field);
}

export function type(form: Pick<FormCase, 'field'>, value: string): void {
  const field = fieldOf(form);
  field.focus();
  fireEvent.change(field, { target: { value } });
}

// Wie ein echter Klick: Der Fokus geht zuerst auf das Element.
export function press(element: HTMLElement): void {
  act(() => element.focus());
  fireEvent.click(element);
}

export async function pressBack(): Promise<void> {
  const arrived = new Promise<void>((resolve) => {
    window.addEventListener('popstate', () => resolve(), { once: true });
  });
  await act(async () => {
    window.history.back();
    await arrived;
  });
}

export interface Way {
  readonly name: string;
  readonly take: (form: FormCase) => Promise<HTMLElement>;
  // Ist man danach dort, wohin der Weg führt?
  readonly arrived: (form: FormCase) => Promise<void>;
}

const pageLink = (form: FormCase): HTMLElement =>
  within(screen.getByRole('main')).getByRole('link', { name: form.link });
const menuLink = (form: FormCase): HTMLElement =>
  within(screen.getByRole('navigation', { name: 'Bereiche' })).getByRole('link', {
    name: form.menu,
  });

// `take` gibt zurück, wo der Fokus vorher stand.
export const WAYS: readonly Way[] = [
  {
    name: 'der Link auf der Seite',
    take: async (form) => {
      const link = pageLink(form);
      press(link);
      return link;
    },
    arrived: async (form) => expect(shownPath()).toBe(form.linkTo),
  },
  {
    name: 'ein Menüpunkt',
    take: async (form) => {
      const link = menuLink(form);
      press(link);
      return link;
    },
    arrived: async (form) => expect(shownPath()).toBe(form.menuTo),
  },
  {
    name: 'die Zurück-Taste',
    take: async (form) => {
      const field = fieldOf(form);
      act(() => field.focus());
      await pressBack();
      return field;
    },
    arrived: async (form) => waitFor(() => expect(shownPath()).toBe(form.from)),
  },
  {
    name: '„Abmelden“',
    take: async () => {
      const button = screen.getByRole('button', { name: 'Abmelden' });
      press(button);
      return button;
    },
    arrived: async () => {
      await screen.findByRole('form', { name: 'Anmelden' });
    },
  },
];

export const question = (): HTMLElement | null =>
  screen.queryByRole('dialog', { name: 'Eingabe verwerfen?' });

// „Verwerfen“ heißt beim Abmelden „Verwerfen und abmelden“.
export function answer(label: 'Weiter bearbeiten' | 'Verwerfen'): void {
  const dialog = question();
  if (dialog === null) throw new Error('Keine Rückfrage offen');
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(`^${label}`) }));
}
