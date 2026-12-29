import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BusinessDayClosingResponse } from '@fluvo/schemas';
import type { GetClosingResult, OwnerClosingApi, ReopenDayResult } from '../api/owner-closing';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { recordLiveTexts } from '../../test/live-regions';
import { CLOSING, ownerApis } from './owner-area.test-support';
import { OwnerClosing } from './OwnerClosing';

// Einen aus Versehen abgeschlossenen Tag wieder öffnen (ADR 0082) und der Hinweis davor, dass laut Öffnungszeiten noch
// geöffnet ist. Ob der Tag offen ist, sagt nur der Server: die Antwort auf das Öffnen und der neu geladene Stand.
// Erfundene Testdaten.

const TZ = 'Europe/Berlin';
const CLOSING_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccc061';
const DAY = 'Di., 6.10.';

const READY_DAY: BusinessDayClosingResponse = {
  ...CLOSING,
  open_orders: [],
  counts: { ...CLOSING.counts, open: 0 },
};
const CLOSED_DAY: BusinessDayClosingResponse = {
  ...READY_DAY,
  closed: {
    closing_id: CLOSING_ID,
    closed_at: '2026-10-06T19:41:00.000Z',
    closed_by_name: 'Inhaber Test (erfunden)',
  },
};

const ok = (closing: BusinessDayClosingResponse): GetClosingResult => ({ status: 'ok', closing });
const OPENED: ReopenDayResult = { status: 'reopened', dayOpen: true };

interface Setup {
  // Je Laden die nächste Antwort; die letzte bleibt.
  readonly answers: readonly GetClosingResult[];
  readonly reopen?: OwnerClosingApi['reopenDay'];
  readonly connection?: ConnectionStatus;
  readonly now?: () => Date;
}

function renderPage({ answers, reopen, connection = 'online', now }: Setup) {
  let loads = 0;
  const reopenDay = vi.fn<OwnerClosingApi['reopenDay']>(reopen ?? (() => Promise.resolve(OPENED)));
  const closeDay = vi.fn<OwnerClosingApi['closeDay']>(() =>
    Promise.resolve({ status: 'closed', changed: true }),
  );
  const closingApi: OwnerClosingApi = {
    getClosing: () => {
      const answer = answers[Math.min(loads, answers.length - 1)];
      loads += 1;
      return Promise.resolve(answer ?? { status: 'failed' });
    },
    closeDay,
    reopenDay,
  };
  const onSessionExpired = vi.fn();
  const page = (status: ConnectionStatus) => (
    <OwnerClosing
      closingApi={closingApi}
      ordersApi={ownerApis().ordersApi}
      day={null}
      connection={status}
      timezone={TZ}
      now={now ?? (() => new Date('2026-10-06T19:45:00.000Z'))}
      onShowDay={vi.fn()}
      onShowOverview={vi.fn()}
      onSessionExpired={onSessionExpired}
      onSheetChange={vi.fn()}
    />
  );
  const view = render(page(connection));
  return {
    reopenDay,
    closeDay,
    onSessionExpired,
    setConnection: (status: ConnectionStatus) => view.rerender(page(status)),
  };
}

const reopenButton = () => screen.findByRole('button', { name: 'Tag wieder öffnen' });

async function openSheet(): Promise<HTMLElement> {
  fireEvent.click(await reopenButton());
  return screen.findByRole('dialog', { name: `${DAY} wieder öffnen?` });
}

const confirmIn = (sheet: HTMLElement) =>
  within(sheet).getByRole('button', { name: 'Tag wieder öffnen' });

function whyOf(button: HTMLElement): string | null | undefined {
  return document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent;
}

async function reopenBecause(reason: string): Promise<void> {
  const sheet = await openSheet();
  fireEvent.click(within(sheet).getByRole('button', { name: reason }));
  fireEvent.click(confirmIn(sheet));
}

