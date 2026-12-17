import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OrderingMenu, SessionInfo } from '@fluvo/schemas';
import type { AiIntakeApi } from './api/ai-intake';
import type { NewOrderApi } from './api/new-order';
import type { DayOrdersApi, OrdersApi } from './api/orders';
import type { ConnectionStatus } from './connectivity/connectivity';
import { ACTIVE, CLOSED, fakeAiIntakeApi, OFF, ok } from './ai-intake/ai-intake.test-support';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { Shell, type ShellProps } from './Shell';

// Schalter der KI-Annahme in der Annahme (FA-13: Annahme darf schalten): ein ruhiger Status im Kopf mit Wort und
// Symbol, der eine kleine Fläche mit „An“/„Aus“ auf- und zuklappt. Angezeigt wird nur der Stand des Servers, auch
// nach dem Umschalten. Erfundene Testdaten.

const BUSINESS_DAY = '2026-12-17';

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-12-17T09:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a236',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: BUSINESS_DAY,
  server_time: '2026-12-17T10:00:00.000Z',
};

const ordersApi: OrdersApi = {
  listOrders: (view) =>
    Promise.resolve(
      view === 'open'
        ? {
            status: 'ok',
            view,
            list: {
              orders: [],
              incomplete: [],
              server_time: SESSION.server_time,
              preorder_highlight_minutes: 30,
              truncated: false,
            },
          }
        : { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } },
    ),
  advanceOrder: () => Promise.resolve({ status: 'error' }),
  cancelOrder: () => Promise.resolve({ status: 'error' }),
  acknowledgeOrder: () => Promise.resolve({ status: 'error' }),
  completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  getOrderDetail: () => Promise.resolve({ status: 'not_found' }),
};

const dayOrdersApi: DayOrdersApi = {
  listDayOrders: () =>
    Promise.resolve({
      status: 'ok',
      list: { orders: [], incomplete: [], truncated: false, business_date: BUSINESS_DAY },
    }),
};

const MENU: OrderingMenu = { incomplete: [], categories: [] };

const newOrderApi: NewOrderApi = {
  getMenu: () => Promise.resolve({ status: 'ok', menu: MENU }),
  getDeliveryPlaces: () => Promise.resolve({ status: 'ok', places: [], incompleteCount: 0 }),
  searchMenu: () => Promise.resolve({ status: 'ok', suggestions: [] }),
  searchStreets: () => Promise.resolve({ status: 'ok', suggestions: [] }),
  previewOrder: () => Promise.resolve({ status: 'network' }),
  createOrder: () => Promise.resolve({ status: 'unclear' }),
  getOrderDetail: () => Promise.resolve({ status: 'not_found' }),
};

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

function renderShell(aiIntakeApi?: AiIntakeApi) {
  const props = {
    session: SESSION,
    ordersApi,
    dayOrdersApi,
    newOrderApi,
    ...(aiIntakeApi === undefined ? {} : { aiIntakeApi }),
    onSwitchPerson: () => undefined,
    onSessionExpired: () => undefined,
  };
  const view = render(<ShellWithDrafts {...props} />);
  return {
    rerender(extra: { readonly session?: SessionInfo; readonly connection?: ConnectionStatus }) {
      view.rerender(<ShellWithDrafts {...props} {...extra} />);
    },
  };
}

function header(): HTMLElement {
  return screen.getByRole('banner');
}

// Der Status heißt „KI-Annahme: “ plus sein sichtbares Wort.
async function findChip(shown: string): Promise<HTMLElement> {
  return within(header()).findByRole('button', { name: `KI-Annahme: ${shown}` });
}

function panel(): HTMLElement {
  return screen.getByRole('region', { name: 'KI-Annahme' });
}

function choice(name: 'An' | 'Aus'): HTMLElement {
  return within(panel()).getByRole('button', { name: new RegExp(`^${name} `) });
}

function panelTitle(): HTMLElement {
  return within(panel()).getByText('KI-Annahme');
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  resetSheetHistoryState();
});

