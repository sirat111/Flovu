import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  asInput,
  deferred,
  fakeApi,
  NEW_HOLIDAY,
  READ,
  readOf,
  renderOffers,
  said,
  text,
} from './owner-offers.test-support';

// Feiertage auf der Seite „Angebote“ (ADR 0065, Variante B): die kommenden Einträge, wie der Server sie liefert,
// eintragen mit Datum und freiwilliger Bezeichnung, entfernen mit kurzer Rückfrage. Pflege nur online. Ein Erfolg gilt
// erst, wenn die neu geladene Liste den Tag zeigt; ob ein Datum vergangen oder zu fern ist, sagt der Server. Ein
// Idempotenz-Schlüssel je Absicht. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);
const XMAS = {
  id: '55555555-5555-4555-8555-000000000001',
  holiday_date: '2026-12-25',
  label: '1. Weihnachtstag',
};
const NEW_YEAR = {
  id: '55555555-5555-4555-8555-000000000002',
  holiday_date: '2027-01-01',
  label: null,
};
const WITH_HOLIDAYS = readOf(READ.offers, [], [XMAS, NEW_YEAR]);
const ADDED =
  'Feiertag Samstag, 26.12.2026 eingetragen. Angebote mit „Feiertag“ gelten an diesem Tag zusätzlich.';

async function section(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /^Feiertage/ });
}

function fill(scope: HTMLElement, date: string, label = ''): void {
  fireEvent.change(within(scope).getByLabelText('Datum'), { target: { value: date } });
  fireEvent.change(within(scope).getByLabelText('Bezeichnung · freiwillig'), {
    target: { value: label },
  });
}

function add(scope: HTMLElement): void {
  fireEvent.click(within(scope).getByRole('button', { name: /^Feiertag eintragen/ }));
}

function dateErrorOf(scope: HTMLElement): string {
  const field = within(scope).getByLabelText('Datum');
  return (field.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => text(document.getElementById(id)))
    .filter((t) => t !== '')
    .join(' ');
}

describe('OwnerOffers: Feiertage anzeigen', () => {
  it('sagt, wenn noch keiner eingetragen ist, und verweist für Schließtage auf die Öffnungszeiten', async () => {
    renderOffers(fakeApi());
    const scope = await section();
    expect(within(scope).getByRole('heading', { level: 2 }).textContent).toBe('Feiertage');
    expect(within(scope).getByText('Noch kein Feiertag eingetragen.')).toBeTruthy();
    expect(
      within(scope).getByText(
        'Geschlossen an einem Feiertag? Das trägst du unter Öffnungszeiten ein.',
      ),
    ).toBeTruthy();
  });

  it('listet die kommenden mit Wochentag, Datum und Bezeichnung', async () => {
    renderOffers(fakeApi(WITH_HOLIDAYS));
    const scope = await section();
    expect(within(scope).getByRole('heading', { level: 2 }).textContent).toBe('Feiertage · 2');
    const rows = within(within(scope).getByRole('list')).getAllByRole('listitem');
    expect(rows.map((row) => text(row.querySelector('.setrow__main')))).toEqual([
      'Fr 25.12.20261. Weihnachtstag',
      'Fr 01.01.2027ohne Bezeichnung',
    ]);
    expect(
      within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }),
    ).toBeTruthy();
  });

  it('hat ein Datumsfeld ohne eigene Untergrenze und eine Bezeichnung mit höchstens 60 Zeichen', async () => {
    renderOffers(fakeApi());
    const scope = await section();
    const date = asInput(within(scope).getByLabelText('Datum'));
    expect(date.type).toBe('date');
    expect(date.min).toBe('');
    expect(asInput(within(scope).getByLabelText('Bezeichnung · freiwillig')).maxLength).toBe(60);
  });
});

