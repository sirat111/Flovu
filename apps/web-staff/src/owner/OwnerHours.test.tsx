import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpeningHoursResponse } from '@fluvo/schemas';
import type { GetHoursResult, OwnerHoursApi } from '../api/owner-hours';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { renderForPendingEffects } from '../../test/pending-effects';
import { OwnerHours } from './OwnerHours';

// Öffnungszeiten des Inhabers (Prototyp inhaber-oeffnungszeiten, FA-18): die Woche Montag bis Sonntag mit Zeiten
// als Text und Balken, „heute“ markiert; je Tag ein Blatt mit mehreren Fenstern, auch über Mitternacht; Ausnahmen
// eintragen und entfernen. Trifft eine Änderung Vorbestellungen, zeigt die Seite die Liste und speichert erst nach
// „Trotzdem …“; storniert wird nichts. Was gilt, entscheidet der Server. API hereingereicht, Uhr fest (Freitag
// 2026-10-16, 12:00 Berlin), erfundene Testdaten.

const TZ = 'Europe/Berlin';
const NOW = new Date('2026-10-16T10:00:00.000Z');
const ORDER = '55555555-5555-4555-8555-555555555551';
const CLOSURE = '66666666-6666-4666-8666-666666666661';

function w(n: number, open: string, close: string) {
  return { id: `77777777-7777-4777-8777-77777777777${n}`, open, close };
}

const READ: OpeningHoursResponse = {
  business_day_cutoff: '04:00',
  week: [
    { weekday: 0, windows: [w(1, '12:00', '22:00')] },
    { weekday: 1, windows: [] },
    { weekday: 2, windows: [w(2, '11:30', '14:00'), w(3, '17:00', '22:00')] },
    { weekday: 3, windows: [w(4, '11:30', '14:00'), w(5, '17:00', '22:00')] },
    { weekday: 4, windows: [w(6, '11:30', '14:00'), w(7, '17:00', '22:00')] },
    { weekday: 5, windows: [w(8, '17:00', '23:00')] },
    { weekday: 6, windows: [w(9, '17:00', '01:00')] },
  ],
  closures: [
    {
      id: CLOSURE,
      kind: 'feiertag',
      date_from: '2026-12-24',
      date_to: '2026-12-24',
      special_open: null,
      special_close: null,
      created_by_name: 'Jana (erfunden)',
    },
  ],
};

const AFFECTED = [
  {
    id: ORDER,
    order_number: '422',
    requested_time: '2026-10-20T16:30:00.000Z',
    order_type: 'delivery' as const,
    total_cents: 3450,
    contact_name: 'Marta Beispiel (erfunden)',
  },
];

type Api = { [K in keyof OwnerHoursApi]: ReturnType<typeof vi.fn<OwnerHoursApi[K]>> };

function fakeApi(read: GetHoursResult = { status: 'ok', hours: READ }): Api {
  return {
    getHours: vi.fn<OwnerHoursApi['getHours']>(() => Promise.resolve(read)),
    setDay: vi.fn<OwnerHoursApi['setDay']>(() => Promise.resolve({ status: 'ok', changed: true })),
    addClosure: vi.fn<OwnerHoursApi['addClosure']>(() =>
      Promise.resolve({ status: 'ok', closureId: '66666666-6666-4666-8666-666666666669' }),
    ),
    removeClosure: vi.fn<OwnerHoursApi['removeClosure']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
  };
}

function renderHours(api: Api, connection: ConnectionStatus = 'online') {
  const onSheetChange = vi.fn();
  const onSessionExpired = vi.fn();
  const onShowOverview = vi.fn();
  render(
    <OwnerHours
      api={api}
      connection={connection}
      timezone={TZ}
      now={() => NOW}
      onSessionExpired={onSessionExpired}
      onSheetChange={onSheetChange}
      onShowOverview={onShowOverview}
    />,
  );
  return { onSheetChange, onSessionExpired, onShowOverview };
}

async function weekRows(): Promise<HTMLElement[]> {
  const week = await screen.findByRole('list', { name: 'Woche' });
  return within(week).getAllByRole('button');
}

async function openDay(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }));
  return screen.findByRole('dialog', { name });
}

