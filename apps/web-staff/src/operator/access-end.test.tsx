import { act, fireEvent, render, screen } from '@testing-library/react';
import type { OperatorSessionInfo } from '@fluvo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATOR as SESSION } from '../App.operator-access.test-support';
import { AccessEndScope } from './access-end';
import { SheetAccessEnd } from './SheetAccessEnd';

const SOON = /Der Zugriff endet in höchstens 5 Minuten/;

function Page({
  session = SESSION,
  endsSoon = true,
  sheets,
}: {
  readonly session?: OperatorSessionInfo;
  readonly endsSoon?: boolean;
  readonly sheets: readonly string[];
}) {
  return (
    <AccessEndScope session={session} endsSoon={endsSoon}>
      {sheets.map((name) => (
        <div key={name} data-testid={name}>
          <SheetAccessEnd />
        </div>
      ))}
    </AccessEndScope>
  );
}

const said = () => screen.getAllByRole('alert').filter((node) => SOON.test(node.textContent ?? ''));
const shownIn = (name: string) => screen.getByTestId(name).querySelector('.sheet-live');

describe('Ansage kurz vor dem Ende des Betreiber-Zugriffs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('steht im Blatt bis zum Ende, die Ansage dazu nur kurz', () => {
    const { rerender } = render(<Page endsSoon={false} sheets={['blatt']} />);
    rerender(<Page sheets={['blatt']} />);
    expect(said()).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(said()).toHaveLength(0);
    expect(shownIn('blatt')?.textContent).toMatch(SOON);
  });

  // Neu geladen mit offener Bestellung, kurz vor dem Ende.
  it('sagt es im Blatt, das von Anfang an offen steht', () => {
    render(<Page sheets={['blatt']} />);

    expect(said()).toHaveLength(1);
    expect(screen.getByTestId('blatt').contains(said()[0] ?? null)).toBe(true);
  });

  it('steht nur im obersten Dialog und kommt nach dem Schließen nicht noch einmal', () => {
    const { rerender } = render(<Page endsSoon={false} sheets={['blatt', 'frage']} />);
    rerender(<Page sheets={['blatt', 'frage']} />);
    expect(shownIn('blatt')).toBeNull();
    expect(shownIn('frage')?.textContent).toMatch(SOON);
    expect(said()).toHaveLength(1);

    rerender(<Page sheets={['blatt']} />);

    expect(shownIn('blatt')?.textContent).toMatch(SOON);
    expect(said()).toHaveLength(0);
  });

  it('sagt es in einem neuen Zugriff wieder', () => {
    const { rerender } = render(<Page sheets={[]} />);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(said()).toHaveLength(0);

    rerender(
      <Page session={{ ...SESSION, access_started_at: '2026-10-06T12:00:00.000Z' }} sheets={[]} />,
    );

    expect(said()).toHaveLength(1);
  });
});

// jsdom rechnet keine Lagen, der Test stellt sie; wie es im Browser aussieht, prüft `e2e/betreiber-zugriff.spec.ts`.
describe('Lage der Meldung kurz vor dem Ende', () => {
  const NOTICE = { x: 100, y: 24, width: 400 };
  let noticeHeight = 80;
  let barTop = 300;
  let fieldTop = 300;
  const revealed: Element[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    noticeHeight = 80;
    barTop = 300;
    fieldTop = 300;
    revealed.length = 0;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.matches('.toast')) return DOMRect.fromRect({ ...NOTICE, height: noticeHeight });
      if (this.matches('.now')) return DOMRect.fromRect({ y: barTop, width: 600, height: 120 });
      return DOMRect.fromRect({ y: fieldTop, width: 600, height: 52 });
    });
    // Fehlt in jsdom.
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: Element) {
        revealed.push(this);
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  function show(endsSoon: boolean) {
    return (
      <AccessEndScope session={SESSION} endsSoon={endsSoon}>
        <main className="overview">
          <section className="now" />
          <input aria-label="Feld" />
          <button type="button">Bestellung</button>
        </main>
      </AccessEndScope>
    );
  }
  const isBelowBar = () => said()[0]?.classList.contains('access-end--below');
  const reservedHeight = () =>
    document.documentElement.style.getPropertyValue('--access-end-height');

  it('rückt unter die Jetzt-Leiste, sobald sie oben ankommt, und mit ihr zurück', () => {
    render(show(true));
    expect(isBelowBar()).toBe(false);

    barTop = 0;
    fireEvent.scroll(window);
    expect(isBelowBar()).toBe(true);

    barTop = 300;
    fireEvent.scroll(window);
    expect(isBelowBar()).toBe(false);
  });

  it('hält ihre Höhe beim Rollen frei, solange sie steht', () => {
    render(show(true));
    expect(reservedHeight()).toBe('80px');

    act(() => {
      vi.advanceTimersByTime(60_000);
    });

    expect(said()).toHaveLength(0);
    expect(reservedHeight()).toBe('');
  });

  it('misst neu, wenn sich das Fenster ändert, etwa beim Drehen des Tablets', () => {
    render(show(true));

    noticeHeight = 104;
    fireEvent(window, new Event('resize'));

    expect(reservedHeight()).toBe('104px');
  });

  it('rollt das Feld frei, in dem jemand tippt, wenn sie darüber erscheint', () => {
    const { rerender } = render(show(false));
    const field = screen.getByLabelText('Feld');
    field.focus();
    fieldTop = 40;

    rerender(show(true));

    expect(revealed).toEqual([field]);
  });

  it('rollt nicht zu einem Knopf, der den Fokus nur vom Antippen hat', () => {
    // jsdom hält jeden Fokus für sichtbar; ein Browser tut es nach einem Tipp nur bei Feldern.
    const button = () => screen.getByRole('button', { name: 'Bestellung' });
    const { rerender } = render(show(false));
    const matches = Element.prototype.matches;
    vi.spyOn(button(), 'matches').mockImplementation(function (this: Element, selector) {
      return selector !== ':focus-visible' && matches.call(this, selector);
    });
    button().focus();
    fieldTop = 40;

    rerender(show(true));

    expect(said()).toHaveLength(1);
    expect(revealed).toEqual([]);
  });

  it('rollt nicht, wenn sie das Feld nicht verdeckt', () => {
    const { rerender } = render(show(false));
    screen.getByLabelText('Feld').focus();

    rerender(show(true));

    expect(said()).toHaveLength(1);
    expect(revealed).toEqual([]);
  });
});