describe('OwnerOffers: Feiertag eintragen', () => {
  it('trägt ein, meldet es erst nach der neuen Liste und setzt den Fokus auf die neue Zeile', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26', '  2. Weihnachtstag ');
    add(scope);
    await waitFor(() => expect(said()).toBe(ADDED));
    expect(api.addHoliday).toHaveBeenCalledWith({
      holiday_date: '2026-12-26',
      label: '2. Weihnachtstag',
      idempotency_key: KEY,
    });
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    const remove = within(scope).getByRole('button', { name: 'Entfernen: Samstag, 26.12.2026' });
    await waitFor(() => expect(document.activeElement).toBe(remove));
    expect(asInput(within(scope).getByLabelText('Datum')).value).toBe('');
  });

  it('schickt eine leere Bezeichnung als keine', async () => {
    const api = fakeApi();
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26', '   ');
    add(scope);
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(1));
    expect(api.addHoliday.mock.calls[0]?.[0]).toEqual({
      holiday_date: '2026-12-26',
      label: null,
      idempotency_key: KEY,
    });
  });

  it('verlangt ein Datum, sagt es am Feld und schickt nichts', async () => {
    const api = fakeApi();
    renderOffers(api);
    const scope = await section();
    add(scope);
    await waitFor(() => expect(dateErrorOf(scope)).toBe('Bitte ein vollständiges Datum wählen.'));
    expect(within(scope).getByLabelText('Datum').getAttribute('aria-invalid')).toBe('true');
    expect(said()).toBe('Bitte ein vollständiges Datum wählen.');
    expect(document.activeElement).toBe(within(scope).getByLabelText('Datum'));
    expect(api.addHoliday).not.toHaveBeenCalled();
  });

  it.each([
    ['holiday_exists', 'Dieser Tag ist schon als Feiertag eingetragen.'],
    ['date_in_past', 'Dieser Tag ist schon vorbei. Bitte ein kommendes Datum wählen.'],
    ['date_too_far', 'So weit voraus geht es nicht: höchstens zwei Jahre.'],
  ] as const)(
    'zeigt die Ablehnung %s am Datum und gibt den Schlüssel frei',
    async (error, message) => {
      const api = fakeApi();
      api.addHoliday.mockResolvedValueOnce({ status: 'conflict', error });
      renderOffers(api);
      const scope = await section();
      fill(scope, '2026-12-26');
      add(scope);
      await waitFor(() => expect(dateErrorOf(scope)).toBe(message));
      expect(said()).toBe(message);
      expect(document.activeElement).toBe(within(scope).getByLabelText('Datum'));
      add(scope);
      await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
      const [first, second] = api.addHoliday.mock.calls.map(([body]) => body.idempotency_key);
      expect(second).not.toBe(first);
    },
  );

  it('meldet keinen Erfolg, wenn der Tag nach dem Erfolg des Servers nicht in der Liste steht', async () => {
    const api = fakeApi();
    // Eine Wiederholung unter altem Schlüssel nach dem Entfernen meldet Erfolg mit der Kennung des entfernten Eintrags.
    api.getOffers.mockResolvedValue(readOf(READ.offers));
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() =>
      expect(text(scope.querySelector('.holiday-add .note'))).toBe(
        'Der Server hat den Feiertag gemeldet, in der Liste steht er aber nicht. Bitte noch einmal eintragen.',
      ),
    );
    expect(said()).not.toContain('eingetragen. Angebote');
    add(scope);
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
    const [first, second] = api.addHoliday.mock.calls.map(([body]) => body.idempotency_key);
    expect(second).not.toBe(first);
  });

  it('behält bei unklarer Antwort den Schlüssel und sagt, dass Wiederholen gefahrlos ist', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() =>
      expect(text(scope.querySelector('.holiday-add .note'))).toBe(
        'Keine sichere Antwort vom Server. Noch einmal „Feiertag eintragen“ ist gefahrlos.',
      ),
    );
    add(scope);
    await waitFor(() => expect(said()).toBe(ADDED));
    const [first, second] = api.addHoliday.mock.calls.map(([body]) => body.idempotency_key);
    expect(second).toBe(first);
  });

  it('meldet Erfolg nach unklarer Antwort, wenn die neue Liste den Tag zeigt', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce({ status: 'unclear' });
    api.getOffers
      .mockResolvedValueOnce(readOf(READ.offers))
      .mockResolvedValue(
        readOf(READ.offers, [], [{ id: NEW_HOLIDAY, holiday_date: '2026-12-26', label: null }]),
      );
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(said()).toBe(ADDED));
  });

  it('wiederholt einen noch laufenden gleichen Auftrag mit demselben Schlüssel, höchstens 5 s Wartezeit', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce({ status: 'in_progress', retryAfterSeconds: 30 });
    const { wait } = renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(said()).toBe(ADDED));
    expect(wait.mock.calls[0]?.[0]).toBe(5000);
    const [first, second] = api.addHoliday.mock.calls.map(([body]) => body.idempotency_key);
    expect(second).toBe(first);
  });

  it.each([
    [
      { status: 'rate_limited', retryAfterSeconds: 9 },
      'Gerade zu viele Änderungen. In 9 Sekunden noch einmal eintragen.',
    ],
    [{ status: 'forbidden' }, 'Das darf nur der Inhaber.'],
  ] as const)('behält den Schlüssel nach %j', async (answer, message) => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce(answer);
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(said()).toBe(message));
    add(scope);
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
    const [first, second] = api.addHoliday.mock.calls.map(([body]) => body.idempotency_key);
    expect(second).toBe(first);
  });

  it('meldet eine abgelaufene Anmeldung weiter', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce({ status: 'session_expired' });
    const { onSessionExpired } = renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
  });
});

