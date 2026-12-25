import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ALPHA, contractPath, contractReply, TODAY, version } from '../test/contract-app';
import { alertText, recordLiveEntries } from '../test/operator-screens';
import {
  deferred,
  rawReply,
  type Deferred,
  type OperatorServerDouble,
  type RawReply,
} from '../test/operator-server-double';
import {
  ALL,
  CURRENT,
  effectivePath,
  effectiveReply,
  LIST_PATH,
  listReply,
} from '../test/price-list-app';
import {
  answer as answerQuestion,
  CONTRACT_FORM,
  CUSTOMER_PAGE,
  fieldOf,
  FORMS,
  openForm,
  press,
  pressBack,
  PRICE_LIST_PAGE,
  question,
  serverForForms,
  shownPath,
  type,
  type FormCase,
} from '../test/unsaved-app';

// Wer während des Speicherns weggeht, sieht danach den Stand des Servers: die neue Fassung, sobald es sie gibt, und eine
// sichtbare Meldung, wenn sie nicht angelegt wurde. Beträge und Namen sind erfunden.

const contract = FORMS[0] as FormCase; // Die Liste steht fest: zuerst der Vertrag, dann die Preisliste.
const priceList = FORMS[1] as FormCase;

const refusal = (status: number, error: string): RawReply =>
  rawReply(status, JSON.stringify({ error }));
const CREATED = rawReply(201, JSON.stringify({ tenant_id: ALPHA, version_no: 1 }));
const NEW_ID = '7e57e57e-0000-4000-8000-0000000000e5';
const NEW = {
  ...CURRENT,
  id: NEW_ID,
  created_at: '2026-12-16T10:00:00.000Z',
  module_prices_cents: { ...CURRENT.module_prices_cents, base: 1919 },
};
const NEW_LIST = rawReply(201, JSON.stringify({ version: NEW }));

interface Sent {
  readonly server: OperatorServerDouble;
  readonly answer: Deferred;
}

async function send(form: FormCase, postPath: string): Promise<Sent> {
  const server = serverForForms();
  const answer = deferred();
  server.posts.set(postPath, answer);
  await openForm(form);
  type(form, form.typed);
  fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
  return { server, answer };
}

const sendContract = (): Promise<Sent> => send(contract, contractPath(ALPHA));

const menu = (name: string): HTMLElement =>
  within(screen.getByRole('navigation', { name: 'Bereiche' })).getByRole('link', { name });

