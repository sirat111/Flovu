import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiIntakeApi } from '../api/ai-intake';
import type { ConnectionStatus } from '../connectivity/connectivity';
import {
  ACTIVE,
  CLOSED,
  fakeAiIntakeApi,
  NOW,
  OFF,
  ok,
  TZ,
} from '../ai-intake/ai-intake.test-support';
import { OwnerAiIntake } from './OwnerAiIntake';

// Seite „KI und Annahmestopp“ des Inhabers (Prototyp inhaber-ki), nur An/Aus (FA-13, Q15): oben der Zustand als Wort,
// darunter die Wahl „An“/„Aus“. Angezeigt wird nur, was der Server sagt: nach dem Umschalten der neu gelesene Stand,
// nie ein angenommener. Ohne Verbindung oder bei Fehler eine Meldung statt eines falschen Zustands. „Wann nimmt die KI
// ab?“ und „Annahmestopp“ sind noch nicht da. APIs hereingereicht, Uhr fest, erfundene Testdaten.

function renderPage(
  api: AiIntakeApi,
  connection: ConnectionStatus = 'online',
  sessionTime: Date = NOW,
) {
  const onSessionExpired = vi.fn();
  const onShowOverview = vi.fn();
  const page = (current: ConnectionStatus) => (
    <OwnerAiIntake
      api={api}
      connection={current}
      timezone={TZ}
      refreshKey={sessionTime.toISOString()}
      onSessionExpired={onSessionExpired}
      onShowOverview={onShowOverview}
    />
  );
  const view = render(page(connection));
  return {
    onSessionExpired,
    onShowOverview,
    view,
    setConnection: (next: ConnectionStatus) => view.rerender(page(next)),
  };
}

function returnToTab(): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  fireEvent(document, new Event('visibilitychange'));
}

function nowBlock(): HTMLElement {
  return screen.getByRole('region', { name: /^KI / });
}

function choices(): HTMLElement {
  return screen.getByRole('group', { name: 'KI-Annahme' });
}

function choice(name: 'An' | 'Aus'): HTMLElement {
  return within(choices()).getByRole('button', { name: new RegExp(`^${name} `) });
}

// Die Live-Region der Wahl: was nach einem Tipp angesagt und sichtbar gezeigt wird.
function said(): string {
  return within(screen.getByRole('region', { name: 'KI-Annahme' })).getByRole('status').textContent;
}

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

