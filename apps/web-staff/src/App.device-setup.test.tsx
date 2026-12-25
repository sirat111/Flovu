import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthApi, ListPeopleResult } from './api/auth';
import { App } from './App';
import { ALEX, chooseAnnahme, emptyOrdersApi } from './area/area.test-support';
import { DEVICE_TOKEN_STORAGE_KEY } from './device-token';

// Einrichten eines Tablets (ADR 0037, ADR 0050): Der Server prüft den Geräte-Code beim Absenden, über denselben
// Abruf, der danach die Personen lädt. Ein falscher Code bleibt am Feld stehen und wird nicht gespeichert; ohne
// Antwort geht es weiter, und die Bereichswahl sagt, dass der Code noch nicht geprüft ist. Ein gültiger
// gespeicherter Code wird nie von einem ungeprüften ersetzt. Erfundene Testdaten.

const PEOPLE: ListPeopleResult = { status: 'ok', people: [ALEX] };
const REJECTED =
  'Dieser Geräte-Code gilt nicht. Kopiere ihn noch einmal vollständig oder richte im Inhaber-Bereich ein neues Gerät ein.';
const THROTTLED = 'Zu viele Versuche. Einen Moment warten und erneut versuchen.';
const UNCHECKED = 'Geräte-Code gespeichert, aber noch nicht geprüft.';

// Je Aufruf die nächste Antwort, die letzte gilt weiter; eine Funktion darf werfen oder hängen.
type Reply = ListPeopleResult | (() => Promise<ListPeopleResult>);

function fakeAuth(...replies: readonly [Reply, ...Reply[]]) {
  const asked: string[] = [];
  const api: AuthApi = {
    getSession: () => Promise.resolve({ status: 'unauthenticated' }),
    listPeople(code) {
      const reply = replies[Math.min(asked.length, replies.length - 1)] ?? replies[0];
      asked.push(code);
      return typeof reply === 'function' ? reply() : Promise.resolve(reply);
    },
    login: () => Promise.resolve({ status: 'ok' }),
    logout: () => Promise.resolve({ status: 'ok' }),
  };
  return { api, asked };
}

function pendingReply() {
  let resolve: (value: ListPeopleResult) => void = () => undefined;
  const answer = new Promise<ListPeopleResult>((done) => {
    resolve = done;
  });
  return { reply: () => answer, resolve };
}

const renderApp = (api: AuthApi) => render(<App api={api} ordersApi={emptyOrdersApi} />);
const storedCode = () => localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY);
const choiceHeading = () => screen.findByRole('heading', { name: 'Wähle deinen Bereich' });
const submitButton = () => screen.getByRole('button', { name: 'Einrichten' });

async function setupField(): Promise<HTMLInputElement> {
  const heading = await screen.findByRole('heading', { level: 1, name: 'Tablet einrichten' });
  // Erst den Fokus auf die Überschrift abwarten, sonst holt er ihn danach vom Feld zurück.
  await waitFor(() => expect(document.activeElement).toBe(heading));
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Geräte-Code' });
}

async function submitCode(code: string): Promise<HTMLInputElement> {
  const field = await setupField();
  fireEvent.change(field, { target: { value: code } });
  fireEvent.click(submitButton());
  return field;
}

