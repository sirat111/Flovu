import { useEffect, useLayoutEffect, useRef } from 'react';
import { isClickWithoutTap } from './new-order/use-sheet-tap-guard';

// Ein Tipp soll nie treffen, was erst unter den Finger kam und niemand gesehen hat, etwa „Erledigt“, „Bestellung anlegen“
// oder „Quittieren“ der nächsten Bestellung. Verschluckt wird er am Dokument, bevor irgendein Knopf den Klick sieht; das
// Drücken davor nähme schon den Fokus mit. Zwei Fälle:
//
// 1. Der Tipp selbst wechselt, was offen ist (`shown`), und ein zweiter folgt. Als zweiter zählt jeder, den der Browser so
//    zählt (`detail` > 1), und an derselben Stelle einer, der dem vorigen binnen `DOUBLE_TAP_MS` folgt oder binnen
//    `UNSEEN_MS` nach dem Wechsel kommt; der kann lange nach dem Tipp liegen, wenn er auf den Server wartet. Den Abstand
//    messen die Tipps, nicht die Uhr: Zeichnet das Tablet lange, kommt der zweite erst danach an. Wer weiter so schnell
//    tippt, trifft auch später nichts. Jeder andere Tipp wirkt und beendet die Pause: Wer sofort „Rückgängig“ antippt,
//    meint es so. Auf nachrückende Knöpfe (Fall 2) gilt nur der Abstand: Am Rechner zählt der Browser auch zügige
//    Klicks im eigenen Takt als eine Folge.
// 2. Eine Reihe rückt nach (`moved`), auch ohne eigenen Tipp. Binnen `UNSEEN_MS` zählt kein Tipp auf das, was dabei seinen
//    Platz wechselt (`data-tap-moves`), gleich an welcher Stelle: Wer auf die zweite Zeile zielt, träfe die dritte.
//
// Ob jemand etwas sehen konnte, entscheidet das Aufsetzen: Liegt der Finger lange, kommt der Klick erst beim Abheben.
// Tastatur und Bedienhilfe wirken immer, und wer dazwischen etwas eingibt, tippt nicht doppelt.

// Kürzer als eine halbe Sekunde, damit zügige einzelne Tipps im eigenen Takt zählen.
export const DOUBLE_TAP_MS = 400;

// Schneller hat niemand etwas Neues gesehen und angetippt.
export const UNSEEN_MS = 300;

// Etwa eine Fingerbreite.
const SAME_SPOT_PX = 48;

interface Tap {
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

function isOnMovingRow(event: MouseEvent): boolean {
  return event.target instanceof Element && event.target.closest('[data-tap-moves]') !== null;
}

// `sinceChangeMs`: vom Wechsel bis zum Aufsetzen.
function isSecondOf(last: Tap, sinceChangeMs: number, event: MouseEvent): boolean {
  if (event.detail > 1 && !isOnMovingRow(event)) return true;
  if (Math.hypot(event.clientX - last.x, event.clientY - last.y) > SAME_SPOT_PX) return false;
  return event.timeStamp - last.atMs < DOUBLE_TAP_MS || sinceChangeMs < UNSEEN_MS;
}

// `shown` nennt, was gerade offen ist (Blatt, Ebene, Ansicht); was von selbst wechselt, gehört nicht hinein, sonst gehen
// schnelle Tipps auf Mengen verloren. `moved` nennt die Reihe, die nachrückt: Kennungen, durch Komma getrennt.
export function useTapPause(shown: string, moved = ''): void {
  const lastTapRef = useRef<Tap | null>(null);
  const pressedAtRef = useRef<number | null>(null);
  // Zeitpunkte des Wechsels und des Nachrückens, auf der Zeitachse der Tipps.
  const changedAtRef = useRef<number | null>(null);
  const movedAtRef = useRef<number | null>(null);
  const movedRef = useRef('');

  // In der Fangphase am Dokument, damit der Tipp beim Wechsel schon bekannt ist.
  useEffect(() => {
    const forget = () => {
      lastTapRef.current = null;
      changedAtRef.current = null;
    };
    const onPointerDown = (event: PointerEvent) => {
      pressedAtRef.current = event.timeStamp;
    };
    const onPress = (event: MouseEvent) => {
      const isClick = event.type === 'click';
      if (isClick && isClickWithoutTap(event)) {
        forget();
        return;
      }
      const pressedAtMs = pressedAtRef.current ?? event.timeStamp;
      const last = lastTapRef.current;
      const changedAtMs = changedAtRef.current;
      const movedAtMs = movedAtRef.current;
      const isSecond =
        last !== null && changedAtMs !== null && isSecondOf(last, pressedAtMs - changedAtMs, event);
      const isUnseen =
        movedAtMs !== null && pressedAtMs - movedAtMs < UNSEEN_MS && isOnMovingRow(event);
      if (isSecond || isUnseen) {
        event.preventDefault();
        event.stopPropagation();
      } else {
        changedAtRef.current = null;
      }
      if (isClick) {
        pressedAtRef.current = null;
        lastTapRef.current = { x: event.clientX, y: event.clientY, atMs: event.timeStamp };
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('mousedown', onPress, true);
    document.addEventListener('click', onPress, true);
    document.addEventListener('keydown', forget, true);
    document.addEventListener('beforeinput', forget, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('mousedown', onPress, true);
      document.removeEventListener('click', onPress, true);
      document.removeEventListener('keydown', forget, true);
      document.removeEventListener('beforeinput', forget, true);
    };
  }, []);

  useLayoutEffect(() => {
    changedAtRef.current = lastTapRef.current === null ? null : performance.now();
  }, [shown]);

  useLayoutEffect(() => {
    const before = movedRef.current;
    movedRef.current = moved;
    if (moved === '') return;
    // Kommt hinten etwas dazu oder fällt dort etwas weg, bleibt alles davor, wo es war.
    const isOnlyAtTheEnd = before !== '' && (moved.startsWith(before) || before.startsWith(moved));
    if (!isOnlyAtTheEnd) movedAtRef.current = performance.now();
  }, [moved]);
}