describe('OwnerAiIntake: Zustand', () => {
  it('setzt den Fokus auf die Überschrift und führt zurück zur Übersicht', async () => {
    const { onShowOverview } = renderPage(fakeAiIntakeApi([ok(ACTIVE)]));
    const heading = screen.getByRole('heading', { level: 1, name: 'KI und Annahmestopp' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const back = screen.getByRole('link', { name: 'Übersicht' });
    expect(back.getAttribute('href')).toBe('/inhaber');
    fireEvent.click(back, { button: 0 });
    expect(onShowOverview).toHaveBeenCalledTimes(1);
  });

  it('zeigt „KI an“ mit Ladenschluss und „An“ als gewählt', async () => {
    renderPage(fakeAiIntakeApi([ok(ACTIVE)]));
    await screen.findByText('KI an', { selector: 'b' });
    expect(nowBlock().textContent).toContain('Nimmt Anrufe an · geöffnet bis 22:00');
    expect(choice('An').getAttribute('aria-pressed')).toBe('true');
    expect(choice('Aus').getAttribute('aria-pressed')).toBe('false');
  });

  it('zeigt „KI aus“ und „Aus“ als gewählt', async () => {
    renderPage(fakeAiIntakeApi([ok(OFF)]));
    await screen.findByText('KI aus', { selector: 'b' });
    expect(nowBlock().textContent).toContain('Anrufe gehen ans Personal.');
    expect(choice('Aus').getAttribute('aria-pressed')).toBe('true');
    expect(choice('An').getAttribute('aria-pressed')).toBe('false');
  });

  it('zeigt „KI an, aber geschlossen“ mit der Wiederöffnung in der Zeit des Restaurants', async () => {
    renderPage(fakeAiIntakeApi([ok(CLOSED)]));
    await screen.findByText('KI an, aber geschlossen', { selector: 'b' });
    expect(nowBlock().textContent).toContain('Öffnet wieder heute um 17:00.');
    expect(choice('An').getAttribute('aria-pressed')).toBe('true');
  });

  it('nennt die Regel zur Öffnungszeit', async () => {
    renderPage(fakeAiIntakeApi([ok(ACTIVE)]));
    await screen.findByText('KI an', { selector: 'b' });
    expect(
      screen.getByText('Nur während der Öffnungszeit. Sonst gehen Anrufe ans Personal.'),
    ).toBeDefined();
  });

  it('zeigt „Wann nimmt die KI ab?“ und „Annahmestopp“ als noch nicht da, ohne Knopf', async () => {
    renderPage(fakeAiIntakeApi([ok(ACTIVE)]));
    await screen.findByText('KI an', { selector: 'b' });
    for (const name of ['Wann nimmt die KI ab?', 'Annahmestopp']) {
      const panel = screen.getByRole('region', { name });
      expect(panel.textContent).toContain('Noch nicht da');
      expect(within(panel).queryAllByRole('button')).toHaveLength(0);
    }
  });

  it('zeigt ohne Antwort eine Meldung statt eines Zustands und lädt auf Wunsch neu', async () => {
    const api = fakeAiIntakeApi([{ status: 'failed' }, ok(OFF)]);
    renderPage(api);
    expect(await screen.findByText('Der Stand der KI lädt gerade nicht.')).toBeDefined();
    expect(screen.queryByText('KI an', { selector: 'b' })).toBeNull();
    expect(screen.queryByText('KI aus', { selector: 'b' })).toBeNull();
    expect(
      within(choices())
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-pressed')),
    ).toEqual(['false', 'false']);

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByText('KI aus', { selector: 'b' });
    expect(api.reads).toBe(2);
  });

  it('setzt den Fokus nach „Erneut versuchen“ auf die Überschrift, wenn der Knopf verschwindet', async () => {
    renderPage(fakeAiIntakeApi([{ status: 'failed' }, ok(OFF)]));
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    retry.focus();

    fireEvent.click(retry);

    await screen.findByText('KI aus', { selector: 'b' });
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'KI und Annahmestopp' }),
    );
  });

  it('nimmt für „heute/morgen“ und die Uhrzeit des Stands die Serverzeit der Antwort, nicht die der Sitzung', async () => {
    // Die Sitzung ist von Mittwoch 23:58, die Antwort von Donnerstag 00:03 (Berlin): Die Wiederöffnung um 17:00 ist heute.
    const session = new Date('2026-12-16T22:58:00.000Z');
    const answered = new Date('2026-12-16T23:03:00.000Z');
    const { setConnection } = renderPage(
      fakeAiIntakeApi([ok(CLOSED, answered)]),
      'online',
      session,
    );
    await screen.findByText('KI an, aber geschlossen', { selector: 'b' });
    expect(nowBlock().textContent).toContain('Öffnet wieder heute um 17:00.');

    setConnection('offline');

    expect(screen.getByText(/Angezeigt ist der Stand von 00:03\./)).toBeDefined();
  });

  it('nimmt nach einem späteren Lesen dessen Serverzeit als Stand', async () => {
    const later = new Date(NOW.getTime() + 7 * 60_000);
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(ACTIVE, later)]);
    const { setConnection } = renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    returnToTab();
    await waitFor(() => expect(api.reads).toBe(2));
    setConnection('offline');

    await screen.findByText(/Angezeigt ist der Stand von 11:07\./);
  });

  it('meldet nach dem Verlassen der Seite keine abgelaufene Sitzung mehr', async () => {
    const api = fakeAiIntakeApi([{ status: 'session_expired' }]);
    const release = api.holdNextRead();
    const { onSessionExpired, view } = renderPage(api);
    await waitFor(() => expect(api.reads).toBe(1));

    view.unmount();
    release();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('meldet nach dem Verlassen der Seite keine abgelaufene Sitzung aus einem laufenden Umschalten', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)], [{ status: 'session_expired' }]);
    const { onSessionExpired, view } = renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    const release = api.holdNextSet();
    fireEvent.click(choice('Aus'));
    await waitFor(() => expect(api.sets).toEqual([false]));

    view.unmount();
    release();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('setzt den Fokus nicht um, wenn nach einem gescheiterten „Erneut versuchen“ ein anderes Lesen den Stand bringt', async () => {
    const api = fakeAiIntakeApi([{ status: 'failed' }, { status: 'failed' }, ok(OFF)]);
    renderPage(api);
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(api.reads).toBe(2));
    await waitFor(() => expect(document.activeElement).toBe(retry));
    retry.blur();

    returnToTab();

    await screen.findByText('KI aus', { selector: 'b' });
    expect(document.activeElement).toBe(document.body);
  });

  it('meldet eine abgelaufene Sitzung', async () => {
    const { onSessionExpired } = renderPage(fakeAiIntakeApi([{ status: 'session_expired' }]));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  it('lädt bei Rückkehr in den Tab neu', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(CLOSED)]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    fireEvent(document, new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fireEvent(document, new Event('visibilitychange'));

    await screen.findByText('KI an, aber geschlossen', { selector: 'b' });
    expect(api.reads).toBe(2);
  });
});

