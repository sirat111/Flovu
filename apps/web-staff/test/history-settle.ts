// Testhelfer: wartet einen angestoßenen Schritt im Verlauf ab (`history.back()`, etwa wenn ein Blatt per
// Knopf schließt). jsdom führt ihn in zwei hintereinander eingereihten Aufgaben aus: die erste bestimmt
// das Ziel, die zweite setzt Adresse und Zustand und löst `popstate` aus. Bleiben Adresse und Zustand
// zwei Aufgaben in Folge gleich, ist also kein Schritt mehr unterwegs. Die Obergrenze verhindert nur ein
// endloses Warten, falls sich der Verlauf immer weiter bewegt.
//
// Gewartet wird auf echte Aufgaben; `setImmediate` wird beim Laden festgehalten, bevor ein Test die Uhr
// fälscht. Läuft eine gefälschte Uhr, reiht jsdom den Schritt in deren Warteschlange ein — den sieht
// dieser Helfer nicht; dort liefert ihn ein Uhrschritt (`vi.advanceTimersByTimeAsync`).
import { act } from '@testing-library/react';

const realSetImmediate = setImmediate;

const QUIET_TASKS = 2;
const MAX_TASKS = 10;

function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    realSetImmediate(resolve);
  });
}

// Adresse und Zustand als vergleichbarer Stand.
export function historySnapshot(): string {
  return `${window.location.href} ${JSON.stringify(window.history.state)}`;
}

// Ohne `act`: für den Abbau nach dem Test, wenn nichts mehr eingehängt ist.
export async function waitForHistoryQuiet(): Promise<void> {
  let last = historySnapshot();
  let quiet = 0;
  for (let task = 0; task < MAX_TASKS && quiet < QUIET_TASKS; task += 1) {
    await nextTask();
    const now = historySnapshot();
    if (now === last) {
      quiet += 1;
    } else {
      quiet = 0;
      last = now;
    }
  }
}

// Im Test: React verarbeitet das `popstate` innerhalb von `act`.
export async function historySettled(): Promise<void> {
  await act(async () => {
    await waitForHistoryQuiet();
  });
}

// Die Zurück-Taste des Geräts.
export async function goBack(): Promise<void> {
  await act(async () => {
    window.history.back();
    await Promise.resolve();
  });
  await historySettled();
}
