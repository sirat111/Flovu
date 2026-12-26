import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALPHA,
  BETA,
  contractPath,
  contractReply,
  customerPath,
  customerReply,
  effectivePath,
  LIST,
  listOn,
  NAME_ALPHA,
  NAME_BETA,
  serverWith,
  showCustomers,
  TERMS,
  TODAY,
  version,
} from '../../../../test/contract-app';
import { alertText, describedText, recordLiveEntries } from '../../../../test/operator-screens';
import {
  deferred,
  rawReply,
  type Deferred,
  type OperatorServerDouble,
  type RawReply,
  type Reply,
} from '../../../../test/operator-server-double';
import { navigate } from '../../../router';

// Formular für eine Fassung des Vertrags unter `/kunden/<Kennung>/vertrag/neu`: vorbelegt aus der Preisliste oder der
// am gewählten Tag geltenden Fassung, Module zum Anhaken, Geld als ganze Cent, gesendet wird einmal und mit dem beim Laden
// gesehenen Stand. Beträge, Namen und Status sind erfunden und stehen nie in Adresse, Titel, Ansage oder Speicher.

const NEW_PATH = `/kunden/${ALPHA}/vertrag/neu`;
const NET = 'Alle Beträge netto, ohne Umsatzsteuer.';
const FROM_LIST = `Vorausgefüllt mit der Preisliste, gültig ab 01.12.2026. ${NET}`;
const FROM_LATEST = `Vorausgefüllt mit der am 16.12.2026 geltenden Fassung, gültig ab 16.12.2026. ${NET}`;
const NO_MINIMUM = 'Einen Mindestbetrag gibt es nur mit KI-Telefon oder WhatsApp.';
const CONFLICT = 'Inzwischen gibt es eine neuere Fassung.';
const CONFLICT_TEXT =
  'Diese hier wurde nicht angelegt. Erst den Verlauf ansehen, dann neu ausfüllen.';
const REJECTED = 'Fassung nicht angelegt.';
const UNCLEAR = 'Unklar, ob die Fassung angelegt wurde.';
// Symbole der Hinweise aus dem Entwurf: Ausrufezeichen für Warnungen, Kreuz für Fehler.
const EXCLAMATION = 'M12 7v6M12 16.5v.01';
const CROSS = 'M15 9l-6 6M9 9l6 6';

const OTHER_LIST = {
  ...LIST,
  valid_from: '2027-01-01',
  commission_rate_bp: 200,
  setup_fee_cents: 7777,
  module_prices_cents: { ...LIST.module_prices_cents, base: 1212, kitchen: 2323, driver: 4545 },
};

const price = (name: string): string => `${name}, Preis im Monat, in Euro`;
const STATION_PRICE = 'Weitere Küchenstation, Preis je Station, in Euro';
const STATION_COUNT = 'Weitere Küchenstation, Anzahl';
const RATE = 'Provision KI-Bestellungen, in Prozent';
const SETUP = 'Einrichtung einmalig, in Euro';
const MINIMUM = /^Mindestbetrag im Monat, in Euro/;

function field(label: string | RegExp): HTMLInputElement {
  const element = screen.getByLabelText(label);
  if (!(element instanceof HTMLInputElement)) throw new Error('kein Eingabefeld');
  return element;
}
const statusSelect = (): HTMLSelectElement => {
  const element = screen.getByLabelText('Status');
  if (!(element instanceof HTMLSelectElement)) throw new Error('keine Auswahl');
  return element;
};
const box = (name: string): HTMLElement =>
  screen.getByRole('checkbox', { name: new RegExp(`^${name}`) });
const type = (label: string | RegExp, value: string): void => {
  fireEvent.change(field(label), { target: { value } });
};
const submitButton = (): HTMLElement =>
  screen.getByRole('button', { name: /^(?:Fassung anlegen|Wird angelegt …)$/ });
const submit = (): void => {
  fireEvent.click(submitButton());
};

interface Setup {
  readonly versions?: Parameters<typeof contractReply>[1];
  readonly today?: Reply;
  readonly post?: Reply;
  readonly gets?: Readonly<Record<string, Reply>>;
  readonly onSessionLost?: () => void;
}

async function openForm(setup: Setup = {}): Promise<OperatorServerDouble> {
  const versions = setup.versions ?? [];
  const server = serverWith(
    {
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: contractReply(ALPHA, versions),
      [effectivePath(TODAY)]: setup.today ?? listOn(TODAY, LIST),
      ...setup.gets,
    },
    { [contractPath(ALPHA)]: setup.post ?? created(ALPHA, 1) },
  );
  showCustomers(NEW_PATH, setup.onSessionLost);
  const title = versions.length === 0 ? 'Erste Fassung' : 'Neue Fassung';
  await screen.findByRole('form', { name: `${title} für ${NAME_ALPHA}` });
  return server;
}

function created(id: string, no: number): RawReply {
  return rawReply(201, JSON.stringify({ tenant_id: id, version_no: no }));
}
const refusal = (status: number, error: string): RawReply =>
  rawReply(status, JSON.stringify({ error }));

const sentBodies = (server: OperatorServerDouble): unknown[] =>
  server.to('POST', contractPath(ALPHA)).map((r): unknown => JSON.parse(r.body ?? 'null'));

// Heute gültig, gebucht wie in `TERMS`; dazu eine ältere.
const LATER = [
  version(2, 'current', { status: 'paused' }),
  version(1, 'past', { valid_from: '2026-11-03', status: 'setup' }),
];

beforeEach(() => {
  document.title = '';
});

