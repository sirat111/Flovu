import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { historySettled } from '../../test/history-settle';
import { useSheetHistory } from './use-sheet-history';

// Ein Blatt, das gerade bleiben muss (etwa unter einem Pflicht-Hinweis): Das Zurück verlässt nur seinen Eintrag, und
// der kommt im selben Zug wieder. So verlässt auch ein zweites schnelles Zurück nur ihn und nie die Seite darunter.

afterEach(async () => {
  cleanup();
  await historySettled();
});

function Probe({
  onPopClose,
  keep,
}: {
  readonly onPopClose: () => void;
  readonly keep: () => boolean;
}) {
  useSheetHistory(true, onPopClose, keep);
  return null;
}

function sheetEntryOnTop(): boolean {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && 'fluvoSheet' in state;
}

describe('useSheetHistory with keep', () => {
  it('a back while it must stay: no close, and the entry is back before anything else hears the back', async () => {
    const onPopClose = vi.fn();
    render(<Probe onPopClose={onPopClose} keep={() => true} />);
    await historySettled();
    const onTopWhenHeard: boolean[] = [];
    const listen = () => onTopWhenHeard.push(sheetEntryOnTop());
    window.addEventListener('popstate', listen);
    try {
      await act(async () => {
        window.history.back();
        await historySettled();
      });
    } finally {
      window.removeEventListener('popstate', listen);
    }

    expect(onPopClose).not.toHaveBeenCalled();
    expect(onTopWhenHeard).toEqual([true]);
    expect(sheetEntryOnTop()).toBe(true);
  });

  it('without keep the back closes the sheet as before', async () => {
    const onPopClose = vi.fn();
    render(<Probe onPopClose={onPopClose} keep={() => false} />);
    await historySettled();

    await act(async () => {
      window.history.back();
      await historySettled();
    });

    expect(onPopClose).toHaveBeenCalledTimes(1);
  });
});
