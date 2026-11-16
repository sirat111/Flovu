import { reportClientError } from '../error-report/client-error-report';

// Registrierung des Service Workers in einer eigenen Datei (kein Inline-Skript, damit eine
// strenge CSP nach ADR 0035 moeglich ist). Bewusst die native Browser-API statt `virtual:pwa-register`, damit kein
// weiteres Paket (workbox-window) in das Client-Bundle gezogen wird (keine weiteren
// Pakete ohne Freigabe). Die Datei sw.js erzeugt vite-plugin-pwa beim Build. Ein Fehler wird gemeldet, nie
// verschluckt (Regel: kein leeres catch); personen-/audiofrei (nur Tatsache und Fehlerobjekt). Die
// Registrierung geht hinaus, damit `app-update.ts` neue Fassungen erkennt; `null` heißt: es gibt keine.
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);

  const register = (): Promise<ServiceWorkerRegistration | null> =>
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
      console.error('Service-Worker-Registrierung fehlgeschlagen', error);
      // An den Meldeweg nur der Fehlertyp aus fester Liste, nie das Fehlerobjekt (ADR 0060).
      reportClientError('client.unexpected', { error, route: 'app' });
      return null;
    });

  // Erst nach dem Laden registrieren, damit die erste Anzeige nicht verzoegert wird. Ist die Seite
  // schon fertig geladen, sofort — sonst wuerde das load-Ereignis nie mehr kommen und die Registrierung
  // bliebe still aus.
  if (document.readyState === 'complete') return register();
  return new Promise((resolve) => {
    window.addEventListener('load', () => resolve(register()), { once: true });
  });
}
