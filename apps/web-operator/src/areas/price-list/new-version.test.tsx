import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { describedText, recordLiveEntries } from '../../../test/operator-screens';
import {
  deferred,
  rawReply,
  type OperatorServerDouble,
  type Reply,
} from '../../../test/operator-server-double';
import {
  ALL,
  CURRENT,
  LIST_PATH,
  listReply,
  PAST,
  serverWith,
  showPriceList,
  TODAY,
  UPCOMING,
} from '../../../test/price-list-app';

// Formular für eine neue Fassung: Getippter Text wird zu ganzen Cent und Hundertstel Prozent, Fehler stehen am Feld,
// gesendet wird einmal, und ein unklarer Ausgang wird ehrlich so genannt.

const NEW_PATH = '/preisliste/neu';
const NEW_ID = '7e57e57e-0000-4000-8000-0000000000e5';
const MONEY_LABELS = [
  'Basis',
  'Küchenmanager',
  'Weitere Küchenstation',
  'Fahrermanager',
  'Website',
  'KI-Telefon',
  'WhatsApp',
];
const RATE_LABEL = 'Provision KI-Bestellungen, in Prozent';
const SETUP_LABEL = 'Einrichtung einmalig, in Euro';
const LABELS = ['Gültig ab', ...MONEY_LABELS, RATE_LABEL, SETUP_LABEL];
const MONEY_ERROR = 'Betrag wie 12,50 eingeben, höchstens 100.000,00 €.';
const RATE_ERROR = 'Satz wie 1,23 eingeben, höchstens 100,00 %.';
const PAST_DAY_ERROR = 'Nur heute oder später.';
const UNCLEAR = 'Unklar, ob die Fassung angelegt wurde.';

const CONFLICT = 'Inzwischen gibt es eine neuere Fassung.';
const CONFLICT_TEXT =
  'Diese hier wurde nicht angelegt. Erst alle Fassungen ansehen, dann neu ausfüllen.';
const CONFLICT_REPLY = rawReply(409, JSON.stringify({ error: 'version_conflict' }));

const CREATED = { ...CURRENT, id: NEW_ID, created_at: '2026-12-16T10:00:00.000Z' };
const CREATED_REPLY = rawReply(201, JSON.stringify({ version: CREATED }));

function field(label: string): HTMLInputElement {
  const element = screen.getByLabelText(label);
  if (!(element instanceof HTMLInputElement)) throw new Error(`${label} ist kein Eingabefeld`);
  return element;
}

const valuesOf = (labels: readonly string[]): string[] => labels.map((label) => field(label).value);
const type = (label: string, value: string): void => {
  fireEvent.change(field(label), { target: { value } });
};
const submitButton = (): HTMLElement =>
  screen.getByRole('button', { name: /^(?:Fassung anlegen|Wird angelegt …)$/ });
const submit = (): void => {
  fireEvent.click(submitButton());
};

async function openForm({
  list = listReply(ALL),
  post = CREATED_REPLY,
  onSessionLost = () => undefined,
}: {
  readonly list?: Reply;
  readonly post?: Reply;
  readonly onSessionLost?: () => void;
} = {}): Promise<OperatorServerDouble> {
  const server = serverWith({ [LIST_PATH]: list }, { [LIST_PATH]: post });
  showPriceList(NEW_PATH, onSessionLost);
  await screen.findByRole('form', { name: 'Neue Fassung' });
  return server;
}

const sentBodies = (server: OperatorServerDouble): unknown[] =>
  server.to('POST', LIST_PATH).map((request): unknown => JSON.parse(request.body ?? 'null'));

