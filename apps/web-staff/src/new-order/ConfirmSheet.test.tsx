import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmSheet } from './ConfirmSheet';

// Tipp-Schutz der Rückfrage: Ein Tipp auf einen Knopf des Blatts zählt nur, wenn sein `pointerdown`
// im Blatt nach dem Einhängen kam, und nie als zweiter Klick einer Klickfolge (`detail` > 1). So löst
// der zweite Tipp eines Doppeltipps auf den Knopf, der das Blatt öffnet, nichts im Blatt aus. Ein
// Klick über die Tastatur (`detail` 0) bleibt unberührt; dort schützt der Fokus auf der Überschrift.
// Keine Zeitsperre.

function Opener({
  onConfirm,
  onBack,
}: {
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Öffnen
      </button>
      {open ? (
        <ConfirmSheet
          title="Rückfrage (Test)"
          confirmLabel="Trotzdem anlegen"
          backLabel="Zurück"
          onConfirm={onConfirm}
          onBack={onBack}
        >
          <p>Text</p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}

function setup() {
  const onConfirm = vi.fn();
  const onBack = vi.fn();
  render(<Opener onConfirm={onConfirm} onBack={onBack} />);
  return { onConfirm, onBack };
}

function confirmButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Trotzdem anlegen' });
}

function backButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Zurück' });
}

// Der Tipp, der das Blatt öffnet: `pointerdown` vor dem Einhängen, `click` mit `detail` 1.
function openByTap(): void {
  const opener = screen.getByRole('button', { name: 'Öffnen' });
  fireEvent.pointerDown(opener);
  fireEvent.click(opener, { detail: 1 });
}

describe('ConfirmSheet — Tipp-Schutz', () => {
  it('ein Klick ohne pointerdown im Blatt nach dem Öffnen löst nichts aus (beide Knöpfe)', () => {
    const { onConfirm, onBack } = setup();
    openByTap();

    fireEvent.click(confirmButton(), { detail: 1 });
    fireEvent.click(backButton(), { detail: 1 });

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('ein Klick auf den Schleier ohne pointerdown im Blatt schließt nicht', () => {
    const { onBack } = setup();
    openByTap();

    const scrim = document.querySelector('.scrim');
    if (!(scrim instanceof HTMLElement)) throw new Error('kein Schleier');
    fireEvent.click(scrim, { detail: 1 });

    expect(onBack).not.toHaveBeenCalled();
  });

  it('der zweite Klick einer Klickfolge löst nichts aus, auch nach pointerdown im Blatt', () => {
    const { onConfirm } = setup();
    openByTap();

    fireEvent.pointerDown(confirmButton());
    fireEvent.click(confirmButton(), { detail: 2 });

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ein normaler Tipp (pointerdown und click nach dem Öffnen) wirkt', () => {
    const { onConfirm, onBack } = setup();
    openByTap();

    fireEvent.pointerDown(confirmButton());
    fireEvent.click(confirmButton(), { detail: 1 });
    fireEvent.pointerDown(backButton());
    fireEvent.click(backButton(), { detail: 1 });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('ein Klick über die Tastatur (detail 0) wirkt ohne pointerdown', () => {
    const { onConfirm } = setup();
    openByTap();

    fireEvent.click(confirmButton(), { detail: 0 });

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