describe('OwnerOffers: Feiertag entfernen', () => {
  it('fragt kurz nach, entfernt erst auf „Ja“ und sagt es an', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    renderOffers(api);
    const scope = await section();
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }));
    const question = within(scope).getByText('Feiertag Fr 25.12.2026 entfernen?');
    const yes = within(scope).getByRole('button', { name: 'Ja, entfernen: Freitag, 25.12.2026' });
    await waitFor(() => expect(document.activeElement).toBe(yes));
    expect(question).toBeTruthy();
    expect(api.removeHoliday).not.toHaveBeenCalled();
    fireEvent.click(yes);
    await waitFor(() => expect(said()).toBe('Feiertag Freitag, 25.12.2026 entfernt.'));
    expect(api.removeHoliday).toHaveBeenCalledWith(XMAS.id);
    expect(within(scope).queryByText('1. Weihnachtstag')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(within(scope).getByLabelText('Datum')));
  });

  it('lässt mit „Abbrechen“ alles, wie es war, und setzt den Fokus zurück', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    renderOffers(api);
    const scope = await section();
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }));
    fireEvent.click(within(scope).getByRole('button', { name: 'Abbrechen: Freitag, 25.12.2026' }));
    const back = within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' });
    await waitFor(() => expect(document.activeElement).toBe(back));
    expect(api.removeHoliday).not.toHaveBeenCalled();
  });

  it('sagt bei unklarer Antwort, was die neue Liste zeigt', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    api.removeHoliday.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const scope = await section();
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }));
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Freitag, 25.12.2026' }),
    );
    await waitFor(() =>
      expect(said()).toBe(
        'Keine sichere Antwort vom Server. Der Feiertag Freitag, 25.12.2026 steht noch in der Liste.',
      ),
    );
  });
});

describe('OwnerOffers: Feiertage ohne Verbindung', () => {
  it('sperrt Eintragen und Entfernen mit Grund, antippbar, ohne etwas zu senden', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    renderOffers(api, { connection: 'offline' });
    const scope = await section();
    const addButton = within(scope).getByRole('button', { name: /^Feiertag eintragen/ });
    expect(addButton.getAttribute('aria-disabled')).toBe('true');
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() =>
      expect(said()).toBe('Keine Verbindung: Ändern geht erst wieder mit Verbindung.'),
    );
    const remove = within(scope).getByRole('button', { name: /^Entfernen: Freitag, 25\.12\.2026/ });
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(remove);
    expect(within(scope).queryByText('Feiertag Fr 25.12.2026 entfernen?')).toBeNull();
    expect(api.addHoliday).not.toHaveBeenCalled();
    expect(api.removeHoliday).not.toHaveBeenCalled();
  });
});

