import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OperatorSessionInfo } from '@fluvo/schemas';
import {
  findRow,
  openDetail,
  OPERATOR,
  press,
  renderApp,
  settle,
  STEP_1,
  type Harness,
} from './App.operator-access.test-support';
import type { AppProps } from './App';
import { emptyOrdersApi } from './area/area.test-support';
import type { AccessEndTimer } from './operator/use-operator-access';
import type { LoadOwnerShell } from './owner/OwnerArea';
import { OwnerPages } from './owner/OwnerPages';
import { menuServer, type Answer } from './owner/owner-menu-server.test-support';
import { pathForOwnerView } from './view-url';

// Das späteste Ende des Betreiber-Zugriffs (ADR 0075): Fünf Minuten vorher sagt die App es an, einmal und auch über
// einem offenen Blatt. Danach nennt die Endseite, was dabei verloren ging, und führt mit einem Link zurück in den
// Betreiber-Bereich; von selbst verlässt sie die Seite nicht. Die Uhr stellt der Test. Erfundene Testdaten.

const RETURN_URL = `https://betreiber.example.test/kunden/${OPERATOR.tenant_id}`;
const SESSION: OperatorSessionInfo = { ...OPERATOR, operator_return_url: RETURN_URL };
const OTHER_TENANT = '0d0d0d0d-0000-4000-8000-00000000a095';
// Ein späterer Zugriff auf ein anderes Restaurant.
const OTHER: OperatorSessionInfo = {
  ...OPERATOR,
  tenant_id: OTHER_TENANT,
  restaurant: { name: 'Zweites Lokal (erfunden)' },
  access_started_at: '2026-10-06T10:20:00.000Z',
  server_time: '2026-10-06T10:20:00.000Z',
  access_ends_at: '2026-10-06T11:20:00.000Z',
  operator_return_url: `https://betreiber.example.test/kunden/${OTHER_TENANT}`,
};
const RETURN_LINK = { name: 'Zur Seite des Betriebs im Betreiber-Bereich' } as const;
const SOON = /endet in höchstens 5 Minuten, um 13:00/;
const DISCARDED = 'Eine offene Eingabe wurde verworfen.';
const MINUTE = 60_000;

interface Clock {
  readonly timer: AccessEndTimer;
  readonly delays: () => number[];
  // Löst den laufenden Zeitgeber mit dieser Wartezeit aus.
  readonly fire: (delayMs: number) => Promise<void>;
}

function handClock(): Clock {
  const timers: { readonly delayMs: number; readonly onEnd: () => void; cancelled: boolean }[] = [];
  const running = () => timers.filter((timer) => !timer.cancelled);
  return {
    timer: (delayMs, onEnd) => {
      const timer = { delayMs, onEnd, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    delays: () => running().map((timer) => timer.delayMs),
    fire: async (delayMs) => {
      const found = running().find((timer) => timer.delayMs === delayMs);
      if (found === undefined) throw new Error(`Kein Zeitgeber über ${delayMs} ms`);
      await act(async () => found.onEnd());
    },
  };
}

interface Shown {
  readonly h: Harness;
  readonly clock: Clock;
  readonly leaves: string[];
}

async function show(
  session: OperatorSessionInfo = SESSION,
  extra: Partial<AppProps> = {},
): Promise<Shown> {
  const clock = handClock();
  const leaves: string[] = [];
  let reads = 0;
  const h = renderApp({
    extra: {
      accessEndTimer: clock.timer,
      leaveTo: (url) => leaves.push(url),
      ...extra,
      api: {
        getSession: async () => {
          reads += 1;
          return reads === 1 ? { status: 'ok', session } : h.session;
        },
        listPeople: async () => ({ status: 'ok', people: [] }),
        login: async () => ({ status: 'invalid' }),
        logout: async () => ({ status: 'ok' }),
      },
    },
  });
  h.session = { status: 'ok', session };
  await findRow();
  return { h, clock, leaves };
}

async function returnToTab(): Promise<void> {
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await settle();
}

async function expire({ h, clock }: Pick<Shown, 'h' | 'clock'>, delayMs = 55 * MINUTE) {
  h.session = { status: 'unauthenticated' };
  await clock.fire(delayMs);
  await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
}

const banner = () => screen.getByRole('region', { name: 'Betreiber-Zugriff' });
const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent ?? '');
const mainText = () => screen.getByRole('main').textContent ?? '';

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  document.title = 'flovu';
});

