import { render } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createWorkHolds, useHeldWhile, useWorkHold, WorkHoldsProvider } from './work-holds';

// Ausdrückliches Signal „hier ist etwas offen“: wer Arbeit hält, sagt es selbst. Eine neue App-Fassung
// lädt nur, solange niemand etwas hält.

describe('createWorkHolds', () => {
  it('ist frei, bis jemand etwas hält, und frei erst, wenn alle losgelassen haben', () => {
    const holds = createWorkHolds();
    expect(holds.isHeld()).toBe(false);

    const first = holds.hold();
    const second = holds.hold();
    expect(holds.isHeld()).toBe(true);

    first();
    expect(holds.isHeld()).toBe(true);

    second();
    expect(holds.isHeld()).toBe(false);
  });

  it('zählt doppeltes Loslassen nur einmal', () => {
    const holds = createWorkHolds();
    const first = holds.hold();
    holds.hold();

    first();
    first();

    expect(holds.isHeld()).toBe(true);
  });

  it('meldet jeden Wechsel und nach dem Abmelden nichts mehr', () => {
    const holds = createWorkHolds();
    const changed = vi.fn();
    const unsubscribe = holds.subscribe(changed);

    const release = holds.hold();
    expect(changed).toHaveBeenCalledTimes(1);

    release();
    expect(changed).toHaveBeenCalledTimes(2);

    unsubscribe();
    holds.hold();
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

describe('createWorkHolds: Getipptes', () => {
  it('kennt offene Eingaben, bis alle losgelassen haben, und hält damit nichts auf', () => {
    const holds = createWorkHolds();
    const changed = vi.fn();
    holds.subscribe(changed);
    const first = holds.holdInput();
    const second = holds.holdInput();

    first();
    first();
    expect(holds.hasInput()).toBe(true);
    expect(holds.isHeld()).toBe(false);
    expect(changed).not.toHaveBeenCalled();

    second();
    expect(holds.hasInput()).toBe(false);
  });
});

function Holder({ active }: { readonly active: boolean }) {
  useWorkHold(active);
  return null;
}

describe('useWorkHold', () => {
  it('hält, solange der Zustand gilt, und lässt beim Aushängen los', () => {
    const holds = createWorkHolds();
    const tree = (active: boolean) => (
      <WorkHoldsProvider value={holds}>
        <Holder active={active} />
      </WorkHoldsProvider>
    );
    const { rerender, unmount } = render(tree(false));
    expect(holds.isHeld()).toBe(false);

    rerender(tree(true));
    expect(holds.isHeld()).toBe(true);

    rerender(tree(false));
    expect(holds.isHeld()).toBe(false);

    rerender(tree(true));
    unmount();
    expect(holds.isHeld()).toBe(false);
  });

  it('bleibt im StrictMode ausgeglichen', () => {
    const holds = createWorkHolds();
    const { unmount } = render(
      <StrictMode>
        <WorkHoldsProvider value={holds}>
          <Holder active />
        </WorkHoldsProvider>
      </StrictMode>,
    );
    expect(holds.isHeld()).toBe(true);

    unmount();
    expect(holds.isHeld()).toBe(false);
  });

  it('läuft ohne Anbieter folgenlos', () => {
    expect(() => render(<Holder active />)).not.toThrow();
  });
});

function DirectHolder({
  holds,
  active,
}: {
  readonly holds: ReturnType<typeof createWorkHolds>;
  readonly active: boolean;
}) {
  useHeldWhile(holds, active);
  return null;
}

describe('useHeldWhile', () => {
  it('hält an den hereingereichten Merkzetteln', () => {
    const holds = createWorkHolds();
    const { rerender } = render(<DirectHolder holds={holds} active />);
    expect(holds.isHeld()).toBe(true);

    rerender(<DirectHolder holds={holds} active={false} />);
    expect(holds.isHeld()).toBe(false);
  });
});