describe('OwnerOffers: Feiertage, Schlüssel je Absicht', () => {
  const keysOf = (api: ReturnType<typeof fakeApi>) =>
    api.addHoliday.mock.calls.map(([body]) => body.idempotency_key);

  it('gibt einen offenen Schlüssel frei, sobald die Liste den Tag zeigt, und trägt nach dem Entfernen neu ein', async () => {
    const api = fakeApi();
    const shown = {
      id: '55555555-5555-4555-8555-000000000077',
      holiday_date: '2026-12-26',
      label: null,
    };
    api.addHoliday.mockResolvedValueOnce({ status: 'unclear' });
    api.getOffers
      .mockResolvedValueOnce(readOf(READ.offers))
      .mockResolvedValueOnce({ status: 'failed' })
      .mockResolvedValueOnce(readOf(READ.offers, [], [shown]))
      .mockResolvedValueOnce(readOf(READ.offers));
    const { reconnect } = renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() =>
      expect(text(scope.querySelector('.note'))).toContain('Keine sichere Antwort'),
    );
    reconnect();
    const remove = await within(scope).findByRole('button', {
      name: 'Entfernen: Samstag, 26.12.2026',
    });
    fireEvent.click(remove);
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Samstag, 26.12.2026' }),
    );
    await waitFor(() => expect(said()).toBe('Feiertag Samstag, 26.12.2026 entfernt.'));
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(said()).toBe(ADDED));
    expect(api.addHoliday).toHaveBeenCalledTimes(2);
    const [first, second] = keysOf(api);
    expect(second).not.toBe(first);
  });

  it('nimmt nach Erfolg und Entfernen für denselben Tag einen neuen Schlüssel', async () => {
    const api = fakeApi();
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(said()).toBe(ADDED));
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Samstag, 26.12.2026' }));
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Samstag, 26.12.2026' }),
    );
    await waitFor(() => expect(said()).toBe('Feiertag Samstag, 26.12.2026 entfernt.'));
    api.addHoliday.mockResolvedValueOnce({
      status: 'ok',
      holidayId: '55555555-5555-4555-8555-000000000078',
    });
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
    const [first, second] = keysOf(api);
    expect(second).not.toBe(first);
  });

  it('nimmt nach einem offenen Tag A für einen anderen Tag B und für eine andere Bezeichnung neue Schlüssel', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26', 'A');
    add(scope);
    await waitFor(() => expect(text(scope.querySelector('.note'))).toContain('Keine sichere'));
    fill(scope, '2026-12-27', 'A');
    add(scope);
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(text(scope.querySelector('.note'))).toContain('Keine sichere'));
    fill(scope, '2026-12-27', 'B');
    add(scope);
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(3));
    expect(new Set(keysOf(api)).size).toBe(3);
  });

  it('sendet bei einem Doppeltipp nur einmal', async () => {
    const api = fakeApi();
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    const button = within(scope).getByRole('button', { name: /^Feiertag eintragen/ });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(said()).toBe(ADDED));
    expect(api.addHoliday).toHaveBeenCalledTimes(1);
  });

  it('fragt nach dem Verlassen der Seite während der Wartezeit nicht weiter', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValue({ status: 'in_progress', retryAfterSeconds: 3 });
    let started: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const wait = vi.fn<(ms: number, signal: AbortSignal) => Promise<void>>(
      (_ms, signal) =>
        new Promise<void>((resolve) => {
          started();
          signal.addEventListener('abort', () => resolve());
        }),
    );
    const { unmount } = renderOffers(api, { wait });
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waiting;
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.addHoliday).toHaveBeenCalledTimes(1);
  });
});

