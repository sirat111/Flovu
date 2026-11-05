// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkHolds, WorkHoldsProvider, type WorkHolds } from '../pwa/work-holds';
import { BUSY_TEXT } from './end-actions';
import { useCommandLock } from './use-command-lock';

// Sperre und Toast der Befehle. Angenommene Schnittstelle:
//
//   useCommandLock(): {
//     lock: CommandLock;                               // aus dem laufenden Befehl abgeleitet
//     toast: { id: number; text: string; wait: boolean } | null;
//     isBusy(): boolean;                               // sofort gültig, auch vor dem nächsten Rendern
//     acquire(pending: { orderId: string; command: 'end' | 'acknowledge' }): boolean;
//     release(): void;                                 // gibt frei und räumt nur einen Warte-Toast
//     showBusy(): void;                                // „Bitte warten …", wait: true
//     showToast(text: string): void;                   // Meldung, wait: false
//     dismissToast(): void;                            // räumt jeden Toast (Ablauf der Anzeige)
//   }
//
// `toast.id` ist der Schlüssel, unter dem der Aufrufer den Toast in seine Live-Region hängt: eine neue
// ID baut ihn neu auf, so wird auch ein gleicher Text erneut angesagt.
//
// Die Datei läuft im Unit-Projekt (*.test.ts); jsdom und der Abbau nach jedem Test stehen deshalb hier.

afterEach(() => {
  cleanup();
});

const ORDER_A = '0d0d0d0d-0d0d-4d0d-8d0d-000000000712';
const ORDER_B = '0d0d0d0d-0d0d-4d0d-8d0d-000000000713';

describe('useCommandLock: Sperre', () => {
  it('lässt ein zweites acquire scheitern, solange das erste läuft — auch im selben Tipp', () => {
    const { result } = renderHook(() => useCommandLock());

    let first = false;
    let second = true;
    let busyBetween = false;
    act(() => {
      first = result.current.acquire({ orderId: ORDER_A, command: 'acknowledge' });
      busyBetween = result.current.isBusy();
      second = result.current.acquire({ orderId: ORDER_B, command: 'end' });
    });

    expect(first).toBe(true);
    expect(busyBetween).toBe(true);
    expect(second).toBe(false);
    // Die Sperre gehört weiter dem ersten Befehl.
    expect(result.current.lock).toEqual({ locked: true, acknowledgingId: ORDER_A });
  });

  it('nennt die Bestellung nur beim Quittieren, beim Beenden ist alles gesperrt ohne „läuft"', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'end' });
    });

    expect(result.current.lock).toEqual({ locked: true, acknowledgingId: null });
  });

  it('ist am Anfang frei, gibt mit release frei, danach gelingt ein neues acquire', () => {
    const { result } = renderHook(() => useCommandLock());
    expect(result.current.isBusy()).toBe(false);
    expect(result.current.lock).toEqual({ locked: false, acknowledgingId: null });
    expect(result.current.toast).toBeNull();

    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'acknowledge' });
    });
    expect(result.current.isBusy()).toBe(true);
    act(() => {
      result.current.release();
    });

    expect(result.current.isBusy()).toBe(false);
    expect(result.current.lock).toEqual({ locked: false, acknowledgingId: null });

    let again = false;
    act(() => {
      again = result.current.acquire({ orderId: ORDER_B, command: 'acknowledge' });
    });
    expect(again).toBe(true);
    expect(result.current.lock).toEqual({ locked: true, acknowledgingId: ORDER_B });
  });
});

