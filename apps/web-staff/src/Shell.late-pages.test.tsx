import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { heldOrderPages } from '../test/late-pages-double';
import { goTo, renderLiveShell, settle } from './live/shell-live.test-support';
import { resetSheetHistoryState } from './new-order/use-sheet-history';

// „Neue Bestellung“ gehört nicht zum Start und kommt gleich danach. Tippt jemand vorher, steht ein Zwischenstand da, kein
// weißer Bildschirm; kommt die Seite nicht, sagt die Hülle es und bleibt bedienbar. Die Uhr ist gefälscht.

const heading = () => screen.getByRole('heading', { level: 1, name: 'Neue Bestellung' });
const searchField = () => screen.queryByRole('searchbox');
// Der Umschalter der Eingabe und die Bestellart auf der Seite.
const pressedPickups = () => screen.getAllByRole('button', { name: /^Abholung/, pressed: true });
const start = (name: string) =>
  within(screen.getByRole('group', { name: 'Neue Bestellung' })).getByRole('button', { name });

async function open(name = 'Abholung') {
  const pages = heldOrderPages();
  const shell = await renderLiveShell({ orderPages: pages.late });
  fireEvent.click(start(name));
  await settle();
  return { pages, shell };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

describe('„Neue Bestellung“, solange die Seite noch lädt', () => {
  it('zeigt einen Zwischenstand und danach die Seite mit der gewählten Bestellart', async () => {
    const { pages, shell } = await open();

    expect(document.activeElement).toBe(heading());
    // Mit der Überschrift vorgelesen; sonst klänge es, als wäre die Seite schon da.
    expect(heading().getAttribute('aria-describedby')).toBe(screen.getByText('Einen Moment…').id);
    expect(searchField()).toBeNull();
    // Noch nichts getippt: Eine neue Fassung darf kommen.
    expect(shell.holds.isHeld()).toBe(false);

    await pages.arrive();
    await settle();

    expect(searchField()).not.toBeNull();
    expect(screen.queryByText('Einen Moment…')).toBeNull();
    expect(pressedPickups()).toHaveLength(2);
    expect(document.activeElement).toBe(heading());
    expect(screen.queryByText('„Neue Bestellung“ ist da.')).toBeNull();
    expect(shell.holds.isHeld()).toBe(true);
  });

  it('sagt es, wenn die Seite nicht kommt, bleibt bedienbar und versucht es auf Tipp neu', async () => {
    const { pages, shell } = await open();
    await pages.fail();
    await settle();

    const missing = screen.getByRole('heading', { name: '„Neue Bestellung“ lädt gerade nicht.' });
    expect(document.activeElement).toBe(missing);
    expect(shell.holds.isHeld()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(screen.getByText('Einen Moment…')).toBeDefined();
    await pages.arrive();
    await settle();
    expect(searchField()).not.toBeNull();
    expect(pressedPickups()).toHaveLength(2);
  });

  it('versucht es auch über „Neue Bestellung“ im Kopf neu und sagt keine Seite an, die fehlt', async () => {
    const { pages } = await open();
    await pages.fail();
    await settle();

    const before = pages.calls();
    const again = screen.getByRole('button', { name: 'Neue Bestellung' });
    again.focus();
    fireEvent.click(again);
    await settle();
    expect(pages.calls()).toBe(before + 1);
    expect(screen.getByText('Einen Moment…')).toBeDefined();
    expect(screen.queryByText(/Bestellart oben umstellbar/)).toBeNull();
    expect(screen.getByText('Neue Bestellung, Lieferung. Die Seite lädt.')).toBeDefined();

    // Der Fokus bleibt auf dem Knopf; dass die Seite da ist, hört der Vorleser deshalb eigens.
    await pages.arrive();
    await settle();
    expect(document.activeElement).toBe(again);
    expect(screen.getByText('„Neue Bestellung“ ist da.')).toBeDefined();
  });

  it('lässt sich verlassen, und der nächste Tipp versucht es von selbst neu', async () => {
    const { pages } = await open();
    await pages.fail();
    await goTo('Bestellungen');
    expect(screen.getByRole('heading', { name: 'Offene Bestellungen' })).toBeDefined();

    const before = pages.calls();
    fireEvent.click(start('Lieferung'));
    await settle();
    expect(pages.calls()).toBe(before + 1);
    expect(screen.getByText('Einen Moment…')).toBeDefined();
  });

  it('nimmt den Fokus nicht weg, wenn er beim Ankommen der Seite woanders steht', async () => {
    const { pages } = await open();
    const link = within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
      name: /^Heute/,
    });
    act(() => link.focus());
    await pages.arrive();
    await settle();
    expect(document.activeElement).toBe(link);
  });
});
