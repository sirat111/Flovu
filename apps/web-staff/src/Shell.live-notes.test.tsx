import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCallbacksApi, listOf, ticket, ticketId } from './callbacks/callback.test-support';
import { fakeLiveApi, fakeTone, liveState } from './live/live.test-support';
import { goTo, nav, notes, renderLiveShell, settle } from './live/shell-live.test-support';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { recordLiveTexts } from '../test/live-regions';

// Was die Hülle neben dem Ton zeigt und ansagt (ADR 0076): wartende Bestellungen außerhalb der Übersicht und den Zähler
// offener Rückrufe an der Leiste.

const ONE = '1 neue Bestellung wartet auf Quittieren.';
const THREE = '3 neue Bestellungen warten auf Quittieren.';
const waiting = (n: number) => liveState({ ringing_count: n });
const withCallbacks = (...ids: number[]) =>
  liveState({ open_callback_ids: ids.map(ticketId), open_callback_count: ids.length });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

const toOverview = () => within(notes()).getByRole('button', { name: 'Zur Übersicht' });
const visibleNotes = () =>
  [...notes().querySelectorAll('.note')].map((note) => note.textContent ?? '').join(' ');

describe('Hinweis auf wartende Bestellungen', () => {
  it.each(['/neu', '/heute'] as const)('steht auf %s mit dem Weg zur Übersicht', async (path) => {
    const { live } = await renderLiveShell({ path });
    expect(visibleNotes()).toBe('');
    live.set(waiting(1));
    await settle(5_000);
    expect(visibleNotes()).toContain(ONE);
    live.set(waiting(3));
    await settle(5_000);
    expect(visibleNotes()).toContain(THREE);
    fireEvent.click(toOverview());
    await settle();
    expect(window.location.pathname).toBe('/');
    expect(document.activeElement?.tagName).toBe('H1');
    // Dort steht die Bestellung schon in der Jetzt-Leiste.
    expect(visibleNotes()).toBe('');
  });

  it('behält die angefangene Eingabe beim Weg zur Übersicht und zurück', async () => {
    await renderLiveShell({ path: '/neu', live: fakeLiveApi(waiting(1)) });
    fireEvent.click(screen.getByRole('button', { name: 'Abholung' }));
    await settle();
    fireEvent.click(toOverview());
    await settle();
    expect(window.location.pathname).toBe('/');
    act(() => window.history.back());
    await settle(100);
    await vi.waitFor(() => expect(window.location.pathname).toBe('/neu'));
    await settle();
    expect(screen.getByRole('button', { name: 'Abholung' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('stiehlt beim Erscheinen und Verschwinden keinen Fokus', async () => {
    const { live } = await renderLiveShell({ path: '/neu' });
    const field = screen.getByRole('button', { name: 'Abholung' });
    field.focus();
    live.set(waiting(1));
    await settle(5_000);
    expect(document.activeElement).toBe(field);
    live.set(liveState());
    await settle(5_000);
    expect(document.activeElement).toBe(field);
  });

  it('gibt den Fokus weiter, wenn der Knopf unter ihm verschwindet', async () => {
    const live = fakeLiveApi(waiting(1));
    await renderLiveShell({ path: '/heute', live });
    toOverview().focus();
    live.set(liveState());
    await settle(5_000);
    expect(document.activeElement?.tagName).toBe('H1');
  });
});

// Wo die Höhe knapp ist (Tastatur offen, niedriges Tablet), blendet `styles.css` alles nach dem ersten Hinweis aus.
describe('Reihenfolge der Hinweise', () => {
  const STALE = 'Neue Bestellungen erscheinen gerade nicht von selbst.';
  const LOCKED = 'Ton ist aus. Neue Bestellungen klingeln nicht.';
  const titles = () => [...notes().querySelectorAll('.note b')].map((title) => title.textContent);

  it('zeigt beim Klingeln nur den Hinweis mit den Knöpfen', async () => {
    await renderLiveShell({ path: '/neu', live: fakeLiveApi(waiting(1)) });
    expect(titles()).toEqual([ONE]);
    expect(within(notes()).getByRole('button', { name: '1 Minute stumm' })).toBeDefined();
  });

  it('zeigt „nicht abrufbar“ und „warten“ nie zugleich, und beide vor dem gesperrten Ton', async () => {
    const live = fakeLiveApi(waiting(1));
    await renderLiveShell({ path: '/neu', live, tone: fakeTone('locked') });
    expect(titles()).toEqual([ONE, LOCKED]);
    live.set({ status: 'error' });
    await settle(30_000);
    expect(titles()).toEqual([STALE, LOCKED]);
    live.set(waiting(1));
    await settle(5_000);
    expect(titles()).toEqual([ONE, LOCKED]);
  });
});

describe('Ansage', () => {
  it('sagt Beginn und Anstieg je einmal, gleichen Stand und Rückgang nicht', async () => {
    const { live } = await renderLiveShell();
    const said = recordLiveTexts();
    live.set(waiting(1));
    await settle(20_000);
    expect(said()).toEqual([ONE]);
    live.set(waiting(3));
    await settle(10_000);
    expect(said()).toEqual([ONE, THREE]);
    live.set(waiting(1));
    await settle(10_000);
    live.set(liveState());
    await settle(5_000);
    expect(said()).toEqual([ONE, THREE]);
    live.set(waiting(1));
    await settle(5_000);
    expect(said()).toEqual([ONE, THREE, ONE]);
  });

  it('wiederholt sich nicht nach einer Störung und nicht beim Wechsel der Ansicht', async () => {
    const live = fakeLiveApi();
    const { setConnection } = await renderLiveShell({ live });
    const said = recordLiveTexts();
    live.set(waiting(1));
    await settle(5_000);
    await setConnection('offline');
    await setConnection('online');
    await settle(5_000);
    await goTo('Heute');
    expect(said().filter((text) => text.includes(ONE))).toHaveLength(1);
  });

  it('hat die Region ab dem ersten Zeichnen im Baum', async () => {
    const live = fakeLiveApi();
    live.hold();
    await renderLiveShell({ live });
    const regions = screen.getAllByRole('status');
    live.release(waiting(1));
    await settle();
    const region = screen.getAllByRole('status').find((el) => el.textContent === ONE);
    expect(region).toBeDefined();
    expect(regions).toContain(region);
  });

  it('sagt einen neuen Rückruf außerhalb der Übersicht an und wiederholt ihn dort nicht', async () => {
    const callbacks = fakeCallbacksApi([listOf([]), listOf([]), listOf([ticket(1)])]);
    const { live } = await renderLiveShell({ callbacks });
    await goTo('Heute');
    const said = recordLiveTexts();
    live.set(withCallbacks(1));
    await settle(10_000);
    expect(said()).toEqual(['Neuer Rückruf in der Übersicht.']);
    await goTo('Bestellungen');
    expect(screen.getByRole('region', { name: 'Zurückrufen' }).textContent).toContain('neu');
    expect(said().filter((text) => text.includes('Neuer Rückruf'))).toHaveLength(1);
  });

  it('überlässt die Ansage in der Übersicht dem Abschnitt „Zurückrufen“', async () => {
    const callbacks = fakeCallbacksApi([listOf([]), listOf([]), listOf([ticket(1)])]);
    const { live } = await renderLiveShell({ callbacks });
    const said = recordLiveTexts();
    live.set({ ...withCallbacks(1), callbacks_revision: 'callbacks-2' });
    await settle(5_000);
    expect(said().filter((text) => text.includes('Neuer Rückruf'))).toHaveLength(1);
  });
});

describe('Zähler offener Rückrufe', () => {
  const link = () => within(nav()).getByRole('link', { name: /^Bestellungen/ });

  it.each(['/', '/neu', '/heute'] as const)('steht auf %s an „Bestellungen“', async (path) => {
    const { live } = await renderLiveShell({ path, live: fakeLiveApi(withCallbacks(1, 2)) });
    expect(
      within(nav()).getByRole('link', { name: 'Bestellungen, 2 offene Rückrufe' }),
    ).toBeDefined();
    live.set(withCallbacks(1));
    await settle(5_000);
    expect(
      within(nav()).getByRole('link', { name: 'Bestellungen, 1 offener Rückruf' }),
    ).toBeDefined();
    live.set(liveState());
    await settle(5_000);
    expect(link().textContent).toBe('Bestellungen');
  });

  it('zählt einen eben erledigten, noch nicht gesendeten Zettel nicht mit', async () => {
    const callbacks = fakeCallbacksApi([listOf([ticket(1), ticket(2)])]);
    await renderLiveShell({ live: fakeLiveApi(withCallbacks(2, 1)), callbacks });
    const row = screen.getAllByRole('button', { name: /^Ansehen: Rückruf von/ })[0];
    if (row === undefined) throw new Error('keine Zeile');
    fireEvent.click(row);
    await settle();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Erledigt' }));
    await settle();
    expect(callbacks.resolved).toEqual([]);
    expect(link().textContent).toContain('1 offener Rückruf');
    fireEvent.click(screen.getByRole('button', { name: /^Rückgängig/ }));
    await settle();
    expect(link().textContent).toContain('2 offene Rückrufe');
  });
});
