import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, OrderDetail } from '@fluvo/schemas';
import {
  describedText,
  findRow,
  NUMBER,
  openDetail,
  press,
  REASON,
  renderApp,
  settle,
  UNACKNOWLEDGED,
} from './App.operator-access.test-support';
import { PRINT_FAILED_TEXT } from './today/print-texts';
import { createTransportSignal } from './connectivity/transport-signal';
import { expectLockedAtPlace } from './owner/operator-access.test-support';
import { fakeHealth } from '../test/health-doubles';
import { historySettled } from '../test/history-settle';

// Handeln im Betreiber-Zugriff (ADR 0075): Was der Server der Sitzung als Befugnis nennt, geht wie beim Personal — ein
// Tipp, genau eine Anfrage, danach genau ein neuer Stand. Weist der Server sie doch ab, steht es sichtbar da; ist der
// Zugriff vorbei, steht „Zugriff beendet“ da. Was keine Befugnis öffnet, bleibt einzeln gesperrt, mit dem Grund am Ort.
// Handeln öffnet keinen Takt und keine Live-Meldung. APIs hereingereicht, erfundene Testdaten.

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

interface Action {
  readonly name: string;
  readonly sends: string;
  readonly order?: Partial<OpenOrderListItem>;
  readonly detail?: Partial<OrderDetail>;
  readonly run: () => Promise<void>;
}

