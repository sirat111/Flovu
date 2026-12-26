import { act, render, screen } from '@testing-library/react';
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