function hintOf(field: HTMLInputElement): HTMLElement {
  const hint = document.getElementById(field.getAttribute('aria-describedby') ?? '');
  if (hint === null) throw new Error('Hinweis am Feld fehlt');
  return hint;
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Tablet einrichten: der Server prüft den Code beim Absenden', () => {
  it('speichert erst, wenn der Server den Code kennt, und sagt solange, dass geprüft wird', async () => {
    const check = pendingReply();
    const { api, asked } = fakeAuth(check.reply, PEOPLE);
    renderApp(api);
    const field = await submitCode('geraet-erfunden');

    await waitFor(() => expect(hintOf(field).textContent).toBe('Der Code wird geprüft.'));
    expect(submitButton().getAttribute('aria-busy')).toBe('true');
    expect(submitButton().getAttribute('aria-disabled')).toBe('true');
    expect(field.readOnly).toBe(true);
    expect(asked).toEqual(['geraet-erfunden']);
    expect(storedCode()).toBeNull();

    await act(async () => check.resolve(PEOPLE));

    await choiceHeading();
    expect(storedCode()).toBe('geraet-erfunden');
    expect(screen.queryByText(UNCHECKED)).toBeNull();
  });

  it('sagt Prüfung und Fehler in Regionen an, die von Anfang an stehen', async () => {
    const check = pendingReply();
    renderApp(fakeAuth(check.reply).api);
    const field = await setupField();
    const form = field.closest('form');
    if (form === null) throw new Error('Formular fehlt');
    const status = within(form).getByRole('status');
    const alert = form.querySelector('[role="alert"]');
    expect(status.textContent).toBe('');
    expect(alert?.textContent).toBe('');

    await submitCode('geraet-falsch-erfunden');
    expect(status.textContent).toBe('Der Code wird geprüft.');
    await act(async () => check.resolve({ status: 'device_unknown' }));

    expect(status.isConnected).toBe(true);
    expect(status.textContent).toBe('');
    expect(alert?.isConnected).toBe(true);
    expect(alert?.textContent).toBe(REJECTED);
    expect(hintOf(field)).toBe(alert);
  });

  it.each([
    ['unbekannt oder gesperrt', { status: 'device_unknown' }],
    ['in unmöglicher Form', { status: 'bad_request' }],
  ] as const)(
    'sagt bei einem Code, der %s ist, am Feld Bescheid; die Eingabe bleibt, gespeichert wird nichts',
    async (_kind, reply) => {
      renderApp(fakeAuth(reply).api);
      const field = await submitCode('geraet-falsch-erfunden');

      await waitFor(() => expect(hintOf(field).textContent).toBe(REJECTED));
      expect(hintOf(field).getAttribute('role')).toBe('alert');
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(field.value).toBe('geraet-falsch-erfunden');
      expect(field.readOnly).toBe(false);
      expect(document.activeElement).toBe(field);
      expect(storedCode()).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Wähle deinen Bereich' })).toBeNull();
      expect(screen.getByRole('main').textContent).not.toContain('geraet-falsch-erfunden');
    },
  );

  it('nimmt nach einem falschen Code den richtigen; der Hinweis verschwindet schon beim Ändern', async () => {
    const { api } = fakeAuth({ status: 'device_unknown' }, PEOPLE);
    renderApp(api);
    const field = await submitCode('geraet-falsch-erfunden');
    await waitFor(() => expect(hintOf(field).textContent).toBe(REJECTED));

    fireEvent.change(field, { target: { value: 'geraet-richtig-erfunden' } });
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(hintOf(field).textContent).toBe('Der Code wurde beim Einrichten einmal angezeigt.');

    fireEvent.click(submitButton());
    await choiceHeading();
    expect(storedCode()).toBe('geraet-richtig-erfunden');
  });

  it('bremst der Server, bleibt die Eingabe stehen und gilt nicht als falsch', async () => {
    renderApp(fakeAuth({ status: 'throttled' }).api);
    const field = await submitCode('geraet-erfunden');

    await waitFor(() => expect(hintOf(field).textContent).toBe(THROTTLED));
    expect(hintOf(field).getAttribute('role')).toBe('alert');
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(field.value).toBe('geraet-erfunden');
    expect(storedCode()).toBeNull();
  });

  it.each<[string, Reply]>([
    ['ohne Verbindung', { status: 'network' }],
    ['nach dem Zeitlimit', { status: 'timeout' }],
    ['bei gestörtem Server', { status: 'error' }],
    ['bei einem Fehler der App', () => Promise.reject(new Error('erfunden'))],
  ])('führt %s wie bisher weiter und sagt, dass der Code ungeprüft ist', async (_kind, reply) => {
    renderApp(fakeAuth(reply).api);
    await submitCode('geraet-erfunden');

    const heading = await choiceHeading();
    expect(storedCode()).toBe('geraet-erfunden');
    const note = screen.getByRole('group', { name: UNCHECKED });
    expect(note.textContent).toContain('Ob er stimmt, zeigt sich beim Anmelden.');
    // Die Überschrift hat den Fokus; ihre Beschreibung liest den Hinweis mit vor.
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const described = document.getElementById(heading.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toContain(UNCHECKED);
  });

  it('schickt und speichert den Code ohne Leerzeichen und Umbrüche aus dem Kopieren', async () => {
    const { api, asked } = fakeAuth(PEOPLE);
    renderApp(api);
    await submitCode(' geraet-\u00a0erfun\tden \n');

    await choiceHeading();
    expect(asked).toEqual(['geraet-erfunden']);
    expect(storedCode()).toBe('geraet-erfunden');
  });

  it('fragt bei einer Eingabe nur aus Leerzeichen nicht beim Server', async () => {
    const { api, asked } = fakeAuth(PEOPLE);
    renderApp(api);
    const field = await submitCode('   ');

    await waitFor(() => expect(hintOf(field).textContent).toBe('Bitte den Geräte-Code einfügen.'));
    expect(asked).toEqual([]);
  });

  it('schaltet Autokorrektur, Großschreibung und Rechtschreibprüfung am Feld ab', async () => {
    renderApp(fakeAuth(PEOPLE).api);
    const field = await setupField();

    expect(field.getAttribute('autocapitalize')).toBe('none');
    expect(field.getAttribute('autocorrect')).toBe('off');
    expect(field.getAttribute('spellcheck')).toBe('false');
    expect(field.getAttribute('autocomplete')).toBe('off');
  });

  it('fragt bei zwei schnellen Tipps nur einmal', async () => {
    const check = pendingReply();
    const { api, asked } = fakeAuth(check.reply, PEOPLE);
    renderApp(api);
    await submitCode('geraet-erfunden');
    fireEvent.click(submitButton());

    expect(asked).toHaveLength(1);
    await act(async () => check.resolve(PEOPLE));
    await choiceHeading();
  });

  it('speichert nichts mehr, wenn die Antwort erst nach dem Schließen kommt', async () => {
    const check = pendingReply();
    const view = renderApp(fakeAuth(check.reply).api);
    await submitCode('geraet-erfunden');
    view.unmount();

    await act(async () => check.resolve(PEOPLE));
    expect(storedCode()).toBeNull();
  });
});

