import { act, cleanup, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavBar } from '../NavBar';
import { fakeUpdateStatus } from '../../test/update-status-double';
import type { UpdateStatus } from './app-update';
import { UpdateStatusContext } from './AppVersionNote';

// Die aktive Fassung steht dezent in der Leiste der Hülle (Q63: der Asset-Hash im Serverlog belegt nicht,
// was die App zeigt). Wartet eine neue Fassung auf das Ende offener Arbeit, sagt ein ruhiger Satz daneben,
// warum sie noch nicht da ist; einen Knopf gibt es nicht.

function nav(status: UpdateStatus | null = null) {
  render(
    <UpdateStatusContext.Provider value={status}>
      <NavBar
        current="orders"
        person={{ name: 'Aushilfe Alex (erfunden)', sinceLabel: '12:00' }}
        onSwitchPerson={() => undefined}
      />
    </UpdateStatusContext.Provider>,
  );
  return screen.getByRole('navigation', { name: 'Ansichten' });
}

function statusOf(initial: boolean) {
  const status = fakeUpdateStatus({ waitingWhileBusy: initial });
  return {
    ...status,
    set: (next: boolean) => status.set({ waitingWhileBusy: next }),
  };
}

const WAITING = /Neue Fassung wartet/;

describe('Fassung in der Leiste', () => {
  it('nennt die Fassung, außerhalb der Tests als kurzen Git-Stand, hier als Rückfall', () => {
    expect(within(nav()).getByText('Fassung dev')).toBeDefined();
  });

  it('fügt der Leiste kein Bedienelement hinzu', () => {
    const items = nav(statusOf(true)).querySelectorAll('a, button');
    expect(items).toHaveLength(3);
  });

  it('schweigt über eine neue Fassung, solange keine wartet', () => {
    expect(within(nav(statusOf(false))).queryByText(WAITING)).toBeNull();
  });

  it('zeigt den ruhigen Satz, solange eine Fassung wartet, ohne ihn anzusagen', () => {
    const status = statusOf(true);
    const shown = within(nav(status)).getByText(WAITING);
    expect(shown.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();

    act(() => status.set(false));
    expect(screen.queryByText(WAITING)).toBeNull();
  });
});

const RELOAD_SOON = 'Die App lädt gleich neu.';
const STUCK = 'Aktualisierung klemmt, bitte melden.';

describe('Leiste: sichtbarer Stand der Übernahme', () => {
  it('kündigt das Neuladen sichtbar an und nimmt es zurück, wenn es nicht mehr ansteht', () => {
    const status = fakeUpdateStatus({ reloadSoon: true });
    expect(within(nav(status)).getByText(RELOAD_SOON)).toBeDefined();

    act(() => status.set({ reloadSoon: false }));
    expect(screen.queryByText(RELOAD_SOON)).toBeNull();
  });

  it('zeigt das Festhängen neben der Kennung, unabhängig von offener Arbeit', () => {
    const status = fakeUpdateStatus({ stuck: true });
    const shown = within(nav(status));
    expect(shown.getByText(STUCK)).toBeDefined();
    expect(shown.getByText('Fassung dev')).toBeDefined();

    act(() => status.set({ waitingWhileBusy: true }));
    expect(shown.getByText(STUCK)).toBeDefined();
    expect(shown.getByText(WAITING)).toBeDefined();

    act(() => status.set({ stuck: false }));
    expect(screen.queryByText(STUCK)).toBeNull();
  });

  it('hebt die Kennung beim Festhängen sichtbar ab, damit sie nicht beruhigend allein steht', () => {
    const quiet = nav(fakeUpdateStatus()).querySelector('.nav__version');
    expect(quiet?.classList.contains('nav__version--stuck')).toBe(false);
    cleanup();

    const stuck = nav(fakeUpdateStatus({ stuck: true })).querySelector('.nav__version');
    expect(stuck?.classList.contains('nav__version--stuck')).toBe(true);
  });

  it('sagt Festhängen und Neuladen in der Leiste nicht selbst an', () => {
    const navigation = nav(fakeUpdateStatus({ reloadSoon: true, stuck: true }));
    expect(navigation.querySelector('[role="status"], [role="alert"], [aria-live]')).toBeNull();
  });
});
