import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLiveApi, fakeTone, liveState } from './live/live.test-support';
import { LiveSheetContext, SheetLiveNote, useSheetLive } from './live/SheetLiveNote';
import { fakeOrders, renderLiveShell, settle, waitingOrder } from './live/shell-live.test-support';
import type { ShellLive } from './live/use-shell-live';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { recordLiveTexts } from '../test/live-regions';

// Klingelt es, während ein Blatt offen ist, stehen Hinweis und „1 Minute stumm“ im Blatt selbst (WCAG 1.4.2): Alles
// dahinter ist inert und für Vorleser ausgeblendet. Uhr gefälscht, erfundene Testdaten.

const ringing = (n: number) => liveState({ ringing_count: n });
const ONE_WAITS = '1 neue Bestellung wartet auf Quittieren.';
const TWO_WAIT = '2 neue Bestellungen warten auf Quittieren.';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

const sheet = () => screen.getByRole('dialog');

async function press(button: HTMLElement): Promise<void> {
  button.focus();
  fireEvent.click(button);
  await settle();
}

async function renderWithSheet(options: Parameters<typeof renderLiveShell>[0] = {}) {
  const shell = await renderLiveShell({ orders: fakeOrders([waitingOrder()]), ...options });
  const row = document.querySelector<HTMLElement>('.row__open, .now__open');
  if (row === null) throw new Error('keine Bestellung zum Öffnen');
  await press(row);
  expect(sheet()).toBeDefined();
  return shell;
}

describe('Bestellung klingelt bei offenem Blatt', () => {
  it('zeigt den Hinweis im Blatt, lässt den Fokus stehen und führt nicht aus der Eingabe', async () => {
    const { live, tone } = await renderWithSheet();
    const focused = document.activeElement;
    expect(sheet().contains(focused)).toBe(true);
    expect(sheet().textContent).not.toContain('wartet auf Quittieren');
    live.set(ringing(1));
    await settle(5_000);
    expect(tone.rings()).toBe(1);
    expect(within(sheet()).getAllByText(ONE_WAITS, { ignore: '[role="status"] *' })).toHaveLength(
      1,
    );
    expect(within(sheet()).getByRole('button', { name: '1 Minute stumm' })).toBeDefined();
    expect(within(sheet()).queryByRole('button', { name: 'Zur Übersicht' })).toBeNull();
    expect(document.activeElement).toBe(focused);
  });

  it('hält den Ton aus dem Blatt heraus an und wieder an, der Fokus bleibt auf dem Knopf', async () => {
    const { tone } = await renderWithSheet({ live: fakeLiveApi(ringing(1)) });
    const button = within(sheet()).getByRole('button', { name: '1 Minute stumm' });
    await press(button);
    expect(tone.rings()).toBe(0);
    expect(button.textContent).toBe('Ton wieder an');
    expect(sheet().textContent).toContain('Ton ist kurz stumm.');
    expect(document.activeElement).toBe(button);
    await press(button);
    expect(tone.rings()).toBe(1);
  });

  it('gibt den Fokus an die Überschrift des Blatts, wenn der Hinweis verschwindet', async () => {
    const { live } = await renderWithSheet({ live: fakeLiveApi(ringing(1)) });
    within(sheet()).getByRole('button', { name: '1 Minute stumm' }).focus();
    live.set(liveState());
    await settle(5_000);
    expect(within(sheet()).queryByRole('button', { name: /stumm/ })).toBeNull();
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { level: 2 }));
  });

  it.each(['checking', 'broken'] as const)(
    'zeigt ohne laufenden Ton nur den Text (%s)',
    async (sound) => {
      await renderWithSheet({ live: fakeLiveApi(ringing(1)), tone: fakeTone(sound) });
      expect(sheet().textContent).toContain(ONE_WAITS);
      expect(within(sheet()).queryByRole('button', { name: /stumm/ })).toBeNull();
    },
  );

  it('sagt jede Bestellung im Blatt einmal an; die Hülle holt es danach nicht nach', async () => {
    const { live } = await renderWithSheet();
    const regions = [...sheet().querySelectorAll('[role="status"]')];
    const said = recordLiveTexts();
    live.set(ringing(1));
    await settle(5_000);
    expect(said()).toEqual([ONE_WAITS]);
    // Die Region stand schon leer da; eine erst mit dem Text eingefügte sagen manche Vorleser nicht an.
    expect(regions.map((region) => region.textContent)).toContain(ONE_WAITS);
    await press(within(sheet()).getByRole('button', { name: '1 Minute stumm' }));
    expect(said()).toEqual([ONE_WAITS, 'Ton 1 Minute stumm.']);
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Schließen' }));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(said()).toEqual([ONE_WAITS, 'Ton 1 Minute stumm.']);
  });

  it('wiederholt im Blatt nicht, was schon vorher angesagt war, und sagt die nächste an', async () => {
    const { live } = await renderLiveShell({
      orders: fakeOrders([waitingOrder()]),
      live: fakeLiveApi(liveState()),
    });
    live.set(ringing(1));
    await settle(5_000);
    const said = recordLiveTexts();
    const row = document.querySelector<HTMLElement>('.row__open, .now__open');
    if (row !== null) await press(row);
    expect(said()).not.toContain(ONE_WAITS);
    live.set(ringing(2));
    await settle(5_000);
    expect(said().filter((text) => text === TWO_WAIT)).toHaveLength(1);
  });
});