describe('opening the form', () => {
  it('is filled with the version created last, valid from today', async () => {
    await openForm();

    expect(screen.getByRole('heading', { level: 1, name: 'Fassung' })).toBeTruthy();
    expect(valuesOf(LABELS)).toEqual([
      TODAY,
      '22,11',
      '22,22',
      '3,33',
      '44,44',
      '55,55',
      '0,00',
      '0,05',
      '1,23',
      '99,99',
    ]);
    expect(
      screen.getByText(
        'Vorausgefüllt mit der zuletzt angelegten Fassung, gültig ab 01.02.2027. Alle Beträge netto, ohne Umsatzsteuer.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Eine Fassung lässt sich nicht ändern oder löschen. Berichtigen: neue Fassung mit demselben Datum anlegen.',
      ),
    ).toBeTruthy();
  });

  it('takes the version created last, not the one with the latest day', async () => {
    // Ein vertipptes fernes Datum steht in der Liste oben und wurde früher angelegt.
    const typo = { ...UPCOMING, valid_from: '2062-02-01', created_at: '2026-12-15T09:00:00.000Z' };
    await openForm({ list: listReply([typo, CURRENT, PAST]) });

    expect(field('Basis').value).toBe('11,11');
    expect(field('Gültig ab').value).toBe(TODAY);
  });

  it('is empty when there is no version yet, with today as the day', async () => {
    await openForm({ list: listReply([]) });

    expect(field('Gültig ab').value).toBe(TODAY);
    expect(valuesOf(LABELS.slice(1))).toEqual(LABELS.slice(1).map(() => ''));
    expect(screen.queryByText(/Vorausgefüllt/)).toBeNull();
    expect(screen.getByText('Alle Beträge netto, ohne Umsatzsteuer.')).toBeTruthy();
  });

  it('names its groups and never offers remembered input', async () => {
    await openForm();

    const modules = screen.getByRole('group', { name: 'Preis je Modul und Monat, in Euro' });
    expect(within(modules).getAllByRole('textbox')).toHaveLength(MONEY_LABELS.length);
    const rest = screen.getByRole('group', { name: 'Provision und Einrichtung' });
    expect(within(rest).getAllByRole('textbox')).toHaveLength(2);
    for (const label of LABELS.slice(1)) {
      expect(field(label).getAttribute('inputmode')).toBe('decimal');
      expect(field(label).getAttribute('autocomplete')).toBe('off');
    }
    expect(field('Gültig ab').min).toBe(TODAY);
  });

  it('says calmly that a version of the same day will be replaced', async () => {
    await openForm({ list: listReply([UPCOMING]) });
    const note = /gibt es schon eine Fassung/;
    expect(screen.queryByText(note)).toBeNull();

    type('Gültig ab', '2027-02-01');

    expect(
      screen.getByText('Ab 01.02.2027 gibt es schon eine Fassung. Die neue ersetzt sie.'),
    ).toBeTruthy();
    expect(describedText(field('Gültig ab'))).toMatch(note);

    type('Gültig ab', '2027-02-02');
    expect(screen.queryByText(note)).toBeNull();
  });

  it('shows a failure and loads again, and hands an expired session to the app', async () => {
    const server = serverWith({ [LIST_PATH]: 500 });
    const onSessionLost = vi.fn();
    showPriceList(NEW_PATH, onSessionLost);
    expect(await screen.findByText('Die Preisliste ist gerade nicht verfügbar.')).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();

    server.gets.set(LIST_PATH, 401);
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    await waitFor(() => expect(onSessionLost).toHaveBeenCalledTimes(1));
  });
});