describe('OwnerOffers: Feiertag und Neuladen der App', () => {
  it('hält ein Neuladen auf, solange ein Feld gefüllt ist', async () => {
    const { holds } = renderOffers(fakeApi());
    const scope = await section();
    expect(holds.isHeld()).toBe(false);
    fill(scope, '2026-12-26');
    expect(holds.isHeld()).toBe(true);
    fill(scope, '', '2. Weihnachtstag');
    expect(holds.isHeld()).toBe(true);
    fill(scope, '');
    expect(holds.isHeld()).toBe(false);
  });

  it('hält es auf, bis der Tag eingetragen in der Liste steht', async () => {
    const api = fakeApi();
    const answer = deferred<Awaited<ReturnType<typeof api.addHoliday>>>();
    api.addHoliday.mockReturnValueOnce(answer.promise);
    const { holds } = renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(1));
    expect(holds.isHeld()).toBe(true);
    answer.settle({ status: 'ok', holidayId: NEW_HOLIDAY });
    await within(scope).findByRole('button', { name: 'Entfernen: Samstag, 26.12.2026' });
    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });

  it('hält es auf, solange ein Tag entfernt wird', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    const answer = deferred<Awaited<ReturnType<typeof api.removeHoliday>>>();
    api.removeHoliday.mockReturnValueOnce(answer.promise);
    const { holds } = renderOffers(api);
    const scope = await section();
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }));
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Freitag, 25.12.2026' }),
    );
    expect(holds.isHeld()).toBe(true);
    answer.settle({ status: 'ok', changed: true });
    await waitFor(() => expect(holds.isHeld()).toBe(false));
  });
});

describe('OwnerOffers: Feiertage während des Sendens', () => {
  it('lässt Datum und Bezeichnung nicht ändern, zeigt den Fortschritt und ordnet den Fehler der gesendeten Eingabe zu', async () => {
    const api = fakeApi();
    const answer = deferred<Awaited<ReturnType<typeof api.addHoliday>>>();
    api.addHoliday.mockReturnValueOnce(answer.promise);
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26', 'Erster');
    add(scope);
    await waitFor(() =>
      expect(within(scope).getByRole('button', { name: /^Wird eingetragen…/ })).toBeTruthy(),
    );
    const date = asInput(within(scope).getByLabelText('Datum'));
    expect(date.readOnly).toBe(true);
    expect(asInput(within(scope).getByLabelText('Bezeichnung · freiwillig')).readOnly).toBe(true);
    fill(scope, '2027-03-03', 'Zweiter');
    expect(date.value).toBe('2026-12-26');
    answer.settle({ status: 'conflict', error: 'holiday_exists' });
    await waitFor(() =>
      expect(dateErrorOf(scope)).toBe('Dieser Tag ist schon als Feiertag eingetragen.'),
    );
    expect(date.value).toBe('2026-12-26');
    expect(date.readOnly).toBe(false);
  });

  it('sperrt „Entfernen“ der anderen Zeilen mit Grund, solange entfernt wird, und zeigt den Fortschritt', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    const answer = deferred<Awaited<ReturnType<typeof api.removeHoliday>>>();
    api.removeHoliday.mockReturnValueOnce(answer.promise);
    renderOffers(api);
    const scope = await section();
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }));
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Freitag, 25.12.2026' }),
    );
    await waitFor(() =>
      expect(within(scope).getByRole('button', { name: /^Wird entfernt…/ })).toBeTruthy(),
    );
    const other = within(scope).getByRole('button', {
      name: /^Entfernen: Freitag, 01\.01\.2027/,
    });
    expect(other.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(other);
    expect(said()).toBe('Der Feiertag wird gerade gespeichert.');
    expect(within(scope).queryByText('Feiertag Fr 01.01.2027 entfernen?')).toBeNull();
    answer.settle({ status: 'ok', changed: true });
    await waitFor(() => expect(said()).toBe('Feiertag Freitag, 25.12.2026 entfernt.'));
  });
});

