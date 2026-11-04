import { useLayoutEffect, useState } from 'react';

// Gilt die Bildschirmtastatur als offen? Ein Browser meldet das nicht; erkennbar ist es nur daran, dass
// ein Eingabefeld den Fokus hat und die sichtbare Höhe deutlich geschrumpft ist.

// Gemessen am Pilot-Tablet (installierte App, quer): ohne Tastatur ≈ 755 px sichtbare Höhe, mit Tastatur
// ≈ 400 px. Die Grenze liegt dazwischen, mit Abstand zu beiden.
export const KEYBOARD_MAX_HEIGHT = 600;

// Eingaben dieser Typen öffnen keine Tastatur. Auswahl (`select`), Datum und Uhrzeit zählen bewusst als
// Feld, auch wenn sie am Gerät eher eine Auswahl als eine Tastatur zeigen: der Modus greift ohnehin nur,
// wenn das Fenster dabei niedrig ist (Tastatur, kleines Fenster oder Zoom).
const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'range',
  'color',
  'file',
  'image',
  'hidden',
]);

export function opensKeyboard(element: Element): boolean {
  if (element instanceof HTMLInputElement) {
    return !element.readOnly && !NON_TEXT_INPUT_TYPES.has(element.type);
  }
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLSelectElement) return true;
  const editable = element.getAttribute('contenteditable');
  return editable === '' || editable === 'true' || editable === 'plaintext-only';
}

export function isKeyboardOpen(activeElement: Element | null, viewportHeight: number): boolean {
  return (
    viewportHeight < KEYBOARD_MAX_HEIGHT && activeElement !== null && opensKeyboard(activeElement)
  );
}

// Die Tastatur geht erst kurz nach dem Fokus auf, nicht jedes Gerät meldet das als Größenänderung.
const SETTLE_AFTER_FOCUS_MS = 120;

// Nach einem Tipp kommen `mousedown` und `click` erst nach dem Loslassen, jeweils in eigenen Aufgaben
// des Browsers (gemessen in Chromium: wenige Millisekunden). Bleibt der Klick aus (Finger verrutscht),
// gilt der Zeiger spätestens nach dieser Zeit als losgelassen.
const RELEASE_WITHOUT_CLICK_MS = 300;

// Sichtbare Höhe in CSS-Pixeln der Seite. Der Zwei-Finger-Zoom verkleinert `visualViewport.height` um
// den Zoomfaktor, die Tastatur nicht: mit `scale` multipliziert bleibt nur, was die Tastatur wegnimmt.
// Ohne visualViewport oder bei einem unbrauchbaren Wert gilt `innerHeight`.
function visibleHeight(): number {
  // iOS legt die Tastatur über die Seite statt sie zu verkleinern; nur visualViewport sieht das.
  const viewport = window.visualViewport;
  const height = (viewport?.height ?? Number.NaN) * (viewport?.scale ?? 1);
  return Number.isFinite(height) && height > 0 ? height : window.innerHeight;
}

// Modus „Tastatur offen“, solange `enabled`. Geprüft wird beim Einschalten, bei jeder Größenänderung,
// beim Fokus sofort und kurz danach, und nach dem Verlassen eines Feldes erst, wenn der Fokuswechsel
// abgeschlossen ist — beim Wechsel von Feld zu Feld bleibt der Modus so ohne Flackern stehen.
//
// Solange ein Finger oder Zeiger unten ist, ändert ein Fokuswechsel den Modus nicht: der Tipp auf einen
// Knopf nimmt dem Feld den Fokus, und endete der Modus sofort, käme der Kopf zurück und der Knopf spränge
// unter dem Finger weg — der Klick träfe daneben. Bewertet wird erst, wenn der Klick durch ist; schließt
// die Tastatur am Gerät, endet der Modus ohnehin über die Größenänderung.
export function useKeyboardOpen(enabled: boolean): boolean {
  const [open, setOpen] = useState(false);

  // Im Layout-Effekt, damit schon das erste Bild nach dem Einschalten stimmt (sonst blitzen Kopf und
  // Leiste kurz auf, wenn der Fokus schon im Feld liegt).
  useLayoutEffect(() => {
    if (!enabled) return;
    let pointerHeld = false;
    const sync = () => setOpen(isKeyboardOpen(document.activeElement, visibleHeight()));
    const syncUnlessHeld = () => {
      if (!pointerHeld) sync();
    };
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (ms: number, run: () => void) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        run();
      }, ms);
      timers.add(timer);
    };
    const onFocusIn = () => {
      syncUnlessHeld();
      later(SETTLE_AFTER_FOCUS_MS, syncUnlessHeld);
    };
    const onFocusOut = () => later(0, syncUnlessHeld);
    // Jeder Druck zählt für sich: ein später Rückfall eines früheren Drucks lässt einen neuen nicht los.
    let press = 0;
    const releaseLater = (ms: number) => {
      const current = press;
      later(ms, () => {
        if (!pointerHeld || current !== press) return;
        pointerHeld = false;
        sync();
      });
    };
    const onPointerDown = () => {
      press += 1;
      pointerHeld = true;
    };
    const onPointerUp = () => releaseLater(RELEASE_WITHOUT_CLICK_MS);
    const onPointerCancel = () => releaseLater(0);
    const onClick = () => releaseLater(0);
    // Fensterwechsel, Rückkehr aus dem Hintergrund oder aus dem Verlauf: ein Finger, der unten war, kommt
    // nicht mehr hoch (kein `pointerup`), und die Tastatur kann inzwischen zu sein, ohne dass ein `resize`
    // ankam. Die Sperre fällt weg (ein noch ausstehender Rückfall gehört zu einem alten Druck und bleibt
    // wirkungslos), die Höhe wird neu bewertet.
    const reset = () => {
      press += 1;
      pointerHeld = false;
      sync();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') reset();
    };
    const viewport = window.visualViewport;

    // Beim Einstieg über einen Kopfknopf liegt der Fokus schon im Feld, bevor die Horcher hängen: wie
    // nach einem Fokus auch kurz danach noch einmal prüfen.
    sync();
    later(SETTLE_AFTER_FOCUS_MS, syncUnlessHeld);
    window.addEventListener('resize', sync);
    viewport?.addEventListener('resize', sync);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerCancel, true);
    document.addEventListener('click', onClick, true);
    window.addEventListener('blur', reset);
    window.addEventListener('pageshow', reset);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('resize', sync);
      viewport?.removeEventListener('resize', sync);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('pointercancel', onPointerCancel, true);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('blur', reset);
      window.removeEventListener('pageshow', reset);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      for (const timer of timers) clearTimeout(timer);
      setOpen(false);
    };
  }, [enabled]);

  return enabled && open;
}
