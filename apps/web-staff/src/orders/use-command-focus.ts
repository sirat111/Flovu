import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { OpenOrderListItem } from '@fluvo/schemas';
import type { Layer } from './end-actions';

// Fokus nach einem Befehl. Er wird erst gesetzt, wenn die Ebene zu ist bzw. die neue Liste steht: die
// auslösende Zeile verschwindet oft mit dem neuen Stand, und ein Fokus davor ginge ins Leere.

export type ListPhase = 'loading' | 'reloading' | 'ready' | 'failed';

interface ListInput {
  readonly listPhase: ListPhase;
  // Nur als Auslöser: eine neue Liste ist der Moment für den Fokus in der Spalte.
  readonly orders: readonly OpenOrderListItem[];
  readonly contentRef: RefObject<HTMLElement | null>;
}

// `layer`: die offene Ebene, `null`, wenn keine offen ist.
export function useCommandFocus(layer: Layer | null, { listPhase, orders, contentRef }: ListInput) {
  // Ziel, sobald keine Ebene mehr offen ist (Auslöser oder „Neu laden").
  const focusAfterRef = useRef<HTMLElement | null>(null);
  // Nach Quittieren in einer Zeile: die Zeilen danach in „Quittieren", Kandidaten für den Fokus.
  const laneFocusRef = useRef<readonly string[] | null>(null);
  // Fokus nach einem Befehl auch dann setzen, wenn keine Ebene offen war (Quittieren).
  const [focusRequest, setFocusRequest] = useState(0);
  const requestFocus = useCallback(() => setFocusRequest((n) => n + 1), []);

  // Kann im selben Zug der Pflicht-Hinweis aufgehen (`deferFocusRef`), wartet das Ziel bis nach allen Effekten: Geht er
  // auf, nimmt er es weg (`focusAfterRef` leer) und setzt den Fokus selbst; sonst gilt es wie sonst.
  const deferFocusRef = useRef(false);
  useEffect(() => {
    if (layer !== null) return;
    const target = focusAfterRef.current;
    const focus = () => {
      if (focusAfterRef.current !== target) return;
      focusAfterRef.current = null;
      if (target !== null && target.isConnected) target.focus();
    };
    if (!deferFocusRef.current) {
      focus();
      return;
    }
    deferFocusRef.current = false;
    queueMicrotask(focus);
  }, [layer, focusRequest]);

  // Verschwindet nach einem Befehl die Zeile, in der der Fokus lag, geht er auf den nächsten
  // Quittieren-Knopf der Spalte, sonst auf ihre Überschrift. Liegt er woanders (Blatt, Leiste),
  // bleibt er dort. Im Layout-Effekt: Ein `useEffect` zur vorigen Liste kann noch ausstehen und verbrauchte die
  // Kandidaten, solange die quittierte Zeile dasteht.
  useLayoutEffect(() => {
    const later = laneFocusRef.current;
    if (later === null || listPhase === 'loading' || listPhase === 'reloading') return;
    laneFocusRef.current = null;
    const root = contentRef.current;
    if (listPhase !== 'ready' || root === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const next =
      later
        .map((id) => root.querySelector<HTMLElement>(`[data-ack-id="${id}"]`))
        .find((el) => el !== null) ?? root.querySelector<HTMLElement>('.lane--ack h2');
    next?.focus();
  }, [listPhase, orders, contentRef]);

  // Ein Ziel ohne Warten: Ein früheres Warten auf den Pflicht-Hinweis gilt dafür nicht.
  const focusAfter = useCallback((target: HTMLElement | null) => {
    focusAfterRef.current = target;
    deferFocusRef.current = false;
  }, []);

  return { focusAfterRef, deferFocusRef, focusAfter, laneFocusRef, requestFocus };
}
