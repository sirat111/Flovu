// Registrierung des Service Workers in einer eigenen Datei (kein Inline-Skript, damit eine
// strenge CSP nach ADR 0035 moeglich ist). Bewusst die native Browser-API statt `virtual:pwa-register`, damit kein
// weiteres Paket (workbox-window) in das Client-Bundle gezogen wird (keine weiteren
// Pakete ohne Freigabe). Die Datei sw.js erzeugt vite-plugin-pwa beim Build. Ein Fehler wird gemeldet, nie
// verschluckt (Regel: kein leeres catch); personen-/audiofrei (nur Tatsache und Fehlerobjekt).
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;

  const register = (): void => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((error: unknown) => {
      console.error('Service-Worker-Registrierung fehlgeschlagen', error);
    });
  };

  // Erst nach dem Laden registrieren, damit die erste Anzeige nicht verzoegert wird. Ist die Seite
  // schon fertig geladen, sofort — sonst wuerde das load-Ereignis nie mehr kommen und die Registrierung
  // bliebe still aus.
  if (document.readyState === 'complete') {
    register();
    return;
  }
  window.addEventListener('load', register, { once: true });
}