describe('creating a version', () => {
  it('sends whole cents and basis points and opens the page of the new version', async () => {
    const server = await openForm();
    const live = recordLiveEntries();
    const historyLength = window.history.length;
    type('Gültig ab', '2027-01-01');
    type('Basis', '1.234,56');
    type('Küchenmanager', ' 22,2 ');
    type('Weitere Küchenstation', '0');
    type('Fahrermanager', '1,15');
    type('Website', '100.000,00');
    type(RATE_LABEL, '1,1');
    type(SETUP_LABEL, '11');

    server.gets.set(LIST_PATH, listReply([CREATED]));
    submit();

    await screen.findByRole('region', { name: 'Gültig' });
    expect(sentBodies(server)).toEqual([
      {
        expected_version_id: UPCOMING.id,
        terms: {
          valid_from: '2027-01-01',
          commission_rate_bp: 110,
          setup_fee_cents: 1100,
          module_prices_cents: {
            base: 123_456,
            kitchen: 2220,
            kitchen_station: 0,
            driver: 115,
            website: 10_000_000,
            phone_ai: 0,
            whatsapp: 5,
          },
        },
      },
    ]);
    const request = server.to('POST', LIST_PATH)[0];
    expect(request?.headers.get('Content-Type')).toBe('application/json');
    expect(request?.credentials).toBe('same-origin');
    expect(window.location.pathname).toBe(`/preisliste/${NEW_ID}`);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Fassung' }));
    expect(live().map((entry) => entry.text)).toEqual(['Fassung angelegt.']);
    // Zurück führt nicht ins abgeschickte Formular.
    expect(window.history.length).toBe(historyLength);
  });

  it('sends once, however often the button is pressed', async () => {
    const open = deferred();
    const server = await openForm({ post: open });

    submit();
    submit();
    fireEvent.submit(screen.getByRole('form', { name: 'Neue Fassung' }));

    const button = submitButton();
    await waitFor(() => expect(button.textContent).toBe('Wird angelegt …'));
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(field('Basis').readOnly).toBe(true);
    expect(server.to('POST', LIST_PATH)).toHaveLength(1);

    await act(async () => open.resolve(500));
    await waitFor(() => expect(submitButton().getAttribute('aria-disabled')).toBeNull());
    expect(field('Basis').readOnly).toBe(false);
    expect(server.to('POST', LIST_PATH)).toHaveLength(1);
  });

  it('does not pull the person back when the answer comes after leaving the form', async () => {
    const open = deferred();
    await openForm({ post: open });
    submit();
    fireEvent.click(screen.getByRole('link', { name: 'Zur Preisliste' }));
    await screen.findByRole('region', { name: 'Preise am Stichtag' });

    await act(async () => open.resolve(CREATED_REPLY));

    expect(window.location.pathname).toBe('/preisliste');
  });

  it('hands an expired session to the app', async () => {
    const onSessionLost = vi.fn();
    await openForm({ post: 401, onSessionLost });

    submit();

    await waitFor(() => expect(onSessionLost).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(UNCLEAR)).toBeNull();
  });
});

describe('errors at the fields', () => {
  it.each([
    ['Basis', '', MONEY_ERROR],
    ['Küchenmanager', '22.22', MONEY_ERROR],
    ['Fahrermanager', '-1', MONEY_ERROR],
    ['KI-Telefon', '100.000,01', MONEY_ERROR],
    [SETUP_LABEL, 'elf', MONEY_ERROR],
    [RATE_LABEL, '100,01', RATE_ERROR],
    ['Gültig ab', '', 'Datum fehlt oder ist ungültig.'],
    ['Gültig ab', '2026-12-15', PAST_DAY_ERROR],
  ])(
    'names the error of "%s" with the input "%s" and moves the focus there',
    async (label, value, message) => {
      const server = await openForm();
      const live = recordLiveEntries();
      type(label, value);

      submit();

      await waitFor(() => expect(document.activeElement).toBe(field(label)));
      expect(field(label).getAttribute('aria-invalid')).toBe('true');
      expect(describedText(field(label))).toContain(message);
      expect(field(label).value).toBe(value);
      expect(server.to('POST', LIST_PATH)).toHaveLength(0);
      const said = live().filter((entry) => entry.alert);
      expect(said.map((entry) => entry.text)).toEqual([`Ein Feld prüfen. ${label}.`]);

      // Der Fehler verschwindet, sobald im Feld getippt wird.
      type(label, label === 'Gültig ab' ? TODAY : '1,11');
      expect(field(label).getAttribute('aria-invalid')).toBeNull();
      expect(describedText(field(label))).not.toContain(message);
    },
  );

  it('marks every wrong field at once and starts with the first one on the page', async () => {
    await openForm({ list: listReply([]) });
    const live = recordLiveEntries();

    submit();

    await waitFor(() => expect(document.activeElement).toBe(field('Basis')));
    const wrong = LABELS.filter((label) => field(label).getAttribute('aria-invalid') === 'true');
    expect(wrong).toEqual(LABELS.slice(1));
    expect(live().map((entry) => entry.text)).toEqual(['9 Felder prüfen. Basis.']);
  });

  it('moves the focus again when the same input is sent again', async () => {
    await openForm();
    type('Basis', 'elf');
    submit();
    await waitFor(() => expect(document.activeElement).toBe(field('Basis')));

    submitButton().focus();
    submit();

    await waitFor(() => expect(document.activeElement).toBe(field('Basis')));
  });

  it('shows the answer "day is in the past" at the day, as after midnight', async () => {
    const server = await openForm({
      post: rawReply(400, JSON.stringify({ error: 'valid_from_in_past' })),
    });
    const live = recordLiveEntries();

    submit();

    await waitFor(() => expect(document.activeElement).toBe(field('Gültig ab')));
    expect(server.to('POST', LIST_PATH)).toHaveLength(1);
    expect(describedText(field('Gültig ab'))).toContain(PAST_DAY_ERROR);
    expect(live().map((entry) => entry.text)).toEqual(['Ein Feld prüfen. Gültig ab.']);
    expect(field('Basis').value).toBe('22,11');
    expect(screen.queryByText(UNCLEAR)).toBeNull();
  });
});