describe('the first version', () => {
  it('is filled from the price list of today, with only the base booked', async () => {
    const server = await openForm();

    expect(screen.getByRole('heading', { level: 1, name: 'Vertrag' })).toBeTruthy();
    expect(screen.getByText(FROM_LIST)).toBeTruthy();
    expect(field('Gültig ab').value).toBe(TODAY);
    expect(statusSelect().value).toBe('active');
    expect(field(price('Basis')).value).toBe('11,11');
    expect(field(RATE).value).toBe('1,50');
    expect(field(SETUP).value).toBe('88,88');
    for (const name of ['Küchenmanager', 'Weitere Küchenstation', 'Fahrermanager', 'Website']) {
      expect(box(name).getAttribute('aria-checked')).toBe('false');
    }
    expect(screen.queryByLabelText(price('Küchenmanager'))).toBeNull();
    expect(screen.queryByLabelText(MINIMUM)).toBeNull();
    expect(screen.getByText(NO_MINIMUM)).toBeTruthy();
    expect(server.to('GET', '/api/operator/price-list/effective').map((r) => r.search)).toEqual([
      `?on=${TODAY}`,
    ]);
  });

  it('asks to fill in everything by hand when there is no price list', async () => {
    await openForm({ today: listOn(TODAY, null) });
    expect(
      screen.getByText(`Es gibt noch keine Preisliste. Alle Beträge von Hand eintragen. ${NET}`),
    ).toBeTruthy();
    expect(field(price('Basis')).value).toBe('');
    expect(field(RATE).value).toBe('');
  });

  it('stays usable when the price list cannot be loaded', async () => {
    await openForm({ today: 500 });
    expect(
      screen.getByText(`Die Preisliste für den 16.12.2026 ist gerade nicht verfügbar. ${NET}`),
    ).toBeTruthy();
    expect(field(price('Basis')).value).toBe('');
    expect(submitButton()).toBeTruthy();
  });

  it('shows a failure with a retry when customer or contract cannot be loaded', async () => {
    serverWith({
      [customerPath(ALPHA)]: customerReply(ALPHA, NAME_ALPHA),
      [contractPath(ALPHA)]: 500,
    });
    showCustomers(NEW_PATH);
    expect(await screen.findByText('Der Vertrag ist gerade nicht verfügbar.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
  });
});

describe('a later version', () => {
  it('is filled from the version that applies today, with its status, valid from today', async () => {
    await openForm({ versions: LATER });

    expect(screen.getByText(FROM_LATEST)).toBeTruthy();
    expect(statusSelect().value).toBe('paused');
    expect(field('Gültig ab').value).toBe(TODAY);
    expect(describedText(field('Gültig ab'))).toContain(
      'Ab 16.12.2026 gibt es schon eine Fassung. Die neue ersetzt sie.',
    );
    expect(box('Küchenmanager').getAttribute('aria-checked')).toBe('true');
    expect(field(price('Küchenmanager')).value).toBe('20,00');
    expect(field(STATION_PRICE).value).toBe('3,33');
    expect(field(STATION_COUNT).value).toBe('2');
    expect(field(MINIMUM).value).toBe('12,34');
    expect(screen.queryByLabelText(price('Fahrermanager'))).toBeNull();
  });

  it('gives a module booked anew the price of the price list', async () => {
    await openForm({ versions: LATER });
    fireEvent.click(box('Fahrermanager'));
    expect(field(price('Fahrermanager')).value).toBe('44,44');
  });

  it('leaves a module booked anew empty when the price list cannot be loaded', async () => {
    await openForm({ versions: LATER, today: 500 });
    fireEvent.click(box('Fahrermanager'));
    expect(field(price('Fahrermanager')).value).toBe('');
    expect(field(price('Küchenmanager')).value).toBe('20,00');
  });
});

// Heute aktiv wie TERMS; ab 01.02.2027 eine geplante Pause mit anderen Modulen, angelegt mit höherer Nummer.
const PIZZERIA = [
  version(2, 'upcoming', {
    valid_from: '2027-02-01',
    status: 'paused',
    commission_rate_bp: 250,
    setup_fee_cents: 5000,
    minimum_cents: null,
    modules: {
      base: { price_cents: 1010 },
      kitchen: null,
      kitchen_station: null,
      driver: { price_cents: 4000 },
      website: null,
      phone_ai: null,
      whatsapp: { price_cents: 0 },
    },
  }),
  version(1, 'current'),
];
const PAUSE_DAY = '2027-03-01';
const UNTIL_PAUSE = 'Gilt nur, bis die Fassung ab 01.02.2027 beginnt. Diese bleibt unverändert.';
const FROM_PAUSE = `Vorausgefüllt mit der am 01.03.2027 geltenden Fassung, gültig ab 01.02.2027. ${NET}`;

describe('a later version on the chosen day', () => {
  const gets = {
    [effectivePath(PAUSE_DAY)]: listOn(PAUSE_DAY, LIST),
    [effectivePath('2027-01-31')]: listOn('2027-01-31', LIST),
    [effectivePath('2027-02-01')]: listOn('2027-02-01', LIST),
  };

  it('sends the version of today with one changed price, against the newest number', async () => {
    const server = await openForm({ versions: PIZZERIA, post: created(ALPHA, 3) });
    expect(screen.getByText(FROM_LATEST)).toBeTruthy();
    type(price('Basis'), '12,00');
    submit();

    await waitFor(() => expect(sentBodies(server)).toHaveLength(1));
    expect(sentBodies(server)[0]).toEqual({
      tenant_id: ALPHA,
      expected_version_no: 2,
      terms: { ...TERMS, modules: { ...TERMS.modules, base: { price_cents: 1200 } } },
    });
  });

  it('takes the planned version for a day after it and today again for today', async () => {
    await openForm({ versions: PIZZERIA, gets });
    expect(statusSelect().value).toBe('active');
    expect(describedText(field('Gültig ab'))).toContain(UNTIL_PAUSE);

    type('Gültig ab', PAUSE_DAY);
    await waitFor(() => expect(statusSelect().value).toBe('paused'));
    expect(screen.getByText(FROM_PAUSE)).toBeTruthy();
    expect(box('Fahrermanager').getAttribute('aria-checked')).toBe('true');
    expect(field(price('Fahrermanager')).value).toBe('40,00');
    expect(box('Küchenmanager').getAttribute('aria-checked')).toBe('false');
    expect(describedText(field('Gültig ab'))).not.toContain(UNTIL_PAUSE);

    type('Gültig ab', TODAY);
    await waitFor(() => expect(statusSelect().value).toBe('active'));
    expect(screen.getByText(FROM_LATEST)).toBeTruthy();
    expect(field(MINIMUM).value).toBe('12,34');
  });

  it('counts the first day of the planned version, not the day before', async () => {
    await openForm({ versions: PIZZERIA, gets });
    type('Gültig ab', '2027-01-31');
    await screen.findByText(
      `Vorausgefüllt mit der am 31.01.2027 geltenden Fassung, gültig ab 16.12.2026. ${NET}`,
    );
    expect(statusSelect().value).toBe('active');
    expect(describedText(field('Gültig ab'))).toContain(UNTIL_PAUSE);
    type('Gültig ab', '2027-02-01');
    await waitFor(() => expect(statusSelect().value).toBe('paused'));
  });

  it('says once, politely, which version filled the form', async () => {
    await openForm({ versions: PIZZERIA, gets });
    const said = recordLiveEntries();
    type('Gültig ab', PAUSE_DAY);
    await waitFor(() => expect(statusSelect().value).toBe('paused'));
    expect(said()).toEqual([
      {
        text: 'Neu vorausgefüllt mit der am 01.03.2027 geltenden Fassung, gültig ab 01.02.2027. Status: pausiert.',
        alert: false,
      },
    ]);
  });

  it('keeps what was chosen or typed while the price list of the day was loading', async () => {
    const slow = deferred();
    await openForm({ versions: PIZZERIA, gets: { [effectivePath(PAUSE_DAY)]: slow } });
    type('Gültig ab', PAUSE_DAY);
    type(price('Basis'), '9,99');
    fireEvent.click(box('Website'));
    fireEvent.change(statusSelect(), { target: { value: 'setup' } });
    expect(box('Fahrermanager').getAttribute('aria-checked')).toBe('false');

    await act(async () => slow.resolve(listOn(PAUSE_DAY, LIST)));
    await waitFor(() => expect(box('Fahrermanager').getAttribute('aria-checked')).toBe('true'));
    expect(field(price('Basis')).value).toBe('9,99');
    expect(box('Website').getAttribute('aria-checked')).toBe('true');
    expect(statusSelect().value).toBe('setup');
  });

  it('takes the version of the day even when its price list cannot be loaded', async () => {
    await openForm({ versions: PIZZERIA, gets: { [effectivePath(PAUSE_DAY)]: 500 } });
    type('Gültig ab', PAUSE_DAY);
    await waitFor(() => expect(statusSelect().value).toBe('paused'));
    expect(
      screen.getByText(
        `Vorausgefüllt mit der am 01.03.2027 geltenden Fassung, gültig ab 01.02.2027. Die Preisliste für den 01.03.2027 ist gerade nicht verfügbar. ${NET}`,
      ),
    ).toBeTruthy();
  });

  it('takes the first version before any applies', async () => {
    await openForm({
      versions: PIZZERIA,
      gets: { [effectivePath('2026-11-01')]: listOn('2026-11-01', LIST) },
    });
    type('Gültig ab', '2026-11-01');
    await screen.findByText(
      `Am 01.11.2026 gilt noch keine Fassung. Vorausgefüllt mit der ersten, gültig ab 16.12.2026. ${NET}`,
    );
    expect(statusSelect().value).toBe('active');
  });
});

describe('another day', () => {
  it('fills again only untouched fields from the price list of that day', async () => {
    const server = await openForm({
      gets: { [effectivePath('2027-01-01')]: listOn('2027-01-01', OTHER_LIST) },
    });
    fireEvent.click(box('Küchenmanager'));
    type(price('Küchenmanager'), '30,00');
    type('Gültig ab', '2027-01-01');

    await waitFor(() => expect(field(price('Basis')).value).toBe('12,12'));
    expect(field(price('Küchenmanager')).value).toBe('30,00');
    expect(field(RATE).value).toBe('2,00');
    expect(
      screen.getByText(`Vorausgefüllt mit der Preisliste, gültig ab 01.01.2027. ${NET}`),
    ).toBeTruthy();
    expect(server.to('GET', '/api/operator/price-list/effective')).toHaveLength(2);
  });

  it('takes the price list of today for a day without one, and says so', async () => {
    await openForm({ gets: { [effectivePath('2026-10-01')]: listOn('2026-10-01', null) } });
    type(price('Basis'), '10,00');
    type('Gültig ab', '2026-10-01');

    expect(
      await screen.findByText(
        `Für den 01.10.2026 gibt es keine Preisliste. Vorausgefüllt ist die heutige, gültig ab 01.12.2026. ${NET}`,
      ),
    ).toBeTruthy();
    expect(field(price('Basis')).value).toBe('10,00');
    expect(field(RATE).value).toBe('1,50');
    expect(describedText(field('Gültig ab'))).toContain(
      'Liegt in der Vergangenheit: Die Fassung gilt rückwirkend.',
    );
  });

  it('asks nothing for a day that is none or out of range', async () => {
    const server = await openForm();
    for (const day of ['', '2019-12-31', '2100-01-01']) type('Gültig ab', day);
    expect(server.to('GET', '/api/operator/price-list/effective')).toHaveLength(1);
  });

  it('drops the error of a field that another day fills, and keeps the others', async () => {
    await openForm({
      today: listOn(TODAY, null),
      gets: { [effectivePath('2027-01-01')]: listOn('2027-01-01', OTHER_LIST) },
    });
    type(RATE, 'zwei');
    submit();
    expect(field(price('Basis')).getAttribute('aria-invalid')).toBe('true');
    expect(field(RATE).getAttribute('aria-invalid')).toBe('true');

    type('Gültig ab', '2027-01-01');
    await waitFor(() => expect(field(price('Basis')).value).toBe('12,12'));
    expect(field(price('Basis')).getAttribute('aria-invalid')).toBeNull();
    expect(describedText(field(price('Basis')))).not.toContain('Betrag wie');
    expect(field(RATE).value).toBe('zwei');
    expect(field(RATE).getAttribute('aria-invalid')).toBe('true');
  });

  it('lets a late answer overwrite nothing', async () => {
    const slow = deferred();
    const server = await openForm({
      gets: {
        [effectivePath('2027-01-01')]: slow,
        [effectivePath('2027-02-01')]: listOn('2027-02-01', OTHER_LIST),
      },
    });
    type('Gültig ab', '2027-01-01');
    type('Gültig ab', '2027-02-01');
    await waitFor(() => expect(field(price('Basis')).value).toBe('12,12'));
    const first = server.to('GET', '/api/operator/price-list/effective')[1];
    expect(first?.search).toBe('?on=2027-01-01');
    expect(first?.signal?.aborted).toBe(true);

    await act(async () =>
      slow.resolve(listOn('2027-01-01', { ...LIST, valid_from: '2027-01-01' })),
    );
    expect(field(price('Basis')).value).toBe('12,12');
  });

  it('keeps a price typed while the price list of the day is still loading', async () => {
    const slow = deferred();
    await openForm({ gets: { [effectivePath('2027-01-01')]: slow } });
    type('Gültig ab', '2027-01-01');
    type(price('Basis'), '10,00');
    fireEvent.click(box('Fahrermanager'));

    await act(async () => slow.resolve(listOn('2027-01-01', OTHER_LIST)));
    await waitFor(() => expect(field(RATE).value).toBe('2,00'));
    expect(field(price('Basis')).value).toBe('10,00');
    expect(field(price('Fahrermanager')).value).toBe('45,45');
  });

  it('keeps the values and names their source when the price list of the day cannot be loaded', async () => {
    await openForm({ gets: { [effectivePath('2027-01-01')]: 500 } });
    type('Gültig ab', '2027-01-01');

    expect(
      await screen.findByText(
        `Vorausgefüllt mit der Preisliste, gültig ab 01.12.2026. Die Preisliste für den 01.01.2027 ist gerade nicht verfügbar. ${NET}`,
      ),
    ).toBeTruthy();
    expect(field(price('Basis')).value).toBe('11,11');
  });

  it('sends nothing while the price list of the day is still loading, and says so', async () => {
    const slow = deferred();
    const server = await openForm({ gets: { [effectivePath('2027-01-01')]: slow } });
    const said = recordLiveEntries();
    type('Gültig ab', '2027-01-01');
    submit();

    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(0);
    await waitFor(() =>
      expect(said().map((e) => e.text)).toContain(
        'Die Preisliste wird noch geladen. Danach erneut anlegen.',
      ),
    );
    await act(async () => slow.resolve(listOn('2027-01-01', OTHER_LIST)));
    await waitFor(() => expect(field(price('Basis')).value).toBe('12,12'));
    submit();
    await waitFor(() => expect(server.to('POST', contractPath(ALPHA))).toHaveLength(1));
  });
});

// Die Antwort ist verarbeitet, sobald ihre Versprechen gelaufen sind; React zeichnet von sich aus erst eine Aufgabe
// später. Wer genau dazwischen klickt, darf keinen alten Stand treffen.
async function arrive(answer: Deferred, reply: RawReply): Promise<void> {
  answer.resolve(reply);
  for (let step = 0; step < 200; step += 1) await Promise.resolve();
}

describe('a click in the moment the price list arrives', () => {
  async function openWithAnswerOnItsWay() {
    const answer = deferred();
    const server = await openForm({ gets: { [effectivePath('2027-01-01')]: answer } });
    type('Gültig ab', '2027-01-01');
    expect(field(price('Basis')).value).toBe('11,11');
    return { answer, server };
  }

  it('books the module at the prices of the new list', async () => {
    const { answer } = await openWithAnswerOnItsWay();
    await arrive(answer, listOn('2027-01-01', OTHER_LIST));

    fireEvent.click(box('Fahrermanager'));

    await screen.findByText(/^Vorausgefüllt mit der Preisliste, gültig ab 01.01.2027/);
    expect(field(price('Basis')).value).toBe('12,12');
    expect(field(price('Fahrermanager')).value).toBe('45,45');
  });

  it('never sends the prices of the old list for the new day', async () => {
    const { answer, server } = await openWithAnswerOnItsWay();
    await arrive(answer, listOn('2027-01-01', OTHER_LIST));

    submit();

    await waitFor(() => expect(sentBodies(server)).toHaveLength(1));
    expect(sentBodies(server)[0]).toMatchObject({
      terms: { valid_from: '2027-01-01', modules: { base: { price_cents: 1212 } } },
    });
  });
});

describe('prices taken anew for another day', () => {
  const said = (entries: () => { text: string; alert: boolean }[]) =>
    entries().filter(
      (entry) => entry.text.startsWith('Preise') || entry.text.includes('Preisliste'),
    );

  it('says politely where the shown prices now come from, without amounts', async () => {
    await openForm({ gets: { [effectivePath('2027-01-01')]: listOn('2027-01-01', OTHER_LIST) } });
    const entries = recordLiveEntries();
    type('Gültig ab', '2027-01-01');
    await waitFor(() => expect(field(price('Basis')).value).toBe('12,12'));
    expect(said(entries)).toEqual([
      { text: 'Preise neu aus der Preisliste, gültig ab 01.01.2027.', alert: false },
    ]);
  });

  it('says nothing when the shown fields stay as they are', async () => {
    await openForm({ gets: { [effectivePath('2026-10-01')]: listOn('2026-10-01', null) } });
    const entries = recordLiveEntries();
    type('Gültig ab', '2026-10-01');
    await screen.findByText(/^Für den 01.10.2026 gibt es keine Preisliste/);
    expect(said(entries)).toEqual([]);
  });

  it('says it for a later version only when a module booked anew changes', async () => {
    const gets = { [effectivePath('2027-01-01')]: listOn('2027-01-01', OTHER_LIST) };
    await openForm({ versions: LATER, gets });
    const quiet = recordLiveEntries();
    type('Gültig ab', '2027-01-01');
    // Der Hinweis nennt den neuen Tag erst mit der Antwort; der nächste Tag bräche eine offene Frage ab.
    await screen.findByText(/^Vorausgefüllt mit der am 01.01.2027 geltenden Fassung/);
    expect(describedText(field('Gültig ab'))).not.toContain('schon');
    expect(said(quiet)).toEqual([]);

    fireEvent.click(box('Fahrermanager'));
    const loud = recordLiveEntries();
    type('Gültig ab', TODAY);
    await waitFor(() => expect(field(price('Fahrermanager')).value).toBe('44,44'));
    expect(said(loud)).toEqual([
      { text: 'Preise neu aus der Preisliste, gültig ab 01.12.2026.', alert: false },
    ]);
  });

  it('drops the failed day from the hint when the day becomes empty', async () => {
    await openForm({ gets: { [effectivePath('2027-01-01')]: 500 } });
    type('Gültig ab', '2027-01-01');
    await screen.findByText(/Die Preisliste für den 01.01.2027 ist gerade nicht verfügbar/, {
      selector: '.form__hint',
    });
    type('Gültig ab', '');
    expect(
      screen.queryByText(/ist gerade nicht verfügbar/, { selector: '.form__hint' }),
    ).toBeNull();
    expect(screen.getByText(FROM_LIST)).toBeTruthy();
  });
});

describe('booking modules', () => {
  it('offers the station only with the kitchen manager and says why', async () => {
    await openForm();
    const station = box('Weitere Küchenstation');
    expect(station.getAttribute('aria-disabled')).toBe('true');
    expect(station.textContent).toContain('Nur mit Küchenmanager');
    expect(screen.getByRole('checkbox', { name: 'Weitere Küchenstation' })).toBe(station);
    expect(describedText(station)).toBe('Nur mit Küchenmanager');
    expect(station.tagName).toBe('BUTTON');
    fireEvent.click(station);
    expect(station.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByLabelText(STATION_PRICE)).toBeNull();

    fireEvent.click(box('Küchenmanager'));
    expect(box('Weitere Küchenstation').getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(box('Weitere Küchenstation'));
    expect(field(STATION_PRICE).value).toBe('3,33');
    expect(field(STATION_COUNT).value).toBe('1');
  });

  it('announces fields that come and go, politely and without the state of the box', async () => {
    await openForm();
    const said = recordLiveEntries();
    fireEvent.click(box('Küchenmanager'));
    fireEvent.click(box('Weitere Küchenstation'));
    fireEvent.click(box('KI-Telefon'));
    fireEvent.click(box('Küchenmanager'));
    fireEvent.click(box('KI-Telefon'));

    await waitFor(() =>
      expect(said()).toEqual([
        { text: 'Preis für Küchenmanager eingeben.', alert: false },
        { text: 'Preis und Anzahl für Weitere Küchenstation eingeben.', alert: false },
        {
          text: 'Preis für KI-Telefon eingeben. Mindestbetrag eintragen, falls es einen gibt.',
          alert: false,
        },
        {
          text: 'Preis für Küchenmanager entfällt. Weitere Küchenstation entfernt, weil Küchenmanager nicht gebucht ist.',
          alert: false,
        },
        { text: 'Preis für KI-Telefon entfällt. Mindestbetrag entfällt.', alert: false },
      ]),
    );
    expect(box('Weitere Küchenstation').getAttribute('aria-checked')).toBe('false');
  });

  it('keeps the base fixed and names the module of every price field', async () => {
    await openForm();
    expect(screen.queryByRole('checkbox', { name: /^Basis/ })).toBeNull();
    expect(screen.getByText('· immer dabei')).toBeTruthy();
    fireEvent.click(box('Website'));
    expect(field(price('Website')).value).toBe('55,55');
  });

  it('remembers the text of a field that went away', async () => {
    await openForm();
    fireEvent.click(box('Fahrermanager'));
    type(price('Fahrermanager'), '40,00');
    fireEvent.click(box('Fahrermanager'));
    expect(screen.queryByLabelText(price('Fahrermanager'))).toBeNull();
    fireEvent.click(box('Fahrermanager'));
    expect(field(price('Fahrermanager')).value).toBe('40,00');
  });

  it('offers the minimum only with the phone AI or WhatsApp', async () => {
    await openForm();
    fireEvent.click(box('WhatsApp'));
    expect(screen.queryByText(NO_MINIMUM)).toBeNull();
    expect(field(MINIMUM).value).toBe('');
    expect(describedText(field(MINIMUM))).toContain(
      'Liegt die Provision darunter, kommt die Differenz dazu.',
    );
  });

  it('chooses the status in a real list with a hint', async () => {
    await openForm();
    expect([...statusSelect().options].map((o) => o.textContent)).toEqual([
      'in Einrichtung',
      'aktiv',
      'pausiert',
      'gekündigt',
    ]);
    expect(describedText(statusSelect())).toBe(
      'Der erste Tag mit „aktiv“ ist der Vertragsbeginn. Nach einer Kündigung zählt der neue.',
    );
    fireEvent.change(statusSelect(), { target: { value: 'cancelled' } });
    expect(describedText(statusSelect())).toBe('Ab diesem Tag besteht kein Vertrag mehr.');
  });
});

describe('wrong input', () => {
  it('marks the field, moves the focus there and says how many fields to check', async () => {
    const server = await openForm();
    const said = recordLiveEntries();
    fireEvent.click(box('Küchenmanager'));
    type(price('Küchenmanager'), '22.22');
    submit();

    const kitchen = field(price('Küchenmanager'));
    expect(document.activeElement).toBe(kitchen);
    expect(kitchen.getAttribute('aria-invalid')).toBe('true');
    expect(describedText(kitchen)).toContain('Betrag wie 12,50 eingeben, höchstens 100.000,00 €.');
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(0);
    await waitFor(() =>
      expect(said()).toContainEqual({
        text: 'Ein Feld prüfen. Preis für Küchenmanager.',
        alert: true,
      }),
    );
  });

  it('starts with the first wrong field on the page', async () => {
    await openForm();
    const said = recordLiveEntries();
    fireEvent.click(box('WhatsApp'));
    type(MINIMUM, '0');
    type('Gültig ab', '');
    submit();

    expect(document.activeElement).toBe(field('Gültig ab'));
    expect(describedText(field(MINIMUM))).toContain('Leer lassen, wenn es keinen gibt.');
    await waitFor(() =>
      expect(said()).toContainEqual({ text: '2 Felder prüfen. Gültig ab.', alert: true }),
    );
  });
});

describe('sending', () => {
  it('sends the shown fields as whole cents with the state seen when loading', async () => {
    const server = await openForm({ versions: LATER, post: created(ALPHA, 3) });
    fireEvent.click(box('Fahrermanager'));
    type(STATION_COUNT, '3');
    submit();

    await waitFor(() => expect(sentBodies(server)).toHaveLength(1));
    expect(sentBodies(server)[0]).toEqual({
      tenant_id: ALPHA,
      expected_version_no: 2,
      terms: {
        valid_from: TODAY,
        status: 'paused',
        commission_rate_bp: 123,
        setup_fee_cents: 9999,
        minimum_cents: 1234,
        modules: {
          base: { price_cents: 1111 },
          kitchen: { price_cents: 2000 },
          kitchen_station: { price_cents: 333, count: 3 },
          driver: { price_cents: 4444 },
          website: null,
          phone_ai: { price_cents: 0 },
          whatsapp: null,
        },
      },
    });
  });

  it('replaces the address of the form by the customer page and says so', async () => {
    await openForm();
    const said = recordLiveEntries();
    const entries = window.history.length;
    submit();

    expect(await screen.findByRole('heading', { level: 1, name: 'Kunde' })).toBeTruthy();
    expect(window.location.pathname).toBe(`/kunden/${ALPHA}`);
    expect(window.history.length).toBe(entries);
    expect(said()).toContainEqual({ text: 'Fassung angelegt.', alert: false });
  });

  it('keeps the polite announcement across the change of page and puts the focus on the heading', async () => {
    await openForm();
    submit();

    const heading = await screen.findByRole('heading', { level: 1, name: 'Kunde' });
    await screen.findByRole('region', { name: 'Vertrag' });
    expect(document.activeElement).toBe(heading);
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('Fassung angelegt.');
    expect(alertText()).not.toContain('Fassung angelegt.');
  });

  it('locks boxes and status while sending, keeping the focus', async () => {
    const open = deferred();
    await openForm({ post: open });
    submit();
    await waitFor(() => expect(submitButton().getAttribute('aria-busy')).toBe('true'));

    const driver = box('Fahrermanager');
    driver.focus();
    fireEvent.click(driver);
    expect(driver.getAttribute('aria-checked')).toBe('false');
    expect(driver.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(driver);
    expect(screen.queryByLabelText(price('Fahrermanager'))).toBeNull();
    fireEvent.change(statusSelect(), { target: { value: 'paused' } });
    expect(statusSelect().value).toBe('active');
    expect(statusSelect().getAttribute('aria-disabled')).toBe('true');

    await act(async () => open.resolve(refusal(400, 'bad_request')));
    await screen.findByText(REJECTED);
    expect(box('Fahrermanager').getAttribute('aria-disabled')).toBeNull();
    expect(statusSelect().getAttribute('aria-disabled')).toBeNull();
  });

  it.each([
    ['version_conflict', 409, true],
    ['internal_error', 500, true],
    ['bad_request', 400, false],
  ] as const)('marks the answer %s with the matching symbol', async (error, status, warning) => {
    await openForm({ post: refusal(status, error) });
    submit();
    await screen.findByText(/^(Inzwischen|Unklar|Fassung nicht angelegt)/, { selector: 'b' });
    const paths = [...document.querySelectorAll('.note path')].map((path) =>
      path.getAttribute('d'),
    );
    expect(paths.includes(EXCLAMATION)).toBe(warning);
    expect(paths.includes(CROSS)).toBe(!warning);
  });

  it('sends once, however often the button is pressed', async () => {
    const open = deferred();
    const server = await openForm({ post: open });
    submit();
    submit();
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() => expect(submitButton().getAttribute('aria-busy')).toBe('true'));
    expect(submitButton().getAttribute('aria-disabled')).toBe('true');
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(1);
    await act(async () => open.resolve(created(ALPHA, 1)));
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(1);
  });

  it('does not pull the person back when the answer comes after leaving the form', async () => {
    const open = deferred();
    await openForm({ post: open });
    submit();
    act(() => navigate('/kunden'));
    await act(async () => open.resolve(created(ALPHA, 1)));
    expect(window.location.pathname).toBe('/kunden');
  });

  it('keeps the input after a newer version came in between, and offers the way back', async () => {
    const server = await openForm({ post: refusal(409, 'version_conflict') });
    const said = recordLiveEntries();
    type(price('Basis'), '15,00');
    submitButton().focus();
    submit();

    expect(await screen.findByText(CONFLICT)).toBeTruthy();
    expect(screen.getByText(CONFLICT_TEXT)).toBeTruthy();
    expect(field(price('Basis')).value).toBe('15,00');
    expect(document.activeElement).toBe(submitButton());
    const back = screen.getAllByRole('link', { name: 'Zum Kunden' });
    expect(back.length).toBe(2);
    expect(said()).toContainEqual({ text: `${CONFLICT} ${CONFLICT_TEXT}`, alert: true });
    // Kein stilles Neuladen, kein zweiter Versuch.
    expect(server.to('GET', contractPath(ALPHA))).toHaveLength(1);
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(1);
  });

  it.each([
    ['400', refusal(400, 'bad_request')],
    ['403', 403],
    ['404', 404],
    ['409 customer_mismatch', refusal(409, 'customer_mismatch')],
    ['413', 413],
    ['415', 415],
  ])('says that the server refused after %s', async (_label, reply) => {
    await openForm({ post: reply });
    submit();
    expect(await screen.findByText(REJECTED)).toBeTruthy();
    expect(
      screen.getByText('Der Server hat die Eingabe abgelehnt. Es wurde nichts angelegt.'),
    ).toBeTruthy();
    expect(field(price('Basis')).value).toBe('11,11');
  });

  it.each([
    ['no answer', 'network-error' as const],
    ['500', 500],
    ['a 409 without a known reason', refusal(409, 'internal_error')],
    ['201 about another customer', created(BETA, 1)],
    ['201 that cannot be read', rawReply(201, '{"version_no":"eins"}')],
  ])('says that the outcome is unclear after %s', async (_label, reply) => {
    await openForm({ post: reply });
    submit();
    expect(await screen.findByText(UNCLEAR)).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Zum Kunden' }).length).toBe(2);
    expect(window.location.pathname).toBe(NEW_PATH);
  });

  it('hands an expired session to the app', async () => {
    const lost = vi.fn();
    await openForm({ post: 401, onSessionLost: lost });
    submit();
    await waitFor(() => expect(lost).toHaveBeenCalledTimes(1));
  });
});

// Preisänderung ab März geplant, Kündigung zum Januar: Ohne Rückfrage wäre der Kunde im März wieder aktiv.
describe('a cancellation before a planned version', () => {
  const PLANNED = [version(3, 'upcoming', { valid_from: '2027-03-01' }), ...LATER];
  const QUESTION = 'Auch die spätere Fassung kündigen?';
  const WHY =
    'Nach der Kündigung gilt noch die Fassung ab 01.03.2027 (aktiv). Bliebe sie, gälte der Vertrag ab dann wieder.';
  const NEW_DAY = '2027-01-01';

  async function cancelForm(setup: Setup = {}): Promise<OperatorServerDouble> {
    const server = await openForm({
      versions: PLANNED,
      gets: { [effectivePath(NEW_DAY)]: listOn(NEW_DAY, LIST) },
      ...setup,
    });
    type('Gültig ab', NEW_DAY);
    fireEvent.change(statusSelect(), { target: { value: 'cancelled' } });
    return server;
  }

  it('asks before sending, names the version and sends the consent', async () => {
    const server = await cancelForm({ post: created(ALPHA, 5) });
    await screen.findByText(/^Vorausgefüllt mit der am 01.01.2027 geltenden Fassung/);
    submit();

    const dialog = await screen.findByRole('dialog', { name: QUESTION });
    expect(within(dialog).getByText(WHY)).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog).getByRole('heading', { name: QUESTION }));
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Mit kündigen' }));
    await waitFor(() => expect(window.location.pathname).toBe(`/kunden/${ALPHA}`));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sentBodies(server)).toEqual([
      expect.objectContaining({
        expected_version_no: 3,
        cancel_later: true,
        terms: expect.objectContaining({ valid_from: NEW_DAY, status: 'cancelled' }),
      }),
    ]);
  });

  it.each<[string, () => void]>([
    [
      'the button',
      () => fireEvent.click(screen.getByRole('button', { name: 'Zurück zum Formular' })),
    ],
    ['escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('sends nothing and keeps the input when leaving the question by %s', async (_way, back) => {
    const server = await cancelForm();
    await screen.findByText(/^Vorausgefüllt mit der am 01.01.2027 geltenden Fassung/);
    submitButton().focus();
    submit();
    await screen.findByRole('dialog', { name: QUESTION });
    act(back);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(statusSelect().value).toBe('cancelled');
    expect(document.activeElement).toBe(submitButton());
    expect(server.to('POST', contractPath(ALPHA))).toHaveLength(0);
  });

  it('does not ask when nothing living begins later', async () => {
    const server = await cancelForm({
      versions: [
        version(4, 'upcoming', { valid_from: '2027-03-01', status: 'cancelled' }),
        version(3, 'superseded', { valid_from: '2027-03-01' }),
        ...LATER,
      ],
      post: created(ALPHA, 5),
    });
    await screen.findByText(/^Vorausgefüllt mit der am 01.01.2027 geltenden Fassung/);
    submit();
    await waitFor(() => expect(server.to('POST', contractPath(ALPHA))).toHaveLength(1));
    expect(sentBodies(server)[0]).not.toHaveProperty('cancel_later');
  });

  it('does not ask for any other status', async () => {
    const server = await cancelForm({ post: created(ALPHA, 4) });
    await screen.findByText(/^Vorausgefüllt mit der am 01.01.2027 geltenden Fassung/);
    fireEvent.change(statusSelect(), { target: { value: 'paused' } });
    submit();
    await waitFor(() => expect(server.to('POST', contractPath(ALPHA))).toHaveLength(1));
  });

  it('says that nothing was created when the server still refuses', async () => {
    await cancelForm({ post: refusal(409, 'later_versions') });
    await screen.findByText(/^Vorausgefüllt mit der am 01.01.2027 geltenden Fassung/);
    submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Mit kündigen' }));
    expect(await screen.findByText(REJECTED)).toBeTruthy();
  });
});

// Nach einem unklaren Ausgang ist die Ablehnung meist die Folge der eigenen, schon angelegten Fassung.
describe('a refusal after an unclear outcome', () => {
  const PROBABLY = 'Vermutlich schon angelegt.';
  const PROBABLY_TEXT =
    'Beim vorigen Versuch blieb offen, ob es geklappt hat. Inzwischen gibt es eine neuere Fassung. Bitte im Verlauf nachsehen, bevor du sie noch einmal anlegst.';

  it('says that the version was probably created, not that it was not', async () => {
    const server = await openForm({ post: 'network-error' });
    const said = recordLiveEntries();
    submit();
    await screen.findByText(UNCLEAR);
    server.posts.set(contractPath(ALPHA), refusal(409, 'version_conflict'));
    submit();
    expect(await screen.findByText(PROBABLY)).toBeTruthy();
    expect(screen.getByText(PROBABLY_TEXT)).toBeTruthy();
    expect(screen.queryByText(CONFLICT)).toBeNull();
    expect(screen.queryByText(CONFLICT_TEXT)).toBeNull();
    expect(said()).toContainEqual({ text: `${PROBABLY} ${PROBABLY_TEXT}`, alert: true });
  });

  it('stays unclear when the server refuses the input itself', async () => {
    const server = await openForm({ post: 'network-error' });
    submit();
    await screen.findByText(UNCLEAR);
    server.posts.set(contractPath(ALPHA), refusal(400, 'bad_request'));
    submit();
    await waitFor(() => expect(server.to('POST', contractPath(ALPHA))).toHaveLength(2));
    await waitFor(() => expect(submitButton().getAttribute('aria-disabled')).toBeNull());
    expect(screen.getByText(UNCLEAR)).toBeTruthy();
    expect(screen.queryByText(REJECTED)).toBeNull();
  });

  it('says the same when the answer comes after leaving the form', async () => {
    const open = deferred();
    const server = await openForm({ post: 'network-error' });
    submit();
    await screen.findByText(UNCLEAR);
    server.posts.set(contractPath(ALPHA), open);
    submit();
    act(() => navigate('/kunden'));
    await act(async () => open.resolve(refusal(409, 'version_conflict')));
    expect(await screen.findByText(`Vertrag: ${PROBABLY}`)).toBeTruthy();
  });
});

describe('two customers', () => {
  it('never fills the form with the values of the customer before', async () => {
    const later = deferred();
    await openForm({
      versions: LATER,
      gets: {
        [customerPath(BETA)]: customerReply(BETA, NAME_BETA),
        [contractPath(BETA)]: later,
      },
    });
    type(price('Küchenmanager'), '30,00');

    act(() => navigate(`/kunden/${BETA}/vertrag/neu`));
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(await screen.findByText('Formular wird geladen …')).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
    await act(async () => later.resolve(contractReply(BETA, [])));
    const form = await screen.findByRole('form', { name: `Erste Fassung für ${NAME_BETA}` });
    expect(within(form).queryByDisplayValue('30,00')).toBeNull();
    expect(within(form).queryByDisplayValue('20,00')).toBeNull();
    expect(box('Küchenmanager').getAttribute('aria-checked')).toBe('false');
  });
});

describe('privacy', () => {
  it('leaves no amount, name or status in address, title, announcement, console or storage', async () => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const warn = vi.spyOn(console, 'warn');
    await openForm({ versions: LATER, post: refusal(409, 'version_conflict') });
    const said = recordLiveEntries();
    fireEvent.click(box('Fahrermanager'));
    type(price('Fahrermanager'), '22.22');
    submit();
    type(price('Fahrermanager'), '22,22');
    submit();
    await screen.findByText(CONFLICT);

    expect(document.title).toBe('flovu · Betreiber · Vertrag');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(NEW_PATH);
    const texts = said()
      .map((e) => e.text)
      .join(' ');
    expect(texts).not.toMatch(/\d+,\d\d|pausiert|aktiv|Testrestaurant/);
    for (const spy of [log, error, warn]) expect(spy).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});
