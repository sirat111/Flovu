import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmSheet } from './ConfirmSheet';

// Tipp-Schutz der Rückfrage, Zeiger und Bedienhilfen: Ein Klick mit `pointerId` < 0 kommt von Tastatur
// oder Bedienhilfe und zählt ohne vorheriges Antippen. Nach einem `pointerdown` im Blatt zählt ein
// einfacher Klick, gleich welcher Zeiger angetippt hat und welche `pointerId` der Klick trägt — ein
// Abgleich der Zeiger könnte ein Gerät aussperren. Die Berührung gilt nur für das eingehängte Blatt.

function Opener({
  onConfirm,
  onBack,
  primary,
}: {
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  readonly primary: 'confirm' | 'back';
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
          primary={primary}
          onConfirm={onConfirm}
          onBack={() => {
            onBack();
            setOpen(false);
          }}
        >
          <p>Text</p>
        </ConfirmSheet>
      ) : null}
    </>
  );
}

function setup(primary: 'confirm' | 'back' = 'confirm') {
  const onConfirm = vi.fn();
  const onBack = vi.fn();
  render(<Opener onConfirm={onConfirm} onBack={onBack} primary={primary} />);
  return { onConfirm, onBack };
}

function confirmButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Trotzdem anlegen' });
}

function backButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Zurück' });
}

function scrim(): HTMLElement {
  const el = document.querySelector('.scrim');
  if (!(el instanceof HTMLElement)) throw new Error('kein Schleier');
  return el;
}

// Der Tipp, der das Blatt öffnet: `pointerdown` vor dem Einhängen.
function openByTap(): void {
  const opener = screen.getByRole('button', { name: 'Öffnen' });
  fireEvent.pointerDown(opener, { pointerId: 1, pointerType: 'touch', isPrimary: true });
  fireEvent.click(opener, { detail: 1 });
}

// Klick, wie ihn Chrome liefert: als PointerEvent mit der `pointerId` des auslösenden Zeigers.
function pointerClick(el: Element, init: { readonly detail: number; readonly pointerId: number }) {
  fireEvent(
    el,
    new PointerEvent('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: 0,
      pointerType: init.pointerId < 0 ? '' : 'touch',
      isPrimary: init.pointerId >= 0,
      ...init,
    }),
  );
}

describe('ConfirmSheet — Tipp-Schutz bei Zeigern und Bedienhilfen', () => {
  for (const primary of ['confirm', 'back'] as const) {
    for (const [label, target, expected] of [
      ['„Trotzdem anlegen“', confirmButton, 'confirm'],
      ['„Zurück“', backButton, 'back'],
      ['den Schleier', scrim, 'back'],
    ] as const) {
      it(`ein Klick einer Bedienhilfe (detail 1, pointerId -1) auf ${label} wirkt ohne pointerdown (Hauptknopf ${primary})`, () => {
        const { onConfirm, onBack } = setup(primary);
        openByTap();

        pointerClick(target(), { detail: 1, pointerId: -1 });

        expect(onConfirm).toHaveBeenCalledTimes(expected === 'confirm' ? 1 : 0);
        expect(onBack).toHaveBeenCalledTimes(expected === 'back' ? 1 : 0);
      });
    }
  }

  it('der zweite Klick einer Klickfolge zählt nie, auch mit pointerId -1', () => {
    const { onConfirm } = setup();
    openByTap();

    pointerClick(confirmButton(), { detail: 2, pointerId: -1 });

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('der zweite Klick einer Klickfolge auf den Schleier schließt nicht, auch nach pointerdown', () => {
    const { onBack } = setup();
    openByTap();

    fireEvent.pointerDown(scrim(), { pointerId: 1, pointerType: 'touch', isPrimary: true });
    fireEvent.click(scrim(), { detail: 2 });

    expect(onBack).not.toHaveBeenCalled();
  });

  it('ein Klick mit pointerId 0 und detail 1 ohne pointerdown zählt nicht (bewusst: Zeiger ohne Antippen im Blatt)', () => {
    const { onConfirm } = setup();
    openByTap();

    pointerClick(confirmButton(), { detail: 1, pointerId: 0 });

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('ein Klick über die Tastatur als PointerEvent (detail 0, pointerId -1) wirkt ohne pointerdown', () => {
    const { onConfirm } = setup();
    openByTap();

    pointerClick(confirmButton(), { detail: 0, pointerId: -1 });

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('ein Tipp mit nicht primärem Zeiger wirkt (der Handballen lag zuerst auf)', () => {
    const { onConfirm } = setup();
    openByTap();

    fireEvent.pointerDown(confirmButton(), {
      pointerId: 2,
      pointerType: 'touch',
      isPrimary: false,
    });
    pointerClick(confirmButton(), { detail: 1, pointerId: 2 });

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('ein Klick mit anderer pointerId als das pointerdown wirkt (kein Aussperren)', () => {
    const { onConfirm } = setup();
    openByTap();

    fireEvent.pointerDown(confirmButton(), {
      pointerId: 2,
      pointerType: 'touch',
      isPrimary: true,
    });
    pointerClick(confirmButton(), { detail: 1, pointerId: 1 });

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('nach Schließen und erneutem Öffnen zählt ein Klick ohne pointerdown nicht', () => {
    const { onConfirm, onBack } = setup();
    openByTap();
    fireEvent.pointerDown(backButton(), { pointerId: 1, pointerType: 'touch', isPrimary: true });
    fireEvent.click(backButton(), { detail: 1 });
    expect(onBack).toHaveBeenCalledTimes(1);

    openByTap();
    fireEvent.click(confirmButton(), { detail: 1 });

    expect(onConfirm).not.toHaveBeenCalled();
  });
});