const ACTIONS: readonly Action[] = [
  {
    name: 'weiterschalten',
    sends: 'advance:delivered',
    run: async () => {
      press(await openDetail(), 'Geliefert');
      press(await screen.findByRole('alertdialog'), 'Ja, geliefert');
    },
  },
  {
    name: 'quittieren',
    sends: 'acknowledge',
    order: UNACKNOWLEDGED,
    detail: UNACKNOWLEDGED,
    run: async () => {
      press(await screen.findByRole('region', { name: /^Quittieren/ }), /^Quittieren/);
    },
  },
  {
    name: 'stornieren',
    sends: 'cancel:kunde_abgesagt',
    run: async () => {
      press(await openDetail(), 'Stornieren');
      const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER} stornieren` });
      press(sheet, 'Kunde hat abgesagt');
      press(sheet, 'Stornieren');
    },
  },
  {
    name: 'als nicht zugestellt beenden',
    sends: 'advance:ended_unpaid',
    run: async () => {
      press(await openDetail(), 'Nicht zugestellt');
      const sheet = await screen.findByRole('dialog', { name: /nicht zugestellt/ });
      press(sheet, 'Nicht zustellbar');
      press(sheet, 'Als nicht zugestellt beenden');
    },
  },
  {
    name: 'Notiz ändern',
    sends: 'note',
    run: async () => {
      press(await openDetail(), 'Notiz ändern');
      const sheet = await screen.findByRole('dialog', { name: 'Notiz ändern' });
      fireEvent.change(within(sheet).getByRole('textbox', { name: /Notiz/ }), {
        target: { value: 'Klingel geht nicht (erfunden)' },
      });
      press(sheet, 'Notiz speichern');
    },
  },
  {
    name: 'Zeit ändern',
    sends: 'time',
    run: async () => {
      press(await openDetail(), 'Lieferzeit ändern');
      const sheet = await screen.findByRole('dialog', { name: 'Lieferzeit ändern' });
      fireEvent.click(await within(sheet).findByRole('button', { name: /45 Min/ }));
    },
  },
  {
    name: 'Adresse nachtragen',
    sends: 'address',
    order: { delivery_address_pending: true },
    detail: { delivery_address_pending: true },
    run: async () => {
      press(await openDetail(), 'Adresse nachtragen');
      const sheet = await screen.findByRole('dialog', { name: 'Adresse nachtragen' });
      for (const [name, value] of [
        [/^Straße/, 'Beispielgasse (erfunden)'],
        [/^Hausnummer/, '3'],
      ] as const) {
        fireEvent.change(within(sheet).getByRole('textbox', { name }), { target: { value } });
      }
      press(sheet, 'Adresse speichern');
    },
  },
];

describe('Betreiber-Zugriff: Bestellungen bearbeiten', () => {
  it.each(ACTIONS)('$name: ein Tipp, eine Anfrage, ein neuer Stand', async (action) => {
    const h = renderApp(action);
    await findRow();
    const before = h.reads.open;

    await action.run();

    await waitFor(() => expect(h.sent).toEqual([action.sends]));
    await waitFor(() => expect(h.reads.open).toBe(before + 1));
    await settle();
    expect(h.sent).toEqual([action.sends]);
    expect(h.reads.open).toBe(before + 1);
  });

  it.each(ACTIONS)('$name: eine Ablehnung des Servers steht sichtbar da', async (action) => {
    renderApp({ ...action, answer: 'forbidden' });

    await action.run();

    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .map((alert) => alert.textContent)
          .join(' '),
      ).toContain('Das darfst du nicht.'),
    );
  });

  it.each(ACTIONS)('$name: ist der Zugriff vorbei, steht „Zugriff beendet“ da', async (action) => {
    renderApp({ ...action, answer: 'session_expired' });

    await action.run();

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
  });

  it('sperrt alles, wenn der Server keine Befugnisse nennt, mit dem Grund einmal über der Liste', async () => {
    const h = renderApp({
      permissions: undefined,
      order: UNACKNOWLEDGED,
      detail: UNACKNOWLEDGED,
    });
    await findRow();

    const lane = screen.getByRole('region', { name: /^Quittieren/ });
    const acknowledge = within(lane).getByRole('button', { name: /^Quittieren/ });
    expect(acknowledge.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(acknowledge)).toBe(REASON);
    fireEvent.click(acknowledge);
    const sheet = await openDetail();
    const cancel = within(sheet).getByRole('button', { name: 'Stornieren' });
    expect(cancel.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(cancel)).toBe(REASON);
    fireEvent.click(cancel);

    await settle();
    expect(h.sent).toEqual([]);
    expect(screen.queryByRole('dialog', { name: /stornieren/ })).toBeNull();
  });
});

describe('Betreiber-Zugriff: einzeln Gesperrtes neben Offenem', () => {
  it('öffnet „Ändern“ wie „Stornieren“ daneben, ohne Sperrgrund im Blatt', async () => {
    renderApp();
    const sheet = await openDetail();

    const amend = within(sheet).getByRole('button', { name: 'Ändern' });
    expect(amend.getAttribute('aria-disabled')).toBeNull();
    expect(amend.hasAttribute('aria-describedby')).toBe(false);
    expect(amend.closest('.access-lock')).toBeNull();
    expect(sheet.querySelectorAll('.blocked')).toHaveLength(0);

    fireEvent.click(amend);

    const view = await screen.findByRole('region', { name: `Bestellung ${NUMBER} ändern` });
    // Die Ansicht liegt über der ganzen Seite: Der Hinweisbalken steht auch in ihr und beendet den Zugriff.
    const bar = within(view).getByRole('region', { name: 'Betreiber-Zugriff' });
    expect(bar.closest('[inert]')).toBeNull();
    expect(within(bar).getByRole('button', { name: 'Zugriff beenden' })).toBeTruthy();
  });

  it('sperrt „Ändern“ ohne die Befugnis für Bestellungen; ein Tipp öffnet nichts', async () => {
    renderApp({ permissions: ['receipt'] });
    const sheet = await openDetail();

    const amend = within(sheet).getByRole('button', { name: 'Ändern' });
    expect(amend.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(amend)).toBe(REASON);
    fireEvent.click(amend);

    await settle();
    expect(document.querySelector('.amend')).toBeNull();
  });

  async function openCallback(): Promise<HTMLElement> {
    const calls = await screen.findByRole('region', { name: /^Zurückrufen/ });
    press(calls, /^Ansehen/);
    return screen.findByRole('dialog');
  }

  it('lässt am Rückruf-Zettel „Erledigt“ gesperrt, mit dem Grund am Ort; „In Annahme übernehmen“ ist offen', async () => {
    const h = renderApp({ callback: { draft: { order_type: 'pickup' } } });
    const sheet = await openCallback();

    const resolve = within(sheet).getByRole('button', { name: 'Erledigt' });
    expectLockedAtPlace(resolve);
    fireEvent.click(resolve);
    await settle();
    expect(h.callbacks.resolved).toEqual([]);
    expect(sheet.querySelectorAll('.blocked')).toHaveLength(1);

    const take = within(sheet).getByRole('button', { name: 'In Annahme übernehmen' });
    await waitFor(() => expect(take.getAttribute('aria-disabled')).toBeNull());
    expect(take.closest('.access-lock')).toBeNull();
    fireEvent.click(take);

    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(window.location.pathname).toBe('/neu');
    // „Erledigt“ kann der Betreiber nicht tippen: Der Satz dazu fehlt.
    expect(await screen.findByText(/^Rückruf übernommen\./)).toBeDefined();
    expect(document.body.textContent).not.toContain('auf „Erledigt“ tippen');
    expect(h.callbacks.resolved).toEqual([]);
  });

  it('sperrt am Rückruf-Zettel ohne die Befugnis für Bestellungen beides, mit einem Grund', async () => {
    const h = renderApp({
      permissions: ['receipt'],
      callback: { draft: { order_type: 'pickup' } },
    });
    const sheet = await openCallback();

    for (const name of ['In Annahme übernehmen', 'Erledigt']) {
      const button = within(sheet).getByRole('button', { name });
      expectLockedAtPlace(button);
      fireEvent.click(button);
    }

    await settle();
    expect(sheet.querySelectorAll('.blocked')).toHaveLength(1);
    expect(window.location.pathname).toBe('/');
    expect(h.callbacks.resolved).toEqual([]);
  });
});

describe('Betreiber-Zugriff: Bon und Suche', () => {
  async function openToday(): Promise<HTMLElement> {
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    fireEvent.click(await findRow());
    const sheet = await screen.findByRole('dialog', { name: `Bestellung ${NUMBER}` });
    await within(sheet).findByRole('list', { name: 'Positionen' });
    return sheet;
  }

  it('fordert einen Nachdruck an', async () => {
    const h = renderApp({ path: '/heute' });

    press(await openToday(), 'Fahrer/Kunde drucken');

    await waitFor(() => expect(h.sent).toEqual(['reprint:fahrer_kunde']));
  });

  it('zeigt und sagt eine Ablehnung des Nachdrucks', async () => {
    renderApp({ path: '/heute', answer: 'forbidden' });
    const sheet = await openToday();

    press(sheet, 'Fahrer/Kunde drucken');

    await waitFor(() =>
      expect(sheet.querySelector('.note--error')?.textContent).toContain(PRINT_FAILED_TEXT),
    );
    expect(
      [...sheet.querySelectorAll('[role="status"], [role="alert"]')].map(
        (said) => said.textContent,
      ),
    ).toContain(PRINT_FAILED_TEXT);
  });

  it('führt beim Nachdruck nach dem Ende des Zugriffs zu „Zugriff beendet“', async () => {
    renderApp({ path: '/heute', answer: 'session_expired' });

    press(await openToday(), 'Fahrer/Kunde drucken');

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
  });

  it('sperrt den Nachdruck ohne diese Befugnis, mit dem Grund am Ort', async () => {
    const h = renderApp({ path: '/heute', permissions: ['orders'] });
    const sheet = await openToday();

    const button = within(sheet).getByRole('button', { name: 'Fahrer/Kunde drucken' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(button)).toBe(REASON);
    fireEvent.click(button);

    await settle();
    expect(h.sent).toEqual([]);
  });

  const NOTICE = {
    reprint_notice: {
      reason: 'amount',
      copies: 'both',
      from_total_cents: 2340,
      to_total_cents: 2590,
      notice_seq: 2,
    },
  } as const;

  it.each(['/', '/heute'])(
    'bietet auf %s die Wahl zum geänderten Bon an und schickt sie einmal',
    async (path) => {
      const h = renderApp({ path, detail: NOTICE });
      fireEvent.click(await findRow());

      const dialog = await screen.findByRole('alertdialog');
      press(dialog, /Fahrer.*informiert/);

      await waitFor(() => expect(h.sent).toEqual(['decision:driver_informed']));
      await historySettled();
    },
  );

  it('sucht auf „Heute“ auch nach dem Ende der Rufnummer', async () => {
    const h = renderApp({ path: '/heute' });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    const field = screen.getByRole('searchbox', { name: 'Suchen' });
    expect(field.getAttribute('placeholder')).toContain('Rufnummer');
    expect(screen.queryByText(/Rufnummer nicht durchsucht/)).toBeNull();

    fireEvent.change(field, { target: { value: '23125' } });

    await waitFor(() => expect(h.sent).toEqual(['search:5']));
  });

  it('sagt ohne diese Befugnis am Feld, dass die Rufnummer nicht durchsucht wird, und fragt nichts', async () => {
    const h = renderApp({ path: '/heute', permissions: ['receipt'] });
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });
    const field = screen.getByRole('searchbox', { name: 'Suchen' });

    expect(describedText(field)).toContain(`Rufnummer nicht durchsucht. ${REASON}`);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.change(field, { target: { value: '23125' } });
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });

    expect(h.sent).toEqual([]);
  });
});

describe('Betreiber-Zugriff: Handeln weckt keinen Takt', () => {
  it('fragt nach einer Handlung 20 Minuten lang nichts von selbst', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const h = renderApp();
    await findRow();
    press(await openDetail(), 'Geliefert');
    press(await screen.findByRole('alertdialog'), 'Ja, geliefert');
    await waitFor(() => expect(h.sent).toEqual(['advance:delivered']));
    await settle();
    const before = { ...h.reads, callbacks: h.callbacks.calls() };

    await act(async () => {
      vi.advanceTimersByTime(20 * 60_000);
      await Promise.resolve();
    });

    expect({ ...h.reads, callbacks: h.callbacks.calls() }).toEqual(before);
    expect(localStorage.length).toBe(0);
  });
});

describe('Betreiber-Zugriff: ohne Netz', () => {
  it.each(['/', '/heute'])('nennt auf %s nirgends den Weg auf Papier', async (path) => {
    const health = fakeHealth('reachable');
    renderApp({
      path,
      extra: {
        transport: createTransportSignal(),
        healthApi: health.api,
        connectivityTicker: () => () => undefined,
        outageSayDelayMs: 0,
      },
    });
    await findRow();
    health.set('unreachable');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });

    await screen.findAllByText('Keine Verbindung.');
    expect(document.body.textContent).not.toMatch(/Papier/);
  });

  it('sperrt die Befehle mit dem Ausfall als Grund, ohne Papier', async () => {
    const health = fakeHealth('reachable');
    const h = renderApp({
      extra: {
        transport: createTransportSignal(),
        healthApi: health.api,
        connectivityTicker: () => () => undefined,
        outageSayDelayMs: 0,
      },
    });
    await findRow();
    health.set('unreachable');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await screen.findByRole('group', { name: 'Keine Verbindung.' });

    const advance = screen.getByRole('button', { name: /^Geliefert/ });
    expect(advance.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(advance)).toContain('Statuswechsel gehen gerade nicht');
    const sheet = await openDetail();
    const cancel = within(sheet).getByRole('button', { name: 'Stornieren' });
    expect(describedText(cancel)).toMatch(/^Offline: /);
    expect(describedText(cancel)).not.toMatch(/Papier/);
    fireEvent.click(cancel);

    await settle();
    expect(h.sent).toEqual([]);
  });
});
