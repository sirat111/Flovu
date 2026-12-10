// Testhelfer: findet die beiden Ansichten der Betreiber-App über Rollen und sichtbaren Text (Wortlaut aus dem
// bestätigten Entwurf `prototyp/betreiber-anmeldung`), füllt das Formular aus und zeichnet Ansagen auf.
import { fireEvent, screen, within } from '@testing-library/react';

// Erfundene, erkennbar unechte Zugangsdaten; sie gehören zu keinem echten Konto.
export const TEST_LOGIN = 'betrieb-test';
export const TEST_PASSWORD = 'erfunden-Passwort-nur-Test-0001';
export const TEST_CODE = '246810';

export function signInForm(): HTMLFormElement | null {
  const form = screen.queryByRole('form', { name: 'Anmelden' });
  return form instanceof HTMLFormElement ? form : null;
}

export async function findSignInForm(): Promise<HTMLFormElement> {
  const form = await screen.findByRole('form', { name: 'Anmelden' });
  if (!(form instanceof HTMLFormElement)) throw new Error('Anmelden ist kein Formular');
  return form;
}

export function signOutButton(): HTMLElement | null {
  return screen.queryByRole('button', { name: 'Abmelden' });
}

export async function findSignOutButton(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: 'Abmelden' });
}

export function retryButton(): HTMLElement | null {
  return screen.queryByRole('button', { name: 'Erneut versuchen' });
}

export async function findRetryButton(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: 'Erneut versuchen' });
}

function input(label: string): HTMLInputElement {
  const element = screen.getByLabelText(label);
  if (!(element instanceof HTMLInputElement)) throw new Error(`${label} ist kein Eingabefeld`);
  return element;
}

export const loginField = (): HTMLInputElement => input('Anmeldename');
export const passwordField = (): HTMLInputElement => input('Passwort');
export const codeField = (): HTMLInputElement => input('Code');

export function fillSignIn(
  values: { login?: string; password?: string; code?: string } = {},
): void {
  fireEvent.change(loginField(), { target: { value: values.login ?? TEST_LOGIN } });
  fireEvent.change(passwordField(), { target: { value: values.password ?? TEST_PASSWORD } });
  fireEvent.change(codeField(), { target: { value: values.code ?? TEST_CODE } });
}

export function submitButton(form: HTMLFormElement): HTMLButtonElement {
  const button = form.querySelector('button[type="submit"]');
  if (!(button instanceof HTMLButtonElement)) throw new Error('Knopf zum Anmelden fehlt');
  return button;
}

export async function signInThroughForm(): Promise<void> {
  const form = await findSignInForm();
  fillSignIn();
  fireEvent.click(within(form).getByRole('button', { name: 'Anmelden' }));
}

// Text aller Elemente, auf die `aria-describedby` eines Feldes zeigt.
export function describedText(element: HTMLElement): string {
  const ids = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

// Alle Texte, die in eine Live-Region kommen (auch eine Wiederholung desselben Textes). Der Rückgabewert liefert
// den Stand bis jetzt und zeichnet weiter auf.
const LIVE_REGION = '[aria-live], [role="status"], [role="alert"]';

export interface LiveEntry {
  readonly text: string;
  readonly alert: boolean;
}

export function recordLiveEntries(): () => LiveEntry[] {
  const said: LiveEntry[] = [];
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      const element =
        record.target instanceof Element ? record.target : record.target.parentElement;
      const live = element?.closest(LIVE_REGION) ?? null;
      if (live === null) continue;
      const alert =
        live.getAttribute('role') === 'alert' || live.getAttribute('aria-live') === 'assertive';
      const nodes = record.type === 'characterData' ? [record.target] : [...record.addedNodes];
      for (const node of nodes) {
        const text = node.textContent ?? '';
        if (text.trim() !== '') said.push({ text, alert });
      }
    }
  };
  const observer = new MutationObserver(collect);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return () => {
    collect(observer.takeRecords());
    return [...said];
  };
}

// Text aller drängenden Regionen, die gerade im Baum stehen.
export function alertText(): string {
  return [...document.querySelectorAll('[role="alert"]')]
    .map((region) => region.textContent ?? '')
    .join(' ');
}