describe('Betreiber-Zugriff: Ansage vor dem spätesten Ende', () => {
  it('sagt fünf Minuten vorher im Balken und als Meldung, wann Schluss ist und was dann verloren geht', async () => {
    const { h, clock } = await show();
    expect(banner().textContent).toContain('Der Zugriff endet spätestens 13:00.');
    expect(banner().textContent).not.toMatch(SOON);
    const reads = { ...h.reads };
    // Vom Stand des Servers (10:05 UTC) bis fünf Minuten vor dem spätesten Ende (11:00 UTC).
    expect(clock.delays()).toEqual([50 * MINUTE, 55 * MINUTE]);

    await clock.fire(50 * MINUTE);

    expect(banner().textContent).toMatch(SOON);
    expect(banner().textContent).toContain('Offene Eingaben jetzt abschließen');
    expect(alerts().filter((text) => SOON.test(text))).toHaveLength(1);
    // Die Ansage fragt den Server nichts und führt nirgendwohin.
    expect(h.reads).toEqual(reads);
    expect(h.sent).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'Zugriff beendet' })).toBeNull();
  });

  // Hinter einem Blatt ist die Seite samt Balken `inert`: Dort hörte und sähe sie niemand.
  it('meldet es auch über einem offenen Blatt', async () => {
    const { clock } = await show();
    await openDetail();

    await clock.fire(50 * MINUTE);

    expect(banner().closest('[inert]')).not.toBeNull();
    const said = screen.getAllByRole('alert').filter((node) => SOON.test(node.textContent ?? ''));
    expect(said).toHaveLength(1);
    // Im Blatt selbst: Neben einem modalen Dialog hört ein Vorleser womöglich nichts, und eine Meldung über dem Blatt
    // verdeckte dessen Kopf.
    const sheet = said[0]?.closest<HTMLElement>('[role="dialog"]') ?? null;
    expect(sheet).not.toBeNull();
    expect(document.querySelector('.toast')).toBeNull();
    // Zu sehen bleibt es, solange das Blatt den Balken verdeckt.
    expect(sheet?.querySelector('.sheet-live')?.textContent).toMatch(SOON);
  });

  it('zeigt es auch in einem Blatt, das danach aufgeht, sagt es dort aber nicht noch einmal', async () => {
    const { clock } = await show();
    await clock.fire(50 * MINUTE);
    expect(document.querySelector('.toast')?.textContent).toMatch(SOON);

    await openDetail();

    expect(document.querySelector('[role="dialog"] .sheet-live')?.textContent).toMatch(SOON);
    expect(document.querySelector('.toast')).toBeNull();
    expect(alerts().filter((text) => SOON.test(text))).toEqual([]);
  });

  it('sagt es gleich, wenn beim Öffnen weniger als fünf Minuten bleiben', async () => {
    const { clock } = await show({ ...SESSION, server_time: '2026-10-06T10:57:00.000Z' });

    expect(banner().textContent).toMatch(SOON);
    expect(alerts().filter((text) => SOON.test(text))).toHaveLength(1);
    expect(clock.delays()).toEqual([3 * MINUTE]);
  });

  it('sagt es mit einer aufgefrischten Sitzung nicht noch einmal, der Balken bleibt dabei', async () => {
    const { h, clock } = await show();
    await clock.fire(50 * MINUTE);
    const first = screen.getAllByRole('alert').find((node) => SOON.test(node.textContent ?? ''));
    h.session = {
      status: 'ok',
      session: { ...SESSION, server_time: '2026-10-06T10:56:00.000Z' },
    };

    await returnToTab();

    await waitFor(() => expect(clock.delays()).toEqual([4 * MINUTE]));
    expect(banner().textContent).toMatch(SOON);
    expect(
      screen.getAllByRole('alert').filter((node) => SOON.test(node.textContent ?? '')),
    ).toEqual([first]);
  });

  it('beginnt mit einem neuen Zugriff von vorn', async () => {
    const { h, clock } = await show();
    await clock.fire(50 * MINUTE);
    h.session = {
      status: 'ok',
      session: {
        ...SESSION,
        access_started_at: '2026-10-06T10:56:00.000Z',
        server_time: '2026-10-06T10:56:00.000Z',
        access_ends_at: '2026-10-06T11:56:00.000Z',
      },
    };

    await returnToTab();
    await findRow();

    await waitFor(() => expect(clock.delays()).toEqual([55 * MINUTE, 60 * MINUTE]));
    expect(banner().textContent).not.toMatch(SOON);
    expect(alerts().filter((text) => SOON.test(text))).toEqual([]);
  });
});