describe('OwnerClosing: Tag wieder öffnen', () => {
  it('fragt vorher, nennt die Folgen und öffnet genau den gezeigten Abschluss mit Grund', async () => {
    const { reopenDay } = renderPage({ answers: [ok(CLOSED_DAY), ok(READY_DAY)] });
    const sheet = await openSheet();

    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Zurück' }));
    expect(sheet.textContent).toContain(
      'Neue Bestellungen sind in euren Öffnungszeiten wieder möglich, auch über die KI am Telefon.',
    );
    expect(sheet.textContent).toContain('Erledigte Bestellungen lassen sich wieder stornieren.');
    expect(sheet.textContent).toContain('Den Tag schließt du später noch einmal ab.');
    expect(sheet.textContent).toContain(
      'Der Abschluss bleibt im Protokoll stehen, das Öffnen kommt mit deinem Namen dazu.',
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Aus Versehen abgeschlossen' }));
    fireEvent.click(confirmIn(sheet));

    const heading = await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    expect(reopenDay.mock.calls).toEqual([[CLOSING_ID, 'closed_by_mistake']]);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect((await screen.findByText(`${DAY} ist wieder geöffnet.`)).closest('[role]')).toBe(
      screen
        .getAllByRole('status')
        .find((region) => region.textContent?.includes('ist wieder geöffnet') === true),
    );
    expect(screen.getByRole('button', { name: `${DAY} abschließen` })).toBeDefined();
  });

  it('bietet die vier Gründe an und verlangt einen davon', async () => {
    const said = recordLiveTexts();
    const { reopenDay } = renderPage({ answers: [ok(CLOSED_DAY)] });
    const sheet = await openSheet();
    const reasons = within(sheet).getByRole('group', { name: 'Grund' });
    expect(
      within(reasons)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual([
      'Aus Versehen abgeschlossen',
      'Es kommen noch Bestellungen',
      'Eine Bestellung muss korrigiert werden',
      'Anderer Grund',
    ]);
    const confirm = confirmIn(sheet);
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(whyOf(confirm)).toBe('Erst einen Grund wählen.');

    fireEvent.click(confirm);
    expect(reopenDay).not.toHaveBeenCalled();
    await waitFor(() => expect(said()).toContain('Erst einen Grund wählen.'));

    const chip = within(reasons).getByRole('button', { name: 'Anderer Grund' });
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(confirm.getAttribute('aria-disabled')).toBeNull();
    expect(whyOf(confirm)).toBeUndefined();
  });

  it('bricht mit „Zurück“ ab, ohne etwas zu senden, und führt den Fokus zurück', async () => {
    const { reopenDay } = renderPage({ answers: [ok(CLOSED_DAY)] });
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reopenDay).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(await reopenButton());
  });

  it('bietet das Öffnen für einen vergangenen Tag nicht an', async () => {
    renderPage({ answers: [ok({ ...CLOSED_DAY, is_today: false })] });
    await screen.findByRole('heading', { level: 2, name: `${DAY} ist abgeschlossen` });
    expect(screen.queryByRole('button', { name: 'Tag wieder öffnen' })).toBeNull();
  });

  // Eine verspätete Wiederholung trifft einen Tag, der inzwischen neu abgeschlossen wurde.
  it('zeigt den Tag weiter als abgeschlossen, wenn er inzwischen wieder abgeschlossen wurde', async () => {
    const said = recordLiveTexts();
    const again = {
      ...CLOSED_DAY,
      closed: {
        closing_id: 'cccccccc-cccc-4ccc-8ccc-ccccccccc062',
        closed_at: '2026-10-06T20:10:00.000Z',
        closed_by_name: 'Inhaber Test (erfunden)',
      },
    };
    renderPage({
      answers: [ok(CLOSED_DAY), ok(again)],
      reopen: () => Promise.resolve({ status: 'reopened', dayOpen: false }),
    });
    await reopenBecause('Aus Versehen abgeschlossen');

    expect(await screen.findByText(`${DAY} ist inzwischen wieder abgeschlossen.`)).toBeDefined();
    expect(screen.getByText(/^Um 22:10 von Inhaber Test/)).toBeDefined();
    expect(said().join(' ')).not.toContain('ist wieder geöffnet');
  });

  // Ein Bereich, der erst mit der Meldung entsteht, bleibt beim Vorleser oft stumm.
  it('sagt das Ergebnis genau einmal an, in dem Bereich, der von Anfang an da ist', async () => {
    const said = recordLiveTexts();
    renderPage({ answers: [ok(CLOSED_DAY), ok(READY_DAY)] });
    await reopenButton();
    const before = screen.getAllByRole('status');
    await reopenBecause('Aus Versehen abgeschlossen');

    const shown = await screen.findByText(`${DAY} ist wieder geöffnet.`);
    expect(before.some((region) => region.isConnected && region.contains(shown))).toBe(true);
    await waitFor(() =>
      expect(said().filter((one) => one.includes('ist wieder geöffnet'))).toHaveLength(1),
    );
  });

  it('glaubt dem neu geladenen Stand, auch wenn das Öffnen gemeldet war', async () => {
    renderPage({ answers: [ok(CLOSED_DAY), ok(CLOSED_DAY)] });
    await reopenBecause('Aus Versehen abgeschlossen');

    expect(await screen.findByText(`${DAY} ist inzwischen wieder abgeschlossen.`)).toBeDefined();
    expect(screen.queryByText(`${DAY} ist wieder geöffnet.`)).toBeNull();
  });

  it('zeigt nach dem Öffnen nie den alten Stand, wenn der neue nicht lädt', async () => {
    renderPage({ answers: [ok(CLOSED_DAY), { status: 'failed' }, ok(READY_DAY)] });
    await reopenBecause('Aus Versehen abgeschlossen');

    expect(await screen.findByText(`${DAY} ist wieder geöffnet.`)).toBeDefined();
    expect(screen.queryByRole('heading', { name: `${DAY} ist abgeschlossen` })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Alles beendet' })).toBeDefined();
  });

  it.each<[string, ReopenDayResult, string]>([
    [
      'Geschäftstag vorbei',
      { status: 'day_over' },
      'Der Geschäftstag ist vorbei. Er bleibt abgeschlossen.',
    ],
    ['nicht erlaubt', { status: 'forbidden' }, 'Das darfst du nicht. Nichts wurde geändert.'],
    [
      'sicher abgelehnt',
      { status: 'rejected' },
      'Etwas ist schiefgelaufen. Nichts wurde geändert. Bitte erneut versuchen.',
    ],
    ['unklar', { status: 'unclear' }, 'Unklar, ob das Öffnen angekommen ist.'],
  ])('meldet „%s“ klar und lädt den Tag neu', async (_case, result, text) => {
    renderPage({
      answers: [ok(CLOSED_DAY)],
      reopen: () => Promise.resolve(result),
    });
    await reopenBecause('Es kommen noch Bestellungen');

    expect((await screen.findByText(text)).closest('[role="alert"]')).not.toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('löst eine unklare Antwort auf, sobald der neue Stand den Tag offen zeigt', async () => {
    renderPage({
      answers: [ok(CLOSED_DAY), ok(READY_DAY)],
      reopen: () => Promise.resolve({ status: 'unclear' }),
    });
    await reopenBecause('Aus Versehen abgeschlossen');

    expect(await screen.findByText(`${DAY} ist wieder geöffnet.`)).toBeDefined();
    expect(screen.queryByText(/^Unklar/)).toBeNull();
  });

  // Um 04:00 beginnt ein neuer Geschäftstag: Dass der offen ist, sagt nichts über den alten.
  it('schließt aus dem Stand des nächsten Tags nichts über den alten', async () => {
    renderPage({
      answers: [ok(CLOSED_DAY), ok({ ...READY_DAY, business_date: '2026-10-07' })],
      reopen: () => Promise.resolve({ status: 'unclear' }),
    });
    await reopenBecause('Aus Versehen abgeschlossen');

    expect(await screen.findByText('Unklar, ob das Öffnen angekommen ist.')).toBeDefined();
    expect(screen.queryByText(/ist wieder geöffnet/)).toBeNull();
  });

  it('schickt bei doppeltem Tipp nur ein Öffnen ab', async () => {
    let finish: (() => void) | undefined;
    const { reopenDay } = renderPage({
      answers: [ok(CLOSED_DAY), ok(READY_DAY)],
      reopen: () =>
        new Promise((resolve) => {
          finish = () => resolve(OPENED);
        }),
    });
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Aus Versehen abgeschlossen' }));
    const confirm = confirmIn(sheet);
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(reopenDay).toHaveBeenCalledTimes(1);
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    finish?.();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('verwirft den zweiten Klick eines Doppeltipps, der das Blatt geöffnet hat', async () => {
    const { reopenDay } = renderPage({ answers: [ok(CLOSED_DAY)] });
    const sheet = await openSheet();
    const chip = within(sheet).getByRole('button', { name: 'Aus Versehen abgeschlossen' });
    fireEvent.click(chip, { detail: 1 });
    fireEvent.pointerDown(sheet, { pointerId: 1, pointerType: 'touch', isPrimary: true });
    fireEvent.click(chip, { detail: 2 });

    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(reopenDay).not.toHaveBeenCalled();
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { onSessionExpired } = renderPage({
      answers: [ok(CLOSED_DAY)],
      reopen: () => Promise.resolve({ status: 'session_expired' }),
    });
    await reopenBecause('Aus Versehen abgeschlossen');
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

describe('OwnerClosing: Öffnen ohne Verbindung', () => {
  it.each<[ConnectionStatus, string]>([
    ['offline', 'Öffnen geht erst wieder mit Verbindung.'],
    ['degraded', 'Öffnen geht erst wieder, wenn der Server antwortet.'],
  ])('ist bei „%s“ gesperrt und sagt warum', async (connection, why) => {
    const said = recordLiveTexts();
    renderPage({ answers: [ok(CLOSED_DAY)], connection });
    const button = await reopenButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(whyOf(button)).toBe(why);

    fireEvent.click(button);

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(said().filter((text) => text === why)).toHaveLength(1));
  });

  it('schickt aus dem offenen Blatt nichts, sobald die Verbindung weg ist', async () => {
    const { reopenDay, setConnection } = renderPage({ answers: [ok(CLOSED_DAY)] });
    const sheet = await openSheet();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Aus Versehen abgeschlossen' }));

    setConnection('offline');

    const confirm = confirmIn(sheet);
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(whyOf(confirm)).toBe('Öffnen geht erst wieder mit Verbindung.');
    fireEvent.click(confirm);
    expect(reopenDay).not.toHaveBeenCalled();
  });

  it('nennt am abgeschlossenen Tag nicht das Abschließen als das, was gerade nicht geht', async () => {
    renderPage({ answers: [ok(CLOSED_DAY)], connection: 'offline' });
    await reopenButton();
    expect(document.body.textContent).not.toContain('Abschließen geht erst wieder');
  });
});

describe('OwnerClosing: Hinweis „noch geöffnet“ vor dem Abschließen', () => {
  const HINT = 'Laut Öffnungszeiten ist noch bis 22:00 geöffnet.';

  async function openCloseSheet(day = DAY): Promise<HTMLElement> {
    fireEvent.click(await screen.findByRole('button', { name: `${day} abschließen` }));
    return screen.findByRole('dialog', { name: `${day} abschließen?` });
  }

  function describedText(sheet: HTMLElement): string {
    return (sheet.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
  }

  it('sagt, bis wann noch geöffnet ist, auch dem Vorleser', async () => {
    renderPage({ answers: [ok({ ...READY_DAY, open_until: '22:00' })] });
    const sheet = await openCloseSheet();
    expect(within(sheet).getByText(HINT)).toBeDefined();
    expect(describedText(sheet)).toContain(HINT);
  });

  it('schweigt außerhalb der Öffnungszeiten', async () => {
    renderPage({ answers: [ok({ ...READY_DAY, open_until: null })] });
    const sheet = await openCloseSheet();
    expect(sheet.textContent).not.toContain('Laut Öffnungszeiten');
  });

  it('nennt keine Uhrzeit, die seit dem Laden der Seite vorbei ist', async () => {
    let clock = new Date('2026-10-06T19:45:00.000Z');
    renderPage({ answers: [ok({ ...READY_DAY, open_until: '22:00' })], now: () => clock });
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    // 22:05 in Berlin.
    clock = new Date('2026-10-06T20:05:00.000Z');
    const sheet = await openCloseSheet();
    expect(sheet.textContent).not.toContain('Laut Öffnungszeiten');
  });

  it('rechnet über Mitternacht', async () => {
    let clock = new Date('2026-10-06T21:30:00.000Z');
    renderPage({ answers: [ok({ ...READY_DAY, open_until: '01:00' })], now: () => clock });
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    // 00:30 in Berlin.
    clock = new Date('2026-10-06T22:30:00.000Z');
    const sheet = await openCloseSheet();
    expect(
      within(sheet).getByText('Laut Öffnungszeiten ist noch bis 01:00 geöffnet.'),
    ).toBeDefined();
  });

  it('sagt beim laufenden Tag, dass es einen Rückweg gibt, und behauptet nichts Endgültiges', async () => {
    renderPage({ answers: [ok(READY_DAY)] });
    const sheet = await openCloseSheet();
    expect(sheet.textContent).toContain(
      'Solange der Geschäftstag läuft, kannst du ihn wieder öffnen.',
    );
    expect(sheet.textContent).not.toContain('stehen fest');
  });

  it('sagt beim Vortag, dass es keinen Rückweg gibt', async () => {
    renderPage({ answers: [ok({ ...READY_DAY, is_today: false })] });
    const sheet = await openCloseSheet();
    expect(sheet.textContent).toContain(
      'Ein vergangener Tag lässt sich danach nicht wieder öffnen.',
    );
    expect(sheet.textContent).not.toContain('kannst du ihn wieder öffnen');
  });
});
