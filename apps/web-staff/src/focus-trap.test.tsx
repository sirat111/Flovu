import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { keepFocusInside } from './focus-trap';

// Fokus-Einschluss der modalen Blätter: Tab vom letzten Element führt zum ersten, Umschalt+Tab vom ersten
// zum letzten; dazwischen und von einer Überschrift mit tabIndex=-1 aus führt der Browser selbst (der
// Einschluss greift nicht ein). Steht der Fokus außerhalb, holt Tab ihn hinein.

function Dialog({ buttons }: { readonly buttons: readonly string[] }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Testdialog mit Fokus-Einschluss
    <div role="dialog" aria-label="Test" onKeyDown={keepFocusInside}>
      <h2 tabIndex={-1}>Überschrift</h2>
      {buttons.map((name) => (
        <button key={name} type="button">
          {name}
        </button>
      ))}
    </div>
  );
}

function tab(shiftKey = false): boolean {
  const active = document.activeElement ?? document.body;
  return fireEvent.keyDown(active, { key: 'Tab', shiftKey });
}

describe('keepFocusInside', () => {
  it('hält den Fokus bei einem einzigen Knopf auf ihm (Tab und Umschalt+Tab)', () => {
    render(<Dialog buttons={['Schließen']} />);
    const only = screen.getByRole('button', { name: 'Schließen' });
    only.focus();

    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(only);
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(only);
  });

  it('kreist bei zwei Knöpfen: vom letzten zum ersten, vom ersten zum letzten', () => {
    render(<Dialog buttons={['Schließen', 'Bearbeiten']} />);
    const first = screen.getByRole('button', { name: 'Schließen' });
    const last = screen.getByRole('button', { name: 'Bearbeiten' });

    last.focus();
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(first);

    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(last);
  });

  it('greift zwischen den Rändern nicht ein', () => {
    render(<Dialog buttons={['Schließen', 'Bearbeiten']} />);
    screen.getByRole('button', { name: 'Schließen' }).focus();

    expect(tab()).toBe(true);
  });

  it('lässt Tab von einer Überschrift mit tabIndex=-1 den Browser zum nächsten Knopf führen', () => {
    render(<Dialog buttons={['Schließen', 'Bearbeiten']} />);
    screen.getByRole('heading', { name: 'Überschrift' }).focus();

    expect(tab()).toBe(true);
  });

  it('führt Umschalt+Tab von der Überschrift vor dem ersten Knopf zum letzten', () => {
    render(<Dialog buttons={['Schließen', 'Bearbeiten']} />);
    screen.getByRole('heading', { name: 'Überschrift' }).focus();

    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Bearbeiten' }));
  });

  it('führt Tab von einer Überschrift hinter dem letzten Knopf zum ersten', () => {
    render(
      // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Testdialog mit Fokus-Einschluss
      <div role="dialog" aria-label="Test" onKeyDown={keepFocusInside}>
        <button type="button">Schließen</button>
        <button type="button">Bearbeiten</button>
        <h3 tabIndex={-1}>Verlauf</h3>
      </div>,
    );
    screen.getByRole('heading', { name: 'Verlauf' }).focus();

    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Schließen' }));
  });

  it('holt den Fokus mit Tab in den Dialog, wenn er außerhalb steht', () => {
    render(
      <>
        <button type="button">Draußen</button>
        <Dialog buttons={['Schließen']} />
      </>,
    );
    const outside = screen.getByRole('button', { name: 'Draußen' });
    outside.focus();
    // Das Ereignis entsteht im Dialog (der Hörer sitzt dort); der Fokus steht noch draußen.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Schließen' }));
  });
});