describe('Betreiber-Zugriff: Endseite nach dem Ablauf', () => {
  it('führt mit einem Link zurück in den Betreiber-Bereich, aber nicht von selbst', async () => {
    const shown = await show();

    await expire(shown);

    expect(screen.getByRole('link', RETURN_LINK).getAttribute('href')).toBe(RETURN_URL);
    expect(mainText()).toContain('Der Betreiber-Zugriff ist abgelaufen');
    expect(mainText()).not.toContain('Es geht zurück');
    expect(mainText()).not.toContain(DISCARDED);
    await settle();
    expect(shown.leaves).toEqual([]);
    expect(window.location.pathname).toBe('/zugriff/abgelaufen');
  });

  it.each([
    ['mit fremdem Pfad', 'https://fremd.example.test/x'],
    ['eines anderen Restaurants', `https://betreiber.example.test/kunden/${OTHER.tenant_id}`],
  ])('nennt für eine Adresse %s keinen Link', async (_label, url) => {
    const shown = await show({ ...SESSION, operator_return_url: url });

    await expire(shown);

    expect(screen.queryByRole('link')).toBeNull();
  });

  it('führt nach dem Wechsel zu einem anderen Restaurant zu diesem', async () => {
    const shown = await show();
    shown.h.session = { status: 'ok', session: OTHER };
    await returnToTab();
    await waitFor(() => expect(banner().textContent).toContain('Zweites Lokal'));

    await expire(shown, 60 * MINUTE);

    expect(screen.getByRole('link', RETURN_LINK).getAttribute('href')).toBe(
      OTHER.operator_return_url,
    );
  });

  it('zeigt nach „Zurück“ aus dem Zwischenspeicher keinen Link mehr, der Satz zur Eingabe bleibt', async () => {
    const shown = await show();
    await typeNote();
    await expire(shown);

    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });

    expect(screen.queryByRole('link')).toBeNull();
    expect(mainText()).toContain(DISCARDED);
  });
});

// Eine Eingabe in „Neue Bestellung“; angelegt ist sie noch nicht.
async function typeNewOrder(): Promise<void> {
  const group = screen.getByRole('group', { name: 'Neue Bestellung' });
  fireEvent.click(within(group).getByRole('button', { name: /Mitnehmen/ }));
  fireEvent.click(await screen.findByRole('button', { name: /^23 Pizza Funghi/ }));
  await screen.findByRole('list', { name: 'Positionen' });
}

async function chooseCancelReason(): Promise<void> {
  press(await openDetail(), 'Stornieren');
  const sheet = await screen.findByRole('dialog', { name: /stornieren/i });
  press(sheet, 'Sonstiges');
}

async function typeNote(): Promise<void> {
  press(await openDetail(), 'Notiz ändern');
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Hintereingang' } });
}

async function changeOrder(): Promise<void> {
  press(await openDetail(), 'Ändern');
  fireEvent.click(await screen.findByRole('button', { name: /^23 Pizza Funghi/ }));
}