describe('OwnerOffers: Feiertage, Antworten mit Liste', () => {
  it('lädt bei „gibt es schon“ die Liste neu, damit der Tag dasteht', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce({ status: 'conflict', error: 'holiday_exists' });
    api.getOffers
      .mockResolvedValueOnce(readOf(READ.offers))
      .mockResolvedValue(readOf(READ.offers, [], [{ ...XMAS, holiday_date: '2026-12-26' }]));
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() =>
      expect(
        within(scope).getByRole('button', { name: 'Entfernen: Samstag, 26.12.2026' }),
      ).toBeTruthy(),
    );
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(dateErrorOf(scope)).toBe('Dieser Tag ist schon als Feiertag eingetragen.');
  });

  it('sagt beim Entfernen, wenn der Server bestätigt hat, die Liste sich aber nicht neu laden ließ', async () => {
    const api = fakeApi(WITH_HOLIDAYS, { status: 'failed' });
    renderOffers(api);
    const scope = await section();
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }));
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Freitag, 25.12.2026' }),
    );
    await waitFor(() =>
      expect(said()).toBe(
        'Feiertag Freitag, 25.12.2026 entfernt. Die Liste ließ sich nicht neu laden; sie zeigt noch den alten Stand.',
      ),
    );
  });
});

describe('OwnerOffers: Feiertage, Bedienung und Vorlesen', () => {
  it('hat eine Überschrift „Neuer Feiertag“, ein Pflichtdatum und trägt auch mit Enter ein', async () => {
    const api = fakeApi();
    renderOffers(api);
    const scope = await section();
    expect(within(scope).getByRole('heading', { level: 3, name: 'Neuer Feiertag' })).toBeTruthy();
    const date = within(scope).getByLabelText('Datum');
    expect(date.getAttribute('aria-required')).toBe('true');
    fill(scope, '2026-12-26');
    fireEvent.keyDown(date, { key: 'Enter' });
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(1));
    expect(date.closest('form')).not.toBeNull();
  });

  it('zeigt den Grund der Sperre ohne Verbindung sichtbar über dem Knopf', async () => {
    renderOffers(fakeApi(), { connection: 'offline' });
    const scope = await section();
    expect(text(scope.querySelector('.blocked'))).toBe(
      'Keine Verbindung: Ändern geht erst wieder mit Verbindung.',
    );
  });

  it('verknüpft einen Hinweis über dem Knopf mit dem Knopf', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    add(scope);
    await waitFor(() => {
      const button = within(scope).getByRole('button', { name: /^Feiertag eintragen/ });
      const described = (button.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => text(document.getElementById(id)))
        .join(' ');
      expect(described).toContain('Keine sichere Antwort');
    });
  });

  it('zeigt den leeren Zustand wie die Seite der Öffnungszeiten als Hinweis', async () => {
    renderOffers(fakeApi());
    const scope = await section();
    expect(within(scope).getByText('Noch kein Feiertag eingetragen.').className).toBe(
      'panel__hint',
    );
  });
});