describe('Shell: KI-Annahme im Kopf', () => {
  it('zeigt ohne Zugang keinen Status', async () => {
    renderShell();
    await screen.findByRole('heading', { level: 1, name: 'Offene Bestellungen' });
    expect(within(header()).queryByRole('button', { name: /^KI/ })).toBeNull();
  });

  it.each([
    [ACTIVE, 'KI an'],
    [OFF, 'KI aus'],
    [CLOSED, 'KI an · geschlossen'],
  ] as const)(
    'zeigt den Zustand als Wort mit Symbol, nicht nur als Farbe (%#)',
    async (state, name) => {
      renderShell(fakeAiIntakeApi([ok(state)]));
      const chip = await findChip(name);
      expect(chip.querySelector('svg')).not.toBeNull();
      // Der sichtbare Text steht im Namen (WCAG 2.5.3).
      expect(chip.textContent).toContain(name);
      expect(chip.getAttribute('aria-expanded')).toBe('false');
    },
  );

  it('sagt, wenn der Stand nicht lädt, statt einen Zustand zu zeigen', async () => {
    renderShell(fakeAiIntakeApi([{ status: 'failed' }]));
    const chip = await findChip('KI: Stand unklar');
    fireEvent.click(chip);
    expect(panel().textContent).toContain('Der Stand der KI lädt gerade nicht.');
    expect(
      within(panel())
        .getAllByRole('button', { name: /^(An|Aus) / })
        .map((b) => b.getAttribute('aria-pressed')),
    ).toEqual(['false', 'false']);
  });

  it('schaltet aus, auch wenn der Stand nicht lädt; „An“ bleibt gesperrt und sagt warum', async () => {
    const api = fakeAiIntakeApi([{ status: 'failed' }, ok(OFF)]);
    renderShell(api);
    fireEvent.click(await findChip('KI: Stand unklar'));
    expect(panel().textContent).toContain('Ausschalten geht trotzdem.');

    expect(choice('Aus').hasAttribute('aria-disabled')).toBe(false);
    expect(choice('An').getAttribute('aria-disabled')).toBe('true');
    expect(choice('An').textContent).toContain('Der Stand der KI ist noch nicht geladen.');
    fireEvent.click(choice('An'));
    expect(api.sets).toEqual([]);

    fireEvent.click(choice('Aus'));

    await findChip('KI aus');
    expect(api.sets).toEqual([false]);
    expect(within(panel()).getByRole('status').textContent).toBe('Umgeschaltet: KI aus.');
  });

  it('schaltet weiter aus, wenn der Stand nach dem Umschalten nicht neu lädt', async () => {
    const api = fakeAiIntakeApi(
      [ok(OFF), { status: 'failed' }, ok(OFF)],
      [
        { status: 'ok', changed: true },
        { status: 'ok', changed: true },
      ],
    );
    renderShell(api);
    fireEvent.click(await findChip('KI aus'));
    fireEvent.click(choice('An'));
    await findChip('KI: Stand unklar');
    await waitFor(() => expect(choice('Aus').hasAttribute('aria-busy')).toBe(false));

    expect(choice('An').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(choice('Aus'));

    await findChip('KI aus');
    expect(api.sets).toEqual([true, false]);
  });

  it('klappt die Wahl auf, schaltet aus und zeigt danach den Stand des Servers', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(OFF)]);
    renderShell(api);
    const chip = await findChip('KI an');

    fireEvent.click(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(panel().id).toBe(chip.getAttribute('aria-controls'));
    expect(panel().textContent).toContain('Nimmt Anrufe an · geöffnet bis 22:00');
    expect(choice('An').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(choice('Aus'));

    expect(await findChip('KI aus')).toBe(chip);
    expect(api.sets).toEqual([false]);
    expect(api.reads).toBe(2);
    expect(choice('Aus').getAttribute('aria-pressed')).toBe('true');
    expect(within(panel()).getByRole('status').textContent).toBe('Umgeschaltet: KI aus.');
  });

  it('schaltet ein und zeigt „geschlossen“, wenn der Server das sagt', async () => {
    const api = fakeAiIntakeApi([ok(OFF), ok(CLOSED)]);
    renderShell(api);
    fireEvent.click(await findChip('KI aus'));

    fireEvent.click(choice('An'));

    await findChip('KI an · geschlossen');
    expect(api.sets).toEqual([true]);
    expect(panel().textContent).toContain('Öffnet wieder heute um 17:00.');
  });

  it('nimmt für „heute/morgen“ die Serverzeit der Antwort, nicht die der Sitzung', async () => {
    // Die Sitzung ist von Mittwoch 23:58, die Antwort von Donnerstag 00:03 (Berlin): Die Wiederöffnung um 17:00 ist heute.
    const shown = renderShell(fakeAiIntakeApi([ok(CLOSED, new Date('2026-12-16T23:03:00.000Z'))]));
    shown.rerender({ session: { ...SESSION, server_time: '2026-12-16T22:58:00.000Z' } });
    fireEvent.click(await findChip('KI an · geschlossen'));

    expect(panel().textContent).toContain('Öffnet wieder heute um 17:00.');
  });

  it('lässt bei einem Fehler den alten Stand stehen und sagt es', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)], [{ status: 'forbidden' }]);
    renderShell(api);
    fireEvent.click(await findChip('KI an'));

    fireEvent.click(choice('Aus'));

    await waitFor(() =>
      expect(within(panel()).getByRole('status').textContent).toBe(
        'Umschalten ist mit dieser Anmeldung nicht erlaubt.',
      ),
    );
    expect(within(header()).getByRole('button', { name: 'KI-Annahme: KI an' })).toBeDefined();
  });

  it('sendet ohne Verbindung nichts und nennt den Grund', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE)]);
    const shown = renderShell(api);
    fireEvent.click(await findChip('KI an'));
    shown.rerender({ connection: 'offline' });

    fireEvent.click(choice('Aus'));

    expect(api.sets).toEqual([]);
    expect(within(panel()).getByRole('status').textContent).toBe(
      'Keine Verbindung: Umschalten geht erst wieder mit Verbindung.',
    );
  });

  it('schließt mit Escape und mit „Schließen“, der Fokus geht zurück auf den Status', async () => {
    renderShell(fakeAiIntakeApi([ok(ACTIVE)]));
    const chip = await findChip('KI an');

    fireEvent.click(chip);
    fireEvent.keyDown(choice('Aus'), { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'KI-Annahme' })).toBeNull();
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(chip);

    fireEvent.click(chip);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByRole('region', { name: 'KI-Annahme' })).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it('liest den Stand neu, wenn die Sitzung aufgefrischt wird', async () => {
    const api = fakeAiIntakeApi([ok(ACTIVE), ok(CLOSED)]);
    const shown = renderShell(api);
    await findChip('KI an');

    shown.rerender({ session: { ...SESSION, server_time: '2026-12-17T10:05:00.000Z' } });

    await findChip('KI an · geschlossen');
    expect(api.reads).toBe(2);
  });
  it('setzt beim Aufklappen den Fokus auf den Namen der Fläche', async () => {
    renderShell(fakeAiIntakeApi([ok(ACTIVE)]));
    fireEvent.click(await findChip('KI an'));

    expect(document.activeElement).toBe(panelTitle());
  });

  it('führt keine Überschrift vor der Überschrift der Seite ein, Fläche und Wahl bleiben benannt', async () => {
    renderShell(fakeAiIntakeApi([ok(ACTIVE)]));
    fireEvent.click(await findChip('KI an'));

    expect(within(panel()).queryAllByRole('heading')).toHaveLength(0);
    expect(within(panel()).getByRole('group', { name: 'KI-Annahme' })).toBeDefined();
  });

  it('klappt die Wahl beim Wechsel der Ansicht zu', async () => {
    renderShell(fakeAiIntakeApi([ok(ACTIVE)]));
    fireEvent.click(await findChip('KI an'));

    fireEvent.click(within(header()).getByRole('button', { name: 'Abholung' }));
    await screen.findByRole('button', { name: 'Übersicht' });
    fireEvent.click(screen.getByRole('button', { name: 'Übersicht' }));

    const chip = await findChip('KI an');
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'KI-Annahme' })).toBeNull();
  });

  it('setzt den Fokus nach „Erneut versuchen“ auf den Namen der Fläche; Escape schließt weiter', async () => {
    renderShell(fakeAiIntakeApi([{ status: 'failed' }, ok(ACTIVE)]));
    fireEvent.click(await findChip('KI: Stand unklar'));
    const retry = within(panel()).getByRole('button', { name: 'Erneut versuchen' });
    retry.focus();

    fireEvent.click(retry);

    const chip = await findChip('KI an');
    expect(document.activeElement).toBe(panelTitle());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'KI-Annahme' })).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it('nimmt eine Meldung mit dem Zuklappen weg', async () => {
    renderShell(fakeAiIntakeApi([ok(ACTIVE)], [{ status: 'forbidden' }]));
    const chip = await findChip('KI an');
    fireEvent.click(chip);
    fireEvent.click(choice('Aus'));
    await waitFor(() =>
      expect(within(panel()).getByRole('status').textContent).toBe(
        'Umschalten ist mit dieser Anmeldung nicht erlaubt.',
      ),
    );

    fireEvent.click(within(panel()).getByRole('button', { name: 'Schließen' }));
    fireEvent.click(chip);

    expect(within(panel()).getByRole('status').textContent).toBe('');
  });
});