const LIVE: ShellLive = {
  state: liveState(),
  ringingCount: 1,
  unknownSince: null,
  sound: 'ready',
  quiet: false,
  setQuiet: () => undefined,
  quietSaid: null,
  ordersSaid: null,
  callbackSaid: null,
  heardCallbacks: new Set(),
  refresh: () => undefined,
};

function Layer({ name }: { readonly name: string }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <div role="dialog" aria-label={name}>
      <h2 ref={headingRef} tabIndex={-1}>
        {name}
      </h2>
      <SheetLiveNote headingRef={headingRef} />
    </div>
  );
}

function Layers({
  live,
  covered,
  layers,
}: {
  readonly live: ShellLive;
  readonly covered: boolean;
  readonly layers: readonly string[];
}) {
  const { channel, shellLive } = useSheetLive(live, covered);
  return (
    <LiveSheetContext value={channel}>
      <output>{shellLive.ordersSaid?.text}</output>
      {layers.map((name) => (
        <Layer key={name} name={name} />
      ))}
    </LiveSheetContext>
  );
}

describe('mehrere Ebenen übereinander', () => {
  const layer = (name: string) => screen.getByRole('dialog', { name });

  it.each([false, true])(
    'nur die oberste zeigt und sagt es; darunter und in der Hülle kommt nichts nach (StrictMode: %s)',
    (strict) => {
      const tree = (live: ShellLive, covered: boolean, layers: readonly string[]) => {
        const element = <Layers live={live} covered={covered} layers={layers} />;
        return strict ? <StrictMode>{element}</StrictMode> : element;
      };
      const said = { ...LIVE, ordersSaid: { text: ONE_WAITS } };
      const view = render(tree(LIVE, true, ['unten']));
      view.rerender(tree(LIVE, true, ['unten', 'oben']));
      expect(within(layer('oben')).getByRole('button', { name: '1 Minute stumm' })).toBeDefined();
      expect(within(layer('unten')).queryByRole('button')).toBeNull();
      const texts = recordLiveTexts();
      view.rerender(tree(said, true, ['unten', 'oben']));
      expect(texts()).toEqual([ONE_WAITS]);
      view.rerender(tree(said, true, ['unten']));
      expect(within(layer('unten')).getByRole('button', { name: '1 Minute stumm' })).toBeDefined();
      view.rerender(tree(said, false, []));
      expect(texts()).toEqual([ONE_WAITS]);
      expect(document.querySelector('output')?.textContent).toBe('');
    },
  );

  it('wartet, solange etwas ohne eigenen Hinweis darüberliegt; danach sagt es die Hülle', () => {
    const said = { ...LIVE, ordersSaid: { text: ONE_WAITS } };
    const view = render(<Layers live={said} covered layers={[]} />);
    expect(document.querySelector('output')?.textContent).toBe('');
    view.rerender(<Layers live={said} covered={false} layers={[]} />);
    expect(document.querySelector('output')?.textContent).toBe(ONE_WAITS);
  });

  it('zeigt ohne Live-Meldung der Hülle nichts', () => {
    act(() => {
      render(<Layer name="allein" />);
    });
    expect(layer('allein').textContent).toBe('allein');
  });
});
