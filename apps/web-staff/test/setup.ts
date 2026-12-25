// Ohne @testing-library/jest-dom (Abhaengigkeit nicht freigegeben): nur der automatische Abbau
// des jsdom-Baums nach jedem Test, damit sich gerenderte Komponenten nicht zwischen Tests ueberlagern.
import { cleanup, configure } from '@testing-library/react';
import { afterEach, beforeAll } from 'vitest';
import { flushPendingEffects } from './flush-effects';
import { orderPages } from '../src/late/use-order-pages';
import { resetSheetHistoryState } from '../src/new-order/use-sheet-history';
import { historySnapshot, waitForHistoryQuiet } from './history-settle';

// Obergrenze fuer findBy/waitFor: Tests, die die ganze App einhaengen, brauchen unter Volllast
// (pnpm check, CI) gelegentlich mehr als die voreingestellte Sekunde. Gelingt die Erwartung frueher,
// endet das Warten sofort; die Grenze aendert also nur, wann ein echter Fehler gemeldet wird.
//
// Nach jedem findBy/waitFor zieht React seine Effekte nach (siehe `flush-effects.ts`): die Erwartung
// gilt schon, sobald das Zeichnen im DOM steht, die Effekte dieses Zeichnens laufen aber in einer eigenen
// Aufgabe. Ohne das liefe der Test unter Last in diese Lücke.
configure(({ asyncWrapper }) => ({
  asyncUtilTimeout: 3_000,
  asyncWrapper: async (callback) => {
    const result: unknown = await asyncWrapper(callback);
    await flushPendingEffects();
    return result;
  },
}));

// Wie im Betrieb, wo die nachgeladenen Seiten längst da sind, bis jemand tippt. Was davor gilt, prüfen eigene Tests mit
// `late-pages-double.ts`. Im Haken statt beim Einbinden, damit `vi.mock` einer Testdatei auch hier gilt.
beforeAll(async () => {
  await orderPages.load();
  // Der Lader wirft nie; ohne diese Prüfung fiele ein kaputter Import erst in den Tests und an fremder Stelle auf.
  if (orderPages.getState().kind !== 'ready') throw new Error('Nachgeladene Seiten fehlen im Test');
});

// Ein Schritt im Verlauf, den ein Test angestoßen, aber nicht abgewartet hat (etwa `history.back()` beim
// Schließen eines Blatts per Knopf), käme erst im nächsten Test an und veränderte dort Adresse und
// Ansicht. Das wird nicht still geheilt, sondern gemeldet: Der Test muss den Schritt selbst abwarten
// (`historySettled` aus `history-settle.ts`). Die Adresse wird trotzdem zurückgesetzt, damit nicht auch
// die folgenden Tests fehlschlagen.
//
// Geprüft wird nur nach Tests, die `back`, `forward` oder `go` aufgerufen haben (vermerkt über die
// Methoden des Prototyps; ein `vi.spyOn` auf `window.history` ruft sie weiterhin auf). Ein Abwarten
// nach jedem Test ließ unter Last Tests ohne Verlaufsbezug wackeln. Einen Schritt in der Warteschlange
// einer gefälschten Uhr sieht diese Prüfung nicht (siehe `history-settle.ts`).
let traversalRequested = false;

function noteTraversal<A extends unknown[]>(
  original: (this: History, ...args: A) => void,
): (this: History, ...args: A) => void {
  return function (this: History, ...args: A) {
    traversalRequested = true;
    original.apply(this, args);
  };
}

History.prototype.back = noteTraversal(History.prototype.back);
History.prototype.forward = noteTraversal(History.prototype.forward);
History.prototype.go = noteTraversal(History.prototype.go);

// Geprüft wird vor dem Abbau: Ein Schritt, den erst das Aushängen anstößt (etwa ein Blatt, das beim Aushängen seinen
// Eintrag zurücknimmt), ist nicht Schuld des Tests; er wird danach still abgewartet. Danach gilt auch der gemeinsame
// Merker „Rücksprung unterwegs“ nicht über den Test hinaus.
async function openStepOfTest(): Promise<Error | null> {
  if (!traversalRequested) return null;
  traversalRequested = false;
  const url = window.location.href;
  const state: unknown = window.history.state;
  const before = historySnapshot();
  await waitForHistoryQuiet();
  if (historySnapshot() === before) return null;
  window.history.replaceState(state, '', url);
  return new Error(
    'Test hat einen offenen Verlaufsschritt hinterlassen — im Test mit historySettled() abwarten',
  );
}

afterEach(async () => {
  const left = await openStepOfTest();
  cleanup();
  if (traversalRequested) {
    traversalRequested = false;
    await waitForHistoryQuiet();
  }
  resetSheetHistoryState();
  if (left !== null) throw left;
});