describe('Betreiber-Zugriff: Was mit dem Ablauf verloren ging', () => {
  // Das Blatt der Bestellung steht verdeckt darunter; dort hörte es niemand.
  it('sagt das nahe Ende auch in „Bestellung ändern“', async () => {
    const { clock } = await show();
    await changeOrder();

    await clock.fire(50 * MINUTE);

    const said = screen
      .getAllByRole('alert', { hidden: true })
      .filter((node) => SOON.test(node.textContent ?? ''));
    expect(said).toHaveLength(1);
    expect(said[0]?.closest('[inert], [hidden]')).toBeNull();
  });

  it.each<[string, () => Promise<void>]>([
    ['eine neue Bestellung', typeNewOrder],
    ['ein gewählter Stornogrund', chooseCancelReason],
    ['eine getippte Notiz', typeNote],
    ['eine geänderte Bestellung', changeOrder],
  ])('sagt die Endseite für %s', async (_label, type) => {
    const shown = await show();
    await type();

    await expire(shown);

    expect(mainText()).toContain(DISCARDED);
    // Der Fokus liegt auf der Überschrift; ihre Beschreibung liest den Satz mit vor.
    const heading = screen.getByRole('heading', { level: 1 });
    expect(document.activeElement).toBe(heading);
    const said = (heading.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '');
    expect(said.join(' ')).toContain(DISCARDED);
    // Eine abgeschickte ohne Antwort kann trotzdem gespeichert sein.
    expect(said.join(' ')).toContain(
      'War sie schon abgeschickt, im Betrieb nachsehen, ob sie gespeichert ist.',
    );
    expect(screen.getByRole('link', RETURN_LINK)).toBeDefined();
  });

  it.each<[string, () => Promise<unknown>]>([
    ['nur eine Bestellung offen steht', openDetail],
    ['ein Blatt ohne Eingabe offen steht', async () => press(await openDetail(), 'Notiz ändern')],
  ])('sagt nichts davon, wenn %s', async (_label, open) => {
    const shown = await show();
    await open();

    await expire(shown);

    expect(mainText()).not.toContain(DISCARDED);
  });

  it('sagt es auch nach „Zugriff beenden“', async () => {
    const { leaves } = await show();
    await typeNewOrder();

    fireEvent.click(within(banner()).getByRole('button', { name: 'Zugriff beenden' }));

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(mainText()).toContain(DISCARDED);
    await waitFor(() => expect(leaves).toEqual([RETURN_URL]));
  });
});

const loadOwnerShell: LoadOwnerShell = () => Promise.resolve({ default: OwnerPages });

describe('Betreiber-Zugriff: Eingaben im Inhaber-Bereich', () => {
  async function openCategories(answer: Answer) {
    window.history.replaceState(null, '', pathForOwnerView('menu'));
    const server = menuServer({ answer });
    const clock = handClock();
    const h = renderApp({
      path: pathForOwnerView('menu'),
      permissions: [...STEP_1, 'menu'],
      extra: {
        accessEndTimer: clock.timer,
        ordersApi: emptyOrdersApi,
        ownerMenuApi: server.api,
        loadOwnerShell,
      },
    });
    await screen.findByRole('heading', { level: 1, name: 'Speisekarte' });
    fireEvent.click(await screen.findByRole('button', { name: 'Kategorien' }));
    const sheet = await screen.findByRole('dialog', { name: 'Kategorien' });
    return { h, clock, server, sheet };
  }

  it('sagt das nahe Ende im Blatt selbst, einmal, und zeigt es dort weiter', async () => {
    const { clock, sheet } = await openCategories('ok');

    await clock.fire(50 * MINUTE);

    const said = screen.getAllByRole('alert').filter((node) => SOON.test(node.textContent ?? ''));
    expect(said).toHaveLength(1);
    expect(sheet.contains(said[0] ?? null)).toBe(true);
    expect(sheet.querySelectorAll('.sheet-live')).toHaveLength(1);
    expect(sheet.querySelector('.sheet-live')?.textContent).toMatch(SOON);
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('nennt nach dem Ablauf einen getippten Namen, ein leeres Blatt nicht', async () => {
    const { h, clock, sheet } = await openCategories('ok');
    fireEvent.change(within(sheet).getByRole('textbox', { name: /Neue Kategorie/ }), {
      target: { value: 'Desserts (erfunden)' },
    });

    await expire({ h, clock });

    expect(mainText()).toContain(DISCARDED);
  });

  // Der häufigste Fall: lange getippt, erst das Speichern merkt, dass der Zugriff vorbei ist.
  it('nennt die Eingabe, deren Speichern den Ablauf bemerkt', async () => {
    const { server, sheet } = await openCategories('session_expired');
    fireEvent.change(within(sheet).getByRole('textbox', { name: /Neue Kategorie/ }), {
      target: { value: 'Desserts (erfunden)' },
    });

    press(sheet, 'Anlegen');

    await screen.findByRole('heading', { level: 1, name: 'Zugriff beendet' });
    expect(server.sent.length).toBeGreaterThan(0);
    expect(mainText()).toContain(DISCARDED);
  });
});