describe('useCommandLock: Toast', () => {
  it('zeigt mit showBusy „Bitte warten" als Warte-Toast', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.showBusy();
    });

    expect(result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });
  });

  it('macht showBusy zweimal nacheinander zweimal hörbar (neuer Schlüssel für die Live-Region)', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.showBusy();
    });
    const first = result.current.toast;
    act(() => {
      result.current.showBusy();
    });
    const second = result.current.toast;

    expect(first?.text).toBe(BUSY_TEXT);
    expect(second?.text).toBe(BUSY_TEXT);
    expect(first?.id).not.toBe(second?.id);
  });

  it('gibt auch einer gleichen Meldung einen neuen Schlüssel', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.showToast('Bestellung 0712 quittiert.');
    });
    const first = result.current.toast;
    act(() => {
      result.current.showToast('Bestellung 0712 quittiert.');
    });

    expect(first).toMatchObject({ text: 'Bestellung 0712 quittiert.', wait: false });
    expect(result.current.toast).toMatchObject({ text: 'Bestellung 0712 quittiert.', wait: false });
    expect(result.current.toast?.id).not.toBe(first?.id);
  });

  it('räumt mit release den Warte-Toast weg', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'acknowledge' });
    });
    act(() => {
      result.current.showBusy();
    });
    expect(result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });
    act(() => {
      result.current.release();
    });

    expect(result.current.toast).toBeNull();
  });

  it('lässt beim release eine andere Meldung stehen', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.showToast('Bestellung 0713 als geliefert beendet.');
    });
    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'acknowledge' });
    });
    act(() => {
      result.current.release();
    });

    expect(result.current.toast).toMatchObject({
      text: 'Bestellung 0713 als geliefert beendet.',
      wait: false,
    });
  });

  it('ersetzt den Warte-Toast durch eine Meldung, die release dann stehen lässt', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'acknowledge' });
      result.current.showBusy();
    });
    act(() => {
      result.current.release();
      result.current.showToast('Bestellung 0712 quittiert.');
    });

    expect(result.current.toast).toMatchObject({ text: 'Bestellung 0712 quittiert.', wait: false });
  });

  it('räumt mit dismissToast jeden Toast, auch eine Meldung', () => {
    const { result } = renderHook(() => useCommandLock());

    act(() => {
      result.current.showToast('Bestellung 0712 quittiert.');
    });
    expect(result.current.toast).toMatchObject({ wait: false });
    act(() => {
      result.current.dismissToast();
    });
    expect(result.current.toast).toBeNull();

    act(() => {
      result.current.showBusy();
    });
    expect(result.current.toast).toMatchObject({ wait: true });
    act(() => {
      result.current.dismissToast();
    });
    expect(result.current.toast).toBeNull();
  });
});

describe('useCommandLock: stabile Handler', () => {
  it('liefert über Neu-Rendern und Zustandswechsel dieselben Funktionen', () => {
    const { result, rerender } = renderHook(() => useCommandLock());
    const before = result.current;

    act(() => {
      before.acquire({ orderId: ORDER_A, command: 'acknowledge' });
      before.showBusy();
    });
    rerender();
    const after = result.current;

    expect(after.isBusy).toBe(before.isBusy);
    expect(after.acquire).toBe(before.acquire);
    expect(after.release).toBe(before.release);
    expect(after.showBusy).toBe(before.showBusy);
    expect(after.showToast).toBe(before.showToast);
    expect(after.dismissToast).toBe(before.dismissToast);
  });
});

// Ein laufender Befehl hält jede neue App-Fassung auf, schon im selben Tipp und auch dann, wenn die Ansicht
// währenddessen aushängt: die Anfrage läuft weiter, und erst ihre Antwort gibt die Sperre frei.
describe('useCommandLock: offene Arbeit', () => {
  function withHolds(holds: WorkHolds) {
    return renderHook(() => useCommandLock(), {
      wrapper: ({ children }: { readonly children: ReactNode }) =>
        createElement(WorkHoldsProvider, { value: holds }, children),
    });
  }

  it('hält ab acquire, noch vor dem nächsten Zeichnen, bis release', () => {
    const holds = createWorkHolds();
    const { result } = withHolds(holds);

    let heldInSameTap = false;
    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'acknowledge' });
      heldInSameTap = holds.isHeld();
    });
    expect(heldInSameTap).toBe(true);

    act(() => result.current.release());
    expect(holds.isHeld()).toBe(false);
  });

  it('hält über das Aushängen hinaus, bis die Antwort freigibt', () => {
    const holds = createWorkHolds();
    const { result, unmount } = withHolds(holds);
    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'end' });
    });

    unmount();
    expect(holds.isHeld()).toBe(true);

    result.current.release();
    expect(holds.isHeld()).toBe(false);
  });

  it('hält ein abgelehntes zweites acquire nicht doppelt', () => {
    const holds = createWorkHolds();
    const { result } = withHolds(holds);
    act(() => {
      result.current.acquire({ orderId: ORDER_A, command: 'end' });
      result.current.acquire({ orderId: ORDER_B, command: 'end' });
    });

    act(() => result.current.release());
    expect(holds.isHeld()).toBe(false);
  });
});
