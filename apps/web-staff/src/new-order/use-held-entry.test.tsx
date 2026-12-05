import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { historySettled } from '../../test/history-settle';
import { pushWhenSettled, stepBackShared, useHeldEntry } from './use-sheet-history';

// Der festgehaltene Eintrag des Pflicht-Hinweises: Ein fremder Blatt-Eintrag beim Einhängen (etwa nach einem Neuladen)
// gehört zu keinem offenen Blatt; darunter liegt der Eintrag der Seite, auf den es einen Schritt zurückgeht. Geht eine Ansicht einen eigenen Schritt zurück, während der Hinweis aufgeht, entsteht
// sein Eintrag erst, wenn der Schritt angekommen ist — sonst bliebe ein verwaister Eintrag stehen.

afterEach(async () => {
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

function Probe({ open }: { readonly open: boolean }) {
  useHeldEntry(open);
  return null;
}

describe('useHeldEntry', () => {
  it('a foreign sheet entry on top when it mounts is left: one step back to the entry of the page under it', async () => {
    window.history.replaceState({ base: 1 }, '');
    window.history.pushState({ fluvoSheet: 'left-over-from-before' }, '');

    render(<Probe open={false} />);
    await historySettled();

    expect(window.history.state).toEqual({ base: 1 });
  });

  it('a step back of the view still under way: the held entry comes after it, no entry is left behind', async () => {
    window.history.replaceState({ base: 1 }, '');
    window.history.pushState({ order: 'x', layer: 'end' }, '');

    const view = render(<Probe open={false} />);
    act(() => {
      stepBackShared();
      view.rerender(<Probe open />);
    });
    await historySettled();
    view.unmount();
    await historySettled();

    expect(window.history.state).toEqual({ base: 1 });
  });

  it('a step back from an entry that is no sheet entry: is it replaced meanwhile, nothing waits for that step', async () => {
    window.history.replaceState({ base: 1 }, '');
    window.history.pushState({ order: 'x', layer: 'end' }, '');

    let pending: (() => void) | null = () => undefined;
    act(() => {
      stepBackShared();
      window.history.replaceState({ order: 'x' }, '');
      pending = pushWhenSettled({ order: 'x', layer: 'end' }, () => undefined);
    });
    await historySettled();

    expect(pending).toBeNull();
  });
});