describe('OwnerAiIntake: Umschalten', () => {
  it('sendet den Schalter und zeigt danach den neu gelesenen Stand des Servers', async () => {
    const api = fakeAiIntakeApi([ok(OFF), ok(CLOSED)]);
    renderPage(api);
    await screen.findByText('KI aus', { selector: 'b' });

    fireEvent.click(choice('An'));

    // Der Server sagt „geschlossen“: kein angenommenes „KI an“.
    await screen.findByText('KI an, aber geschlossen', { selector: 'b' });
    expect(api.sets).toEqual([true]);
    expect(api.reads).toBe(2);
    expect(choice('An').getAttribute('aria-pressed')).toBe('true');
    expect(said()).toBe('Umgeschaltet: KI an, aber geschlossen.');
  });

  it('zeigt während des Sendens noch den alten Stand und sperrt beide Knöpfe', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF)]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    const release = api.holdNextSet();

    fireEvent.click(choice('Aus'));

    await waitFor(() => expect(choice('Aus').getAttribute('aria-disabled')).toBe('true'));
    expect(choice('An').getAttribute('aria-disabled')).toBe('true');
    expect(choice('Aus').hasAttribute('disabled')).toBe(false);
    expect(choice('An').getAttribute('aria-pressed')).toBe('true');
    expect(nowBlock().textContent).toContain('KI an');
    fireEvent.click(choice('Aus'));
    expect(api.sets).toEqual([false]);
    expect(said()).toBe('Wird gerade umgeschaltet.');

    release();
    await screen.findByText('KI aus', { selector: 'b' });
    expect(choice('Aus').hasAttribute('aria-disabled')).toBe(false);
  });

  it('sagt, wenn sich nichts geändert hat', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)], [{ status: 'ok', changed: false }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    fireEvent.click(choice('Aus'));

    await waitFor(() => expect(said()).toBe('Unverändert: KI an.'));
    expect(api.sets).toEqual([false]);
  });

  it.each([
    [ACTIVE, 'An', 'KI ist schon an.'],
    [OFF, 'Aus', 'KI ist schon aus.'],
  ] as const)(
    'sendet beim Tipp auf die schon gewählte Wahl nichts (%#)',
    async (state, name, text) => {
      const api = fakeAiIntakeApi([ok(state)]);
      renderPage(api);
      await waitFor(() => expect(choice(name).getAttribute('aria-pressed')).toBe('true'));

      fireEvent.click(choice(name));

      expect(said()).toBe(text);
      expect(api.sets).toEqual([]);
    },
  );

  it('zeigt sichtbar am Knopf, dass umgeschaltet wird', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF)]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    const release = api.holdNextSet();

    fireEvent.click(choice('Aus'));

    const progress = await within(choice('Aus')).findByText('Wird umgeschaltet …');
    expect(progress.closest('.visually-hidden')).toBeNull();
    expect(within(choice('An')).queryByText('Wird umgeschaltet …')).toBeNull();
    release();
    await screen.findByText('KI aus', { selector: 'b' });
    expect(within(choice('Aus')).queryByText('Wird umgeschaltet …')).toBeNull();
  });

  it('meldet die Antwort auf das Umschalten auch, wenn ein anderes Lesen das Neu-Lesen überholt', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF), ok(OFF)]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    const releaseRead = api.holdNextRead();

    fireEvent.click(choice('Aus'));
    await waitFor(() => expect(api.reads).toBe(2));
    returnToTab();

    await screen.findByText('KI aus', { selector: 'b' });
    await waitFor(() => expect(said()).toBe('Umgeschaltet: KI aus.'));
    releaseRead();
    await waitFor(() => expect(choice('Aus').hasAttribute('aria-disabled')).toBe(false));
    expect(said()).toBe('Umgeschaltet: KI aus.');
  });

  it('zeigt keinen alten Stand, wenn das überholende Lesen nach dem Umschalten scheitert', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF), { status: 'failed' }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    const releaseRead = api.holdNextRead();

    fireEvent.click(choice('Aus'));
    await waitFor(() => expect(api.reads).toBe(2));
    returnToTab();

    expect(await screen.findByText('Der Stand der KI lädt gerade nicht.')).toBeDefined();
    expect(screen.queryByText('KI an', { selector: 'b' })).toBeNull();
    await waitFor(() => expect(said()).toBe('Umgeschaltet. Der neue Stand lädt gerade nicht.'));
    releaseRead();
    await waitFor(() => expect(choice('Aus').hasAttribute('aria-busy')).toBe(false));
    expect(screen.queryByText('KI an', { selector: 'b' })).toBeNull();
  });

  it('meldet eine abgelaufene Sitzung als Antwort auf das Umschalten, ohne neu zu lesen', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)], [{ status: 'session_expired' }]);
    const { onSessionExpired } = renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    fireEvent.click(choice('Aus'));

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(api.reads).toBe(1);
    expect(said()).toBe('');
    await waitFor(() => expect(choice('Aus').hasAttribute('aria-disabled')).toBe(false));
  });

  it('nimmt ein Lesen bei Rückkehr in den Tab während des Umschaltens nicht als Antwort', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(ACTIVE), ok(OFF)]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    const release = api.holdNextSet();

    fireEvent.click(choice('Aus'));
    returnToTab();
    await waitFor(() => expect(api.reads).toBe(2));
    expect(said()).toBe('');

    release();
    await screen.findByText('KI aus', { selector: 'b' });
    expect(api.reads).toBe(3);
    expect(said()).toBe('Umgeschaltet: KI aus.');
  });

  it('nimmt eine Meldung weg, wenn ein neu gelesener Stand von ihr abweicht', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF)], [{ status: 'forbidden' }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    fireEvent.click(choice('Aus'));
    await waitFor(() => expect(said()).toBe('Umschalten ist mit dieser Anmeldung nicht erlaubt.'));

    returnToTab();

    await screen.findByText('KI aus', { selector: 'b' });
    expect(said()).toBe('');
  });

  it('lässt bei einer Ablehnung den alten Stand stehen und sagt es verständlich', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)], [{ status: 'forbidden' }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    fireEvent.click(choice('Aus'));

    await waitFor(() => expect(said()).toBe('Umschalten ist mit dieser Anmeldung nicht erlaubt.'));
    expect(nowBlock().textContent).toContain('KI an');
    expect(choice('An').getAttribute('aria-pressed')).toBe('true');
    expect(api.reads).toBe(1);
  });

  it('nennt die Wartezeit, wenn der Server bremst', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)], [{ status: 'rate_limited', retryAfterSeconds: 12 }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    fireEvent.click(choice('Aus'));

    await waitFor(() =>
      expect(said()).toBe('Gerade zu viele Änderungen. In 12 Sekunden noch einmal.'),
    );
    expect(nowBlock().textContent).toContain('KI an');
  });

  it('sagt bei unklarem Ausgang ehrlich, dass es unklar ist, und behält den alten Stand mit Uhrzeit', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), { status: 'failed' }], [{ status: 'unclear' }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    fireEvent.click(choice('Aus'));

    await waitFor(() =>
      expect(said()).toBe('Keine Antwort vom Server. Ob umgeschaltet wurde, ist unklar.'),
    );
    expect(api.reads).toBe(2);
    expect(nowBlock().textContent).toContain('KI an');
    expect(screen.getByText(/Angezeigt ist der Stand von 11:00\./)).toBeDefined();
  });

  it('zeigt bei unklarem Ausgang den Stand des Servers, wenn er sich lesen lässt', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF)], [{ status: 'unclear' }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    fireEvent.click(choice('Aus'));

    await screen.findByText('KI aus', { selector: 'b' });
    expect(said()).toBe('Keine sichere Antwort vom Server. Angezeigt ist der Stand des Servers.');
  });

  it('zeigt keinen alten Stand, wenn umgeschaltet wurde, der neue Stand aber nicht kommt', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), { status: 'failed' }]);
    renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });

    fireEvent.click(choice('Aus'));

    expect(await screen.findByText('Der Stand der KI lädt gerade nicht.')).toBeDefined();
    expect(screen.queryByText('KI an', { selector: 'b' })).toBeNull();
    expect(said()).toBe('Umgeschaltet. Der neue Stand lädt gerade nicht.');
  });

  it('schaltet aus, auch wenn der Stand nicht lädt; „An“ bleibt gesperrt und sagt warum', async () => {
    const api = fakeAiIntakeApi([{ status: 'failed' }, ok(OFF)]);
    renderPage(api);
    await screen.findByText('Der Stand der KI lädt gerade nicht.');
    expect(screen.getByText(/Ausschalten geht trotzdem\./)).toBeDefined();

    expect(choice('Aus').hasAttribute('aria-disabled')).toBe(false);
    expect(choice('Aus').textContent).not.toContain('Gesperrt');
    expect(choice('An').getAttribute('aria-disabled')).toBe('true');
    expect(choice('An').textContent).toContain('Der Stand der KI ist noch nicht geladen.');
    fireEvent.click(choice('An'));
    expect(api.sets).toEqual([]);
    expect(said()).toBe('Der Stand der KI ist noch nicht geladen.');

    fireEvent.click(choice('Aus'));

    await screen.findByText('KI aus', { selector: 'b' });
    expect(api.sets).toEqual([false]);
    expect(said()).toBe('Umgeschaltet: KI aus.');
  });

  it('schaltet weiter aus, wenn der Stand nach dem Umschalten nicht neu lädt', async () => {
    const api = fakeAiIntakeApi(
      [ok(OFF), { status: 'failed' }, ok(OFF)],
      [
        { status: 'ok', changed: true },
        { status: 'ok', changed: true },
      ],
    );
    renderPage(api);
    await screen.findByText('KI aus', { selector: 'b' });
    fireEvent.click(choice('An'));
    await screen.findByText('Der Stand der KI lädt gerade nicht.');
    await waitFor(() => expect(choice('Aus').hasAttribute('aria-busy')).toBe(false));

    expect(choice('Aus').hasAttribute('aria-disabled')).toBe(false);
    expect(choice('An').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(choice('Aus'));

    await screen.findByText('KI aus', { selector: 'b' });
    expect(api.sets).toEqual([true, false]);
  });

  it('sperrt „Aus“ auch ohne Stand, solange keine Verbindung da ist', async () => {
    const api = fakeAiIntakeApi([{ status: 'failed' }]);
    renderPage(api, 'offline');
    await screen.findByText('Der Stand der KI lädt gerade nicht.');

    expect(choice('Aus').getAttribute('aria-disabled')).toBe('true');
    expect(choice('Aus').textContent).toContain(
      'Keine Verbindung: Umschalten geht erst wieder mit Verbindung.',
    );
    fireEvent.click(choice('Aus'));
    expect(api.sets).toEqual([]);
  });

  it('sagt ohne Stand je Ursache, wann er kommt', async () => {
    const { setConnection } = renderPage(fakeAiIntakeApi([{ status: 'failed' }]), 'offline');
    await screen.findByText('Der Stand der KI lädt gerade nicht.');
    expect(screen.getByText('Er kommt, sobald wieder Verbindung da ist.')).toBeDefined();

    setConnection('degraded');
    expect(
      await screen.findByText(
        'Der Server ist gestört. Der Stand kommt, sobald er wieder antwortet.',
      ),
    ).toBeDefined();
    expect(screen.queryByText(/sobald wieder Verbindung da ist/)).toBeNull();
  });

  it('sendet ohne Verbindung nichts, sagt warum und zeigt den alten Stand als nicht frisch', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)]);
    const { setConnection } = renderPage(api);
    await screen.findByText('KI an', { selector: 'b' });
    setConnection('offline');

    expect(choice('Aus').getAttribute('aria-disabled')).toBe('true');
    expect(choice('Aus').textContent).toContain(
      'Keine Verbindung: Umschalten geht erst wieder mit Verbindung.',
    );
    fireEvent.click(choice('Aus'));
    expect(api.sets).toEqual([]);
    expect(said()).toBe('Keine Verbindung: Umschalten geht erst wieder mit Verbindung.');
    expect(screen.getByText(/Angezeigt ist der Stand von 11:00\./)).toBeDefined();
  });
});