describe('when the answer is no confirmation', () => {
  it.each<[string, Reply]>([
    ['no network', 'network-error'],
    ['a crash inside the request', 'crash'],
    ['a server error', 500],
    ['a gateway that gave up', 504],
    ['a confirmation that cannot be read', rawReply(201, '<html>')],
    ['a confirmation in another shape', rawReply(201, JSON.stringify({ version: { id: NEW_ID } }))],
    ['a success of another kind', rawReply(200, JSON.stringify({ version: CREATED }))],
  ])('says honestly that the outcome is unclear for %s', async (_label, reply) => {
    const server = await openForm({ post: reply });
    const live = recordLiveEntries();
    type('Basis', '11,11');

    submit();

    expect(await screen.findByText(UNCLEAR)).toBeTruthy();
    expect(
      screen.getByText(
        'Sieh zuerst unter „Alle Fassungen“ nach, bevor du sie noch einmal anlegst.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Alle Fassungen ansehen' }).getAttribute('href')).toBe(
      '/preisliste',
    );
    const said = live().filter((entry) => entry.alert);
    expect(said).toHaveLength(1);
    expect(said[0]?.text).toContain(UNCLEAR);
    // Die Eingaben bleiben; nichts wird von selbst noch einmal gesendet.
    expect(field('Basis').value).toBe('11,11');
    expect(window.location.pathname).toBe(NEW_PATH);
    expect(server.to('POST', LIST_PATH)).toHaveLength(1);
  });

  it('says that the outcome is unclear when the server stays silent until the time limit', async () => {
    const limit = new AbortController();
    await openForm({ post: deferred() });
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    submit();

    act(() => limit.abort(new DOMException('timeout', 'TimeoutError')));

    expect(await screen.findByText(UNCLEAR)).toBeTruthy();
  });

  it.each<[string, Reply]>([
    ['refused input', 400],
    ['a refused origin', 403],
  ])('says clearly that nothing was created for %s', async (_label, reply) => {
    await openForm({ post: reply });
    const live = recordLiveEntries();

    submit();

    expect(await screen.findByText('Fassung nicht angelegt.')).toBeTruthy();
    expect(
      screen.getByText('Der Server hat die Eingabe abgelehnt. Es wurde nichts angelegt.'),
    ).toBeTruthy();
    expect(screen.queryByText(UNCLEAR)).toBeNull();
    expect(live().map((entry) => entry.text)).toEqual([
      'Fassung nicht angelegt. Der Server hat die Eingabe abgelehnt. Es wurde nichts angelegt.',
    ]);
    expect(field('Basis').value).toBe('22,11');
  });

  it('drops the old message with the next attempt', async () => {
    const server = await openForm({ post: 400 });
    submit();
    await screen.findByText('Fassung nicht angelegt.');

    server.posts.set(LIST_PATH, 500);
    submit();

    expect(await screen.findByText(UNCLEAR)).toBeTruthy();
    expect(screen.queryByText('Fassung nicht angelegt.')).toBeNull();
  });

  // Zwei offene Fenster: Das andere hat inzwischen eine Fassung angelegt.
  it('says that there is a newer version, keeps the input and shows the way there', async () => {
    const server = await openForm({ post: CONFLICT_REPLY });
    const live = recordLiveEntries();
    type('Basis', '11,11');

    submit();

    expect(await screen.findByText(CONFLICT)).toBeTruthy();
    expect(screen.getByText(CONFLICT_TEXT)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Alle Fassungen ansehen' }).getAttribute('href')).toBe(
      '/preisliste',
    );
    expect(field('Basis').value).toBe('11,11');
    expect(window.location.pathname).toBe(NEW_PATH);
    expect(live()).toContainEqual({ text: `${CONFLICT} ${CONFLICT_TEXT}`, alert: true });
    // Kein stilles Neuladen, kein zweiter Versuch.
    expect(server.to('GET', LIST_PATH)).toHaveLength(1);
    expect(server.to('POST', LIST_PATH)).toHaveLength(1);
  });

  it('says that the version was probably created when the conflict follows an unclear outcome', async () => {
    const server = await openForm({ post: 'network-error' });
    submit();
    await screen.findByText(UNCLEAR);

    server.posts.set(LIST_PATH, CONFLICT_REPLY);
    submit();

    expect(await screen.findByText('Vermutlich schon angelegt.')).toBeTruthy();
    expect(screen.queryByText(CONFLICT)).toBeNull();
    expect(screen.getByRole('link', { name: 'Alle Fassungen ansehen' })).toBeTruthy();
  });

  it.each<[string, Reply]>([
    ['refused input', 400],
    ['a day in the past', rawReply(400, JSON.stringify({ error: 'valid_from_in_past' }))],
  ])('stays unclear when the next attempt is answered with %s', async (_label, reply) => {
    const server = await openForm({ post: 'network-error' });
    submit();
    await screen.findByText(UNCLEAR);

    server.posts.set(LIST_PATH, reply);
    const live = recordLiveEntries();
    submit();

    await waitFor(() => expect(server.to('POST', LIST_PATH)).toHaveLength(2));
    await waitFor(() => expect(submitButton().getAttribute('aria-disabled')).toBeNull());
    expect(screen.getByText(UNCLEAR)).toBeTruthy();
    // Auch zu hören, nicht nur zu sehen.
    expect(
      live()
        .map((entry) => entry.text)
        .join(' '),
    ).toContain(UNCLEAR);
    expect(screen.queryByText('Fassung nicht angelegt.')).toBeNull();
  });
});

describe('traces', () => {
  it('leaves no amount in address, title, announcement, console or browser storage', async () => {
    const spies = [
      vi.spyOn(Storage.prototype, 'getItem'),
      vi.spyOn(Storage.prototype, 'setItem'),
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(() => undefined),
      ),
    ];
    const server = await openForm({ post: 500 });
    const live = recordLiveEntries();
    submit();
    await screen.findByText(UNCLEAR);
    server.gets.set(LIST_PATH, listReply([CREATED]));
    server.posts.set(LIST_PATH, CREATED_REPLY);
    submit();
    await screen.findByRole('region', { name: 'Gültig' });

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    const traces = [window.location.href, document.title, ...live().map((entry) => entry.text)];
    expect(traces.join(' ')).not.toMatch(/22,11|2211|1,23|99,99/);
  });
});
