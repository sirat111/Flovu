import { submissionSignal, subscribeSubmissionSignal } from '../new-order/submission-signal';
import { startAppUpdate, type AppUpdate } from './app-update';
import { registerServiceWorker } from './register';
import type { WorkHolds } from './work-holds';

// Einbindung im Browser. Das Absturz-Signal zählt neben den Merkzetteln: stürzt die ganze App ab, sind die
// Merkzettel losgelassen, die äußerste Fehlergrenze warnt aber noch vor einer ungeklärten Anlage oder einer
// offenen Eingabe; ein selbsttätiges Neuladen wischte diese Warnung weg.
export function startBrowserAppUpdate(holds: WorkHolds, reload: () => void): AppUpdate | null {
  if (!('serviceWorker' in navigator)) return null;
  return startAppUpdate({
    container: navigator.serviceWorker,
    registration: registerServiceWorker(),
    isBusy: () => holds.isHeld() || submissionSignal() !== 'none',
    subscribeBusy: (listener) => {
      const stopHolds = holds.subscribe(listener);
      const stopSignal = subscribeSubmissionSignal(listener);
      return () => {
        stopHolds();
        stopSignal();
      };
    },
    reload,
    // Nur Tatsache und Fehlerobjekt, keine Personendaten; ohne Netz gehört das zum Betrieb.
    reportError: (error) => console.error('Prüfung auf neue App-Fassung fehlgeschlagen', error),
  });
}