describe('Vertrag: weggegangen, während gespeichert wird', () => {
  it('die Kundenseite zeigt die neue Fassung, sobald sie angelegt ist', async () => {
    const { server, answer } = await sendContract();
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    await screen.findByText(/^Noch kein Vertrag/);
    const said = recordLiveEntries();

    server.gets.set(contractPath(ALPHA), contractReply(ALPHA, [version(1, 'current')]));
    await act(async () => answer.resolve(CREATED));

    expect(await screen.findByRole('table', { name: 'Verlauf' })).toBeTruthy();
    expect(screen.queryByText(/^Noch kein Vertrag/)).toBeNull();
    expect(shownPath()).toBe(CUSTOMER_PAGE);
    expect(said()).toEqual([{ text: 'Vertrag: Fassung angelegt.', alert: false }]);
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(1);
  });

  it('auch nach der Zurück-Taste und wenn die Kundenseite noch lädt', async () => {
    const { server, answer } = await sendContract();
    await pressBack();
    expect(shownPath()).toBe(contract.from);
    const old = deferred();
    server.gets.set(contractPath(ALPHA), old);
    act(() => {
      window.history.pushState(null, '', CUSTOMER_PAGE);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByText('Vertrag wird geladen …');

    server.gets.set(contractPath(ALPHA), contractReply(ALPHA, [version(1, 'current')]));
    await act(async () => answer.resolve(CREATED));
    await act(async () => old.resolve(contractReply(ALPHA, [])));

    expect(await screen.findByRole('table', { name: 'Verlauf' })).toBeTruthy();
    expect(screen.queryByText(/^Noch kein Vertrag/)).toBeNull();
  });

  it('der Fokus geht nicht verloren, wenn sein Element dem neuen Stand weicht', async () => {
    const { server, answer } = await sendContract();
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    const link = await screen.findByRole('link', { name: 'Vertrag anlegen' });
    act(() => link.focus());

    server.gets.set(contractPath(ALPHA), contractReply(ALPHA, [version(1, 'current')]));
    await act(async () => answer.resolve(CREATED));
    await screen.findByRole('table', { name: 'Verlauf' });
    expect(document.activeElement).not.toBe(document.body);
  });

  it.each([
    [
      'eine neuere Fassung kam dazwischen',
      refusal(409, 'version_conflict'),
      'Vertrag: Inzwischen gibt es eine neuere Fassung.',
      'Diese hier wurde nicht angelegt. Erst den Verlauf ansehen, dann neu ausfüllen.',
    ],
    [
      'der Server lehnt ab',
      refusal(400, 'bad_request'),
      'Vertrag: Fassung nicht angelegt.',
      'Der Server hat die Eingabe abgelehnt. Es wurde nichts angelegt.',
    ],
    [
      'der Ausgang ist unklar',
      500,
      'Vertrag: Unklar, ob die Fassung angelegt wurde.',
      'Sieh zuerst beim Kunden im Verlauf nach, bevor du sie noch einmal anlegst.',
    ],
  ] as const)(
    '%s: Die Meldung bleibt stehen, bis sie jemand schließt',
    async (_name, reply, title, text) => {
      const { answer } = await sendContract();
      press(menu('Kunden'));
      await act(async () => answer.resolve(reply));

      const main = within(screen.getByRole('main'));
      expect(await main.findByText(title)).toBeTruthy();
      expect(main.getByText(text)).toBeTruthy();
      expect(alertText()).toBe(`${title} ${text}`);

      // Auch nach einem Seitenwechsel noch da; der Link führt zum betroffenen Kunden, ohne ihn zu nennen.
      press(main.getByRole('link', { name: 'Zum Kunden' }));
      expect(shownPath()).toBe(CUSTOMER_PAGE);
      expect(main.getByText(title)).toBeTruthy();
      // Dort angekommen, führte er nirgends mehr hin.
      expect(main.queryByRole('link', { name: 'Zum Kunden' })).toBeNull();

      press(main.getByRole('button', { name: 'Schließen' }));
      expect(main.queryByText(title)).toBeNull();
      expect(document.activeElement).toBe(main.getByRole('heading', { level: 1 }));
    },
  );

  it('steht das Formular noch da, erscheint die Meldung nur dort', async () => {
    const { answer } = await sendContract();
    await act(async () => answer.resolve(500));
    expect(await screen.findByText('Unklar, ob die Fassung angelegt wurde.')).toBeTruthy();
    expect(screen.queryByText('Vertrag: Unklar, ob die Fassung angelegt wurde.')).toBeNull();
    expect(shownPath()).toBe(CONTRACT_FORM);
    expect(fieldOf(contract).value).toBe(contract.typed);
  });
});

describe('Preisliste: weggegangen, während gespeichert wird', () => {
  it('Fassungen und Preise am Stichtag zeigen den neuen Stand', async () => {
    const { server, answer } = await send(priceList, LIST_PATH);
    press(screen.getByRole('link', { name: 'Zur Preisliste' }));
    await screen.findByRole('heading', { name: 'Preise am Stichtag' });
    const prices = () => screen.getByRole('region', { name: 'Preise am Stichtag' }).textContent;
    expect(prices()).toContain('11,11');

    server.gets.set(
      LIST_PATH,
      listReply([
        NEW,
        ...ALL.map((v) => (v === CURRENT ? { ...v, status: 'superseded' as const } : v)),
      ]),
    );
    server.gets.set(effectivePath(TODAY), effectiveReply(TODAY, NEW));
    await act(async () => answer.resolve(NEW_LIST));

    await waitFor(() => expect(prices()).toContain('19,19'));
    expect(prices()).not.toContain('11,11');
    expect(document.querySelector(`a[href="${PRICE_LIST_PAGE}/${NEW_ID}"]`)).not.toBeNull();
    expect(shownPath()).toBe(PRICE_LIST_PAGE);
  });

  it.each([
    ['unklar', 500, 'Preisliste: Unklar, ob die Fassung angelegt wurde.'],
    ['abgelehnt', refusal(400, 'bad_request'), 'Preisliste: Fassung nicht angelegt.'],
    [
      'Tag inzwischen vorbei',
      refusal(400, 'valid_from_in_past'),
      'Preisliste: Fassung nicht angelegt.',
    ],
  ] as const)('%s: steht sichtbar da', async (_name, reply, title) => {
    const { answer } = await send(priceList, LIST_PATH);
    press(menu('Kunden'));
    await act(async () => answer.resolve(reply));
    const main = within(screen.getByRole('main'));
    expect(await main.findByText(title)).toBeTruthy();
    expect(main.getByRole('link', { name: 'Alle Fassungen ansehen' }).getAttribute('href')).toBe(
      PRICE_LIST_PAGE,
    );
  });
});

describe('danach lässt sich der Stand nicht neu laden', () => {
  const STALE = 'Der Stand hier ist vielleicht veraltet.';
  const day = FORMS[2] as FormCase; // Der Stichtag steht an dritter Stelle.

  it('die Kundenseite behält den alten, sagt das und holt ihn auf Knopfdruck', async () => {
    const { server, answer } = await sendContract();
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    await screen.findByText(/^Noch kein Vertrag/);
    server.gets.set(contractPath(ALPHA), 'network-error');
    await act(async () => answer.resolve('network-error'));

    expect(await screen.findByText(STALE)).toBeTruthy();
    expect(screen.getByText(/^Noch kein Vertrag/)).toBeTruthy();
    // Die wichtigere Ansage bleibt stehen: Nur sie sagt, dass der Ausgang offen ist.
    expect(alertText()).toContain('Vertrag: Unklar, ob die Fassung angelegt wurde.');

    const again = deferred();
    server.gets.set(contractPath(ALPHA), again);
    press(screen.getByRole('button', { name: 'Erneut versuchen' }));
    // Der Hinweis gilt, bis der neue Stand da ist.
    expect(screen.getByText(STALE)).toBeTruthy();
    const loading = screen.getByRole('button', { name: 'Wird geladen …' });
    expect(loading.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(loading);

    const said = recordLiveEntries();
    await act(async () => again.resolve(contractReply(ALPHA, [version(1, 'current')])));
    expect(await screen.findByRole('table', { name: 'Verlauf' })).toBeTruthy();
    expect(screen.queryByText(STALE)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(said()).toEqual([{ text: 'Der Stand ist jetzt aktuell.', alert: false }]);
  });

  it('scheitert auch der Knopf, steht der alte Stand mit dem Hinweis wieder da', async () => {
    const { server, answer } = await sendContract();
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    await screen.findByText(/^Noch kein Vertrag/);
    server.gets.set(contractPath(ALPHA), 500);
    await act(async () => answer.resolve(CREATED));
    await screen.findByText(STALE);

    await act(async () => press(screen.getByRole('button', { name: 'Erneut versuchen' })));
    expect(await screen.findByText(STALE)).toBeTruthy();
    expect(screen.getByText(/^Noch kein Vertrag/)).toBeTruthy();
  });

  it('war er noch gar nicht da, verdrängt das nicht die Ansage über das Speichern', async () => {
    const { server, answer } = await sendContract();
    server.gets.set(contractPath(ALPHA), deferred());
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    await screen.findByText('Vertrag wird geladen …');
    server.gets.set(contractPath(ALPHA), 'network-error');
    await act(async () => answer.resolve('network-error'));

    const main = within(screen.getByRole('main'));
    expect(await main.findByText('Der Vertrag ist gerade nicht verfügbar.')).toBeTruthy();
    expect(alertText()).toContain('Vertrag: Unklar, ob die Fassung angelegt wurde.');
  });

  it('auch wo es nichts zu zeigen gibt', async () => {
    const { server, answer } = await send(priceList, LIST_PATH);
    act(() => {
      window.history.pushState(null, '', `${PRICE_LIST_PAGE}/7e57e57e-0000-4000-8000-0000000000ff`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByText('Diese Fassung gibt es nicht.');
    server.gets.set(LIST_PATH, 'network-error');
    await act(async () => answer.resolve('network-error'));
    expect(await screen.findByText(STALE)).toBeTruthy();
    expect(screen.getByText('Diese Fassung gibt es nicht.')).toBeTruthy();
  });

  it('auf der Preisliste gilt der eine Hinweis auch für die Preise am Stichtag, und ein Knopf holt beides', async () => {
    const { server, answer } = await send(priceList, LIST_PATH);
    press(screen.getByRole('link', { name: 'Zur Preisliste' }));
    await screen.findByLabelText(day.field);
    server.gets.set(LIST_PATH, 'network-error');
    server.gets.set(effectivePath(TODAY), 'network-error');
    await act(async () => answer.resolve('network-error'));
    await screen.findByText(STALE);
    const prices = () => screen.getByRole('region', { name: 'Preise am Stichtag' }).textContent;
    expect(prices()).toContain('11,11');
    expect(screen.getAllByRole('button', { name: 'Erneut versuchen' })).toHaveLength(1);

    server.gets.set(LIST_PATH, listReply(ALL));
    server.gets.set(
      effectivePath(TODAY),
      effectiveReply(TODAY, {
        ...CURRENT,
        module_prices_cents: { ...CURRENT.module_prices_cents, base: 1919 },
      }),
    );
    press(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(prices()).toContain('19,19'));
    expect(screen.queryByText(STALE)).toBeNull();
  });

  it('ein getippter Stichtag bleibt stehen, auch unter einer offenen Rückfrage', async () => {
    const { server, answer } = await send(priceList, LIST_PATH);
    press(screen.getByRole('link', { name: 'Zur Preisliste' }));
    await screen.findByLabelText(day.field);
    type(day, day.typed);
    press(menu('Kunden'));
    expect(question()).not.toBeNull();

    server.gets.set(LIST_PATH, 'network-error');
    server.gets.set(effectivePath(TODAY), 'network-error');
    await act(async () => answer.resolve('network-error'));
    await screen.findByText(STALE);
    answerQuestion('Weiter bearbeiten');
    expect(fieldOf(day).value).toBe(day.typed);

    server.gets.set(LIST_PATH, listReply(ALL));
    press(within(noteWith(STALE)).getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(screen.queryByText(STALE)).toBeNull());
    expect(fieldOf(day).value).toBe(day.typed);
  });

  const noteWith = (title: string): HTMLElement => {
    const note = screen.getByText(title).closest('.notes');
    if (!(note instanceof HTMLElement)) throw new Error('Kein Hinweis');
    return note;
  };
});

describe('das Fenster schließen, während noch gespeichert wird', () => {
  // `true`: Der Browser fragt vor dem Neuladen oder Schließen.
  const browserAsks = (): boolean =>
    !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  it('fragt auch, wenn das Formular schon verlassen ist: Sonst bräche die Anfrage ab', async () => {
    const { answer } = await sendContract();
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    expect(browserAsks()).toBe(true);
    await act(async () => answer.resolve(CREATED));
    expect(browserAsks()).toBe(false);
  });
});

describe('zwei Meldungen zum selben Ziel', () => {
  it('gelingt es im zweiten Anlauf, verschwindet „nicht angelegt“', async () => {
    const { server, answer } = await sendContract();
    press(screen.getByRole('link', { name: 'Zum Kunden' }));
    await act(async () => answer.resolve(refusal(400, 'bad_request')));
    const main = within(screen.getByRole('main'));
    await main.findByText('Vertrag: Fassung nicht angelegt.');

    press(main.getByRole('link', { name: 'Vertrag anlegen' }));
    await screen.findByLabelText(contract.field);
    type(contract, contract.typed);
    server.posts.set(contractPath(ALPHA), CREATED);
    server.gets.set(contractPath(ALPHA), contractReply(ALPHA, [version(1, 'current')]));
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    expect(await screen.findByRole('table', { name: 'Verlauf' })).toBeTruthy();
    expect(screen.queryByText('Vertrag: Fassung nicht angelegt.')).toBeNull();
  });

  it('gelingt eine andere Fassung, bleibt eine Ablehnung stehen, die niemand gesehen haben kann', async () => {
    const { server, answer: first } = await send(priceList, LIST_PATH);
    press(screen.getByRole('link', { name: 'Zur Preisliste' }));
    const main = within(screen.getByRole('main'));
    press(await main.findByRole('link', { name: 'Neue Fassung' }));
    await screen.findByRole('form', { name: 'Neue Fassung' });
    const second = deferred();
    server.posts.set(LIST_PATH, second);
    type(priceList, priceList.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));

    await act(async () => first.resolve(refusal(400, 'bad_request')));
    await main.findByText('Preisliste: Fassung nicht angelegt.');
    await act(async () => second.resolve(NEW_LIST));
    await waitFor(() => expect(shownPath()).not.toContain('/neu'));
    expect(main.getByText('Preisliste: Fassung nicht angelegt.')).toBeTruthy();
  });

  it.each([
    ['Vertrag', contract, contractPath(ALPHA)],
    ['Preisliste', priceList, LIST_PATH],
  ] as const)(
    '%s: War der erste Versuch unklar, behauptet die Ablehnung des zweiten nicht, es sei nichts angelegt',
    async (area, form, path) => {
      const { server, answer: first } = await send(form, path);
      await act(async () => first.resolve(500));
      await screen.findByText('Unklar, ob die Fassung angelegt wurde.');
      const second = deferred();
      server.posts.set(path, second);
      fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
      press(menu('Kunden'));
      await act(async () => second.resolve(refusal(400, 'bad_request')));

      const main = within(screen.getByRole('main'));
      expect(await main.findByText(`${area}: Unklar, ob die Fassung angelegt wurde.`)).toBeTruthy();
      expect(main.queryByText(/Es wurde nichts angelegt/)).toBeNull();
    },
  );

  it('eine Ablehnung verdrängt nicht, dass der Ausgang davor offen ist', async () => {
    const { server, answer } = await send(priceList, LIST_PATH);
    press(screen.getByRole('link', { name: 'Zur Preisliste' }));
    await act(async () => answer.resolve(500));
    const main = within(screen.getByRole('main'));
    await main.findByText('Preisliste: Unklar, ob die Fassung angelegt wurde.');

    press(await main.findByRole('link', { name: 'Neue Fassung' }));
    await screen.findByRole('form', { name: 'Neue Fassung' });
    const second = deferred();
    server.posts.set(LIST_PATH, second);
    type(priceList, priceList.typed);
    fireEvent.click(screen.getByRole('button', { name: 'Fassung anlegen' }));
    press(screen.getByRole('link', { name: 'Zur Preisliste' }));
    await act(async () => second.resolve(refusal(400, 'bad_request')));

    expect(await main.findByText('Preisliste: Fassung nicht angelegt.')).toBeTruthy();
    expect(main.getByText('Preisliste: Unklar, ob die Fassung angelegt wurde.')).toBeTruthy();
  });
});

// Was außerhalb eines modalen Dialogs angesagt wird, hört ein Vorleser womöglich nicht.
describe('während die Rückfrage offen ist', () => {
  const day = FORMS[2] as FormCase; // Der Stichtag steht an dritter Stelle.
  const FAILED = 'Preisliste: Fassung nicht angelegt.';

  it.each(['Weiter bearbeiten', 'Verwerfen'] as const)(
    'kommt die Ansage nach „%s“, nicht davor',
    async (label) => {
      const { answer } = await send(priceList, LIST_PATH);
      press(screen.getByRole('link', { name: 'Zur Preisliste' }));
      await screen.findByLabelText(day.field);
      type(day, day.typed);
      press(menu('Kunden'));
      const entries = recordLiveEntries();
      const shouted = () => entries().filter(({ alert }) => alert);
      await act(async () => answer.resolve(refusal(400, 'bad_request')));
      expect(await screen.findByText(FAILED)).toBeTruthy();
      expect(shouted()).toEqual([]);

      answerQuestion(label);
      await waitFor(() => expect(shouted()).toHaveLength(1));
      expect(shouted()[0]?.text).toContain(FAILED);
    },
  );
});