describe('OwnerOffers: Feiertage, Sperre, Bezeichnung und Schlüssel', () => {
  const keysOf = (api: ReturnType<typeof fakeApi>) =>
    api.addHoliday.mock.calls.map(([body]) => body.idempotency_key);

  it('sendet per Enter ohne Verbindung nichts und nennt den Grund', async () => {
    const api = fakeApi();
    renderOffers(api, { connection: 'offline' });
    const scope = await section();
    fill(scope, '2026-12-26');
    fireEvent.keyDown(within(scope).getByLabelText('Datum'), { key: 'Enter' });
    await waitFor(() =>
      expect(said()).toBe('Keine Verbindung: Ändern geht erst wieder mit Verbindung.'),
    );
    fireEvent.submit(within(scope).getByLabelText('Datum').closest('form') ?? scope);
    expect(api.addHoliday).not.toHaveBeenCalled();
  });

  it('sendet per Enter während eines laufenden Entfernens nichts und nennt den Grund', async () => {
    const api = fakeApi(WITH_HOLIDAYS);
    const answer = deferred<Awaited<ReturnType<typeof api.removeHoliday>>>();
    api.removeHoliday.mockReturnValueOnce(answer.promise);
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    fireEvent.click(within(scope).getByRole('button', { name: 'Entfernen: Freitag, 25.12.2026' }));
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Freitag, 25.12.2026' }),
    );
    await waitFor(() =>
      expect(within(scope).getByRole('button', { name: /^Wird entfernt…/ })).toBeTruthy(),
    );
    fireEvent.keyDown(within(scope).getByLabelText('Datum'), { key: 'Enter' });
    expect(said()).toBe('Der Feiertag wird gerade gespeichert.');
    expect(api.addHoliday).not.toHaveBeenCalled();
    answer.settle({ status: 'ok', changed: true });
    await waitFor(() => expect(said()).toBe('Feiertag Freitag, 25.12.2026 entfernt.'));
  });

  it('meldet nach unklarer Antwort keinen Erfolg, wenn am Tag ein Eintrag mit anderer Bezeichnung steht', async () => {
    const api = fakeApi();
    const there = { ...XMAS, holiday_date: '2026-12-26', label: 'A' };
    api.addHoliday.mockResolvedValueOnce({ status: 'unclear' });
    api.getOffers.mockResolvedValue(readOf(READ.offers, [], [there]));
    renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26', 'B');
    fireEvent.click(within(scope).getByRole('button', { name: /^Feiertag eintragen/ }));
    await waitFor(() =>
      expect(dateErrorOf(scope)).toBe('Dieser Tag ist schon als Feiertag eingetragen.'),
    );
    expect(said()).toBe('Dieser Tag ist schon als Feiertag eingetragen.');
    expect(asInput(within(scope).getByLabelText('Datum')).value).toBe('2026-12-26');
    expect(asInput(within(scope).getByLabelText('Bezeichnung · freiwillig')).value).toBe('B');
    fireEvent.click(within(scope).getByRole('button', { name: /^Feiertag eintragen/ }));
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
    const [first, second] = keysOf(api);
    expect(second).not.toBe(first);
  });

  it('gibt den Schlüssel frei, wenn nach einem unklaren Entfernen die Liste den Tag nicht mehr zeigt', async () => {
    const api = fakeApi();
    const shown = { ...XMAS, holiday_date: '2026-12-26', label: null };
    api.addHoliday.mockResolvedValueOnce({ status: 'unclear' });
    api.removeHoliday.mockResolvedValueOnce({ status: 'unclear' });
    api.getOffers
      .mockResolvedValueOnce(readOf(READ.offers))
      .mockResolvedValueOnce({ status: 'failed' })
      .mockResolvedValueOnce(readOf(READ.offers, [], [shown]))
      .mockResolvedValueOnce(readOf(READ.offers))
      .mockResolvedValue(readOf(READ.offers, [], [shown]));
    const { reconnect } = renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    fireEvent.click(within(scope).getByRole('button', { name: /^Feiertag eintragen/ }));
    await waitFor(() =>
      expect(text(scope.querySelector('.holiday-add .note'))).toContain('Keine sichere'),
    );
    reconnect();
    fireEvent.click(
      await within(scope).findByRole('button', { name: 'Entfernen: Samstag, 26.12.2026' }),
    );
    fireEvent.click(
      within(scope).getByRole('button', { name: 'Ja, entfernen: Samstag, 26.12.2026' }),
    );
    await waitFor(() => expect(said()).toBe('Feiertag Samstag, 26.12.2026 entfernt.'));
    fill(scope, '2026-12-26');
    fireEvent.click(within(scope).getByRole('button', { name: /^Feiertag eintragen/ }));
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
    const [first, second] = keysOf(api);
    expect(second).not.toBe(first);
  });

  it('behält den Schlüssel nach abgelaufener Anmeldung für dieselbe Eingabe', async () => {
    const api = fakeApi();
    api.addHoliday.mockResolvedValueOnce({ status: 'session_expired' });
    const { onSessionExpired } = renderOffers(api);
    const scope = await section();
    fill(scope, '2026-12-26');
    fireEvent.click(within(scope).getByRole('button', { name: /^Feiertag eintragen/ }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
    fireEvent.click(within(scope).getByRole('button', { name: /^Feiertag eintragen/ }));
    await waitFor(() => expect(api.addHoliday).toHaveBeenCalledTimes(2));
    const [first, second] = keysOf(api);
    expect(second).toBe(first);
  });
});
