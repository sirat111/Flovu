// Testhelfer: zieht Effekte nach, die React nach einem Zeichnen noch schuldet. Während `findBy`/`waitFor`
// läuft React außerhalb von `act`: Es schreibt erst ins DOM und führt `useEffect` dann in einer eigenen
// Aufgabe seines Schedulers aus. Die Erwartung des Tests gilt schon nach dem Schreiben, und Testing
// Library gibt danach nur eine `setTimeout(0)`-Runde Zeit. Ist der Timer unter Last vor der Aufgabe des
// Schedulers dran, liefe der Test vor den Effekten weiter: Ein Takt ginge ins Leere, die Adresse stünde
// noch auf dem alten Pfad.
//
// Vor jedem neuen Zeichnen führt React alle offenen Effekte aus, auch die eines anderen Baums. Deshalb
// zeichnet der Helfer einen eigenen leeren Baum neu; `act` arbeitet dann alles ab, was die Effekte
// auslösen. Ein leeres `act` gäbe dem Scheduler nur etwas mehr Zeit und hinge an der Reihenfolge der
// Aufgaben.
import { act } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';

let root: Root | null = null;

export async function flushPendingEffects(): Promise<void> {
  const flushRoot = (root ??= createRoot(document.createElement('div')));
  await act(async () => {
    flushRoot.render(null);
    await Promise.resolve();
  });
}