describe('Gerät unbekannt: Weg zurück zum Einrichten', () => {
  it('führt über den Knopf zum leeren Feld, mit Fokus auf der Überschrift', async () => {
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-gesperrt-erfunden');
    renderApp(fakeAuth({ status: 'device_unknown' }, PEOPLE).api);
    await chooseAnnahme();
    await screen.findByRole('heading', {
      name: 'Dieses Tablet ist nicht als Annahme-Gerät eingerichtet.',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tablet einrichten' }));

    const field = await setupField();
    expect(field.value).toBe('');
    await submitCode('geraet-neu-erfunden');
    await choiceHeading();
    expect(storedCode()).toBe('geraet-neu-erfunden');
  });

  it('löscht nur den abgelehnten Code, nicht einen inzwischen neu gespeicherten', async () => {
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-gesperrt-erfunden');
    const check = pendingReply();
    renderApp(fakeAuth(check.reply, PEOPLE).api);
    await chooseAnnahme();
    // Ein zweiter Tab richtet das Tablet neu ein, während die Antwort zum alten Code noch unterwegs ist.
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-neu-erfunden');
    await act(async () => check.resolve({ status: 'device_unknown' }));

    await choiceHeading();
    expect(storedCode()).toBe('geraet-neu-erfunden');
  });
});

describe('Neuer Geräte-Code aus einem Link: der alte bleibt, bis der neue geprüft ist', () => {
  async function takeNewCode(...replies: readonly [Reply, ...Reply[]]) {
    localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, 'geraet-alt-erfunden');
    window.history.replaceState(null, '', '/#token=geraet-neu-erfunden');
    const auth = fakeAuth(...replies);
    renderApp(auth.api);
    const heading = await screen.findByRole('heading', { name: 'Neuen Geräte-Code übernehmen?' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    fireEvent.click(takeButton());
    return auth;
  }
  const takeButton = () => screen.getByRole('button', { name: 'Neuen Code übernehmen' });

  it('übernimmt den neuen Code, sobald der Server ihn kennt', async () => {
    const check = pendingReply();
    const { asked } = await takeNewCode(check.reply);
    expect(asked).toEqual(['geraet-neu-erfunden']);
    expect(takeButton().getAttribute('aria-busy')).toBe('true');
    expect(storedCode()).toBe('geraet-alt-erfunden');

    await act(async () => check.resolve(PEOPLE));
    await choiceHeading();
    expect(storedCode()).toBe('geraet-neu-erfunden');
  });

  it.each<[string, Reply, string]>([
    ['falsch ist', { status: 'device_unknown' }, 'Der neue Geräte-Code gilt nicht.'],
    ['sich nicht prüfen lässt', { status: 'network' }, 'Der neue Geräte-Code ist nicht geprüft.'],
    ['gebremst wird', { status: 'throttled' }, 'Zu viele Versuche.'],
  ])('behält den alten Code, wenn der neue %s', async (_kind, reply, title) => {
    await takeNewCode(reply);

    const alert = within(screen.getByRole('main')).getByRole('alert');
    await waitFor(() => expect(alert.textContent).toContain(title));
    expect(alert.textContent).toContain('Der alte bleibt gespeichert');
    expect(storedCode()).toBe('geraet-alt-erfunden');

    fireEvent.click(screen.getByRole('button', { name: 'Alten Code behalten' }));
    await choiceHeading();
    expect(storedCode()).toBe('geraet-alt-erfunden');
  });

  it('übernimmt nach einem Ausfall beim zweiten Tipp', async () => {
    await takeNewCode({ status: 'network' }, PEOPLE);
    const alert = within(screen.getByRole('main')).getByRole('alert');
    await waitFor(() => expect(alert.textContent).toContain('nicht geprüft'));

    fireEvent.click(takeButton());
    await choiceHeading();
    expect(storedCode()).toBe('geraet-neu-erfunden');
  });

  it('behält den alten Code, wenn die Person ihn während der Prüfung wählt', async () => {
    const check = pendingReply();
    await takeNewCode(check.reply);
    fireEvent.click(screen.getByRole('button', { name: 'Alten Code behalten' }));
    await choiceHeading();

    await act(async () => check.resolve(PEOPLE));
    expect(storedCode()).toBe('geraet-alt-erfunden');
  });
});