function setValue(element: HTMLElement, value: string) {
  fireEvent.change(element, { target: { value } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerHours: Woche', () => {
  it('setzt den Fokus auf die Überschrift und zeigt Montag bis Sonntag mit den Zeiten als Text', async () => {
    renderHours(fakeApi());
    const heading = screen.getByRole('heading', { level: 1, name: 'Öffnungszeiten und Urlaub' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const rows = await weekRows();
    expect(rows.map((row) => row.textContent)).toEqual([
      'MontagRuhetag',
      'Dienstag11:30 bis 14:00, 17:00 bis 22:00',
      'Mittwoch11:30 bis 14:00, 17:00 bis 22:00',
      'Donnerstag11:30 bis 14:00, 17:00 bis 22:00',
      'Freitag · heute17:00 bis 23:00',
      'Samstag17:00 bis 01:00',
      'Sonntag12:00 bis 22:00',
    ]);
  });

  it('markiert heute nicht nur über die Farbe und zeigt den Balken nur für Sehende', async () => {
    renderHours(fakeApi());
    const friday = (await weekRows())[4];
    expect(friday?.className).toContain('dayrow--today');
    expect(friday?.textContent).toContain('heute');
    expect(friday?.querySelector('.daybar')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('warnt, wenn die ganze Woche ohne Öffnungszeit ist', async () => {
    const empty = {
      ...READ,
      week: READ.week.map((day) => ({ ...day, windows: [] })),
    };
    renderHours(fakeApi({ status: 'ok', hours: empty }));
    expect(await screen.findByText('Keine Öffnungszeiten eingetragen')).toBeTruthy();
    expect(screen.getByText(/nehmen KI und Annahme keine Bestellung an/)).toBeTruthy();
  });

  it('sagt, wenn die Zeiten nicht laden', async () => {
    renderHours(fakeApi({ status: 'failed' }));
    expect(await screen.findByText('Die Öffnungszeiten laden gerade nicht.')).toBeTruthy();
  });
});

describe('OwnerHours: Tag bearbeiten', () => {
  it('speichert zwei Fenster mit Mittagspause und meldet es', async () => {
    const api = fakeApi();
    const { onSheetChange } = renderHours(api);
    const sheet = await openDay('Montag');
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    expect(within(sheet).getByText('Ruhetag: An diesem Tag ist geschlossen.')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zeitfenster hinzufügen' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zeitfenster hinzufügen' }));
    setValue(within(sheet).getByLabelText('Von Zeitfenster 1'), '11:30');
    setValue(within(sheet).getByLabelText('Bis Zeitfenster 1'), '14:00');
    setValue(within(sheet).getByLabelText('Von Zeitfenster 2'), '17:00');
    setValue(within(sheet).getByLabelText('Bis Zeitfenster 2'), '22:00');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    await waitFor(() =>
      expect(api.setDay).toHaveBeenCalledWith(1, {
        windows: [
          { open: '11:30', close: '14:00' },
          { open: '17:00', close: '22:00' },
        ],
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.getHours).toHaveBeenCalledTimes(2);
  });

  it('sagt bei einem Fenster über Mitternacht, zu welchem Tag es gehört', async () => {
    renderHours(fakeApi());
    const sheet = await openDay('Samstag');
    expect(
      within(sheet).getByText('Geht über Mitternacht und gehört ganz zum Samstag.'),
    ).toBeTruthy();
  });

  it('verlangt Von und Bis, bevor es sendet', async () => {
    const api = fakeApi();
    renderHours(api);
    const sheet = await openDay('Montag');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zeitfenster hinzufügen' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    expect(await within(sheet).findByText('Bitte Von und Bis ausfüllen.')).toBeTruthy();
    expect(api.setDay).not.toHaveBeenCalled();
  });

  it('zeigt die Ablehnung des Servers am betroffenen Fenster', async () => {
    const api = fakeApi();
    api.setDay.mockResolvedValueOnce({
      status: 'invalid_windows',
      windows: [{ index: 0, problem: 'cutoff_inside' }],
    });
    renderHours(api);
    const sheet = await openDay('Samstag');
    setValue(within(sheet).getByLabelText('Bis Zeitfenster 1'), '05:00');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));
    const error = await within(sheet).findByText(
      /Die Tagesgrenze um 04:00 liegt in diesem Fenster/,
    );
    expect(error.getAttribute('role')).toBe('alert');
    expect(within(sheet).getByLabelText('Von Zeitfenster 1').getAttribute('aria-invalid')).toBe(
      'true',
    );
    // Der Fehler gilt dem ganzen Fenster: auch „Bis“ ist markiert und nennt ihn.
    const until = within(sheet).getByLabelText('Bis Zeitfenster 1');
    expect(until.getAttribute('aria-invalid')).toBe('true');
    expect(until.getAttribute('aria-describedby')?.split(' ')).toContain(error.id);
  });

  it('markiert „Speichern“ als beschäftigt, solange gespeichert wird', async () => {
    const api = fakeApi();
    let finish: (value: { status: 'ok'; changed: boolean }) => void = () => undefined;
    api.setDay.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderHours(api);
    const sheet = await openDay('Samstag');
    const save = within(sheet).getByRole('button', { name: 'Speichern' });
    expect(save.getAttribute('aria-busy')).toBeNull();
    fireEvent.click(save);
    await waitFor(() => expect(save.getAttribute('aria-busy')).toBe('true'));
    finish({ status: 'ok', changed: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('nennt betroffene Vorbestellungen, storniert nichts und speichert erst nach „Trotzdem speichern“', async () => {
    const api = fakeApi();
    api.setDay.mockResolvedValueOnce({ status: 'preorders_affected', orders: AFFECTED });
    renderHours(api);
    const sheet = await openDay('Dienstag');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zeitfenster 1 entfernen' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zeitfenster 1 entfernen' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Speichern' }));

    const warning = await screen.findByRole('dialog', {
      name: 'Vorbestellungen liegen in dieser Zeit',
    });
    expect(
      within(warning).getByText('flovu storniert nichts und informiert niemanden'),
    ).toBeTruthy();
    const row = within(warning)
      .getByText(/^422 · Di 20\.10\. · 18:30/)
      .closest('li');
    expect(row?.textContent).toContain('Marta Beispiel (erfunden)');
    expect(row?.textContent?.replace(/ /g, ' ')).toContain('Lieferung · 34,50 €');

    fireEvent.click(within(warning).getByRole('button', { name: 'Trotzdem speichern' }));
    await waitFor(() =>
      expect(api.setDay).toHaveBeenLastCalledWith(2, { windows: [], confirmed_order_ids: [ORDER] }),
    );
  });
});

describe('OwnerHours: Ausnahmen', () => {
  it('listet die Ausnahmen mit Art und wer sie eingetragen hat', async () => {
    renderHours(fakeApi());
    const panel = await screen.findByRole('region', { name: 'Urlaub und einzelne Tage' });
    const row = (await within(panel).findByText('Do 24.12.')).closest('li');
    expect(row?.textContent).toContain('Feiertag · Jana (erfunden)');
  });

  it('trägt andere Zeiten für einen Tag ein; leeres Bis heißt nur dieser Tag', async () => {
    const api = fakeApi();
    renderHours(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Eintragen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Urlaub oder einzelner Tag' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Andere Zeiten' }));
    setValue(within(sheet).getByLabelText('Von'), '2026-12-31');
    setValue(within(sheet).getByLabelText('Geöffnet von'), '17:00');
    setValue(within(sheet).getByLabelText('bis'), '20:00');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() =>
      expect(api.addClosure).toHaveBeenCalledWith({
        kind: 'sonderzeit',
        date_from: '2026-12-31',
        date_to: '2026-12-31',
        special_open: '17:00',
        special_close: '20:00',
      }),
    );
  });

  it('verlangt ein Datum und sagt bei Überschneidung, womit', async () => {
    const api = fakeApi();
    api.addClosure.mockResolvedValueOnce({ status: 'closure_overlap', closureId: CLOSURE });
    renderHours(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Eintragen' }));
    const sheet = await screen.findByRole('dialog', { name: 'Urlaub oder einzelner Tag' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Eintragen' }));
    expect(await within(sheet).findByText('Bitte ein Datum wählen.')).toBeTruthy();
    expect(api.addClosure).not.toHaveBeenCalled();

    setValue(within(sheet).getByLabelText('Von'), '2026-12-24');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Eintragen' }));
    expect(
      await within(sheet).findByText(/Überschneidet sich mit Do 24\.12\. \(Feiertag\)/),
    ).toBeTruthy();
  });

  it('entfernt eine Ausnahme und meldet, dass wieder die Wochenregel gilt', async () => {
    const api = fakeApi();
    renderHours(api);
    const panel = await screen.findByRole('region', { name: 'Urlaub und einzelne Tage' });
    fireEvent.click(await within(panel).findByRole('button', { name: /^Entfernen/ }));
    await waitFor(() => expect(api.removeClosure).toHaveBeenCalledWith(CLOSURE, {}));
    // Die Meldung steht sichtbar und in der Live-Region.
    expect(
      (await screen.findAllByText('Eintrag entfernt. Es gilt wieder die Wochenregel.')).length,
    ).toBeGreaterThan(0);
  });

  it('sperrt Ändern ohne Verbindung sichtbar mit Grund', async () => {
    const api = fakeApi();
    renderHours(api, 'offline');
    const add = await screen.findByRole('button', { name: /^Eintragen/ });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      (await screen.findAllByText('Keine Verbindung: Ändern geht erst wieder mit Verbindung.'))
        .length,
    ).toBeGreaterThan(0);
  });
});

// Ein Tipp, bevor die Effekte des letzten Zeichnens gelaufen sind (etwa kurz nach einer Antwort des Servers).
describe('OwnerHours: Fokus mit ausstehenden Effekten', () => {
  function setup() {
    const api = fakeApi();
    return renderForPendingEffects(() => (
      <OwnerHours
        api={api}
        connection="online"
        timezone={TZ}
        now={() => NOW}
        onSessionExpired={() => undefined}
        onSheetChange={() => undefined}
        onShowOverview={() => undefined}
      />
    ));
  }

  it('geht beim Öffnen eines Tages in das Blatt', async () => {
    const { tapBeforeEffects } = setup();
    const row = await screen.findByRole('button', { name: /^Samstag/ });

    await tapBeforeEffects(() => row.click());

    const sheet = screen.getByRole('dialog', { name: 'Samstag' });
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Zurück' }));
  });

  it('geht beim Schließen des Blatts zurück auf den Tag', async () => {
    const { tapBeforeEffects } = setup();
    const sheet = await openDay('Samstag');

    await tapBeforeEffects(() => within(sheet).getByRole('button', { name: 'Zurück' }).click());

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Samstag/ }));
  });
});

describe('OwnerHours: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderHours(fakeApi({ status: 'failed' }), 'offline');
    expect(
      await screen.findByText(
        'Die Öffnungszeiten laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderHours(fakeApi({ status: 'failed' }), 'degraded');
    expect(
      await screen.findByText(
        'Die Öffnungszeiten laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
