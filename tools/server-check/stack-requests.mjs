// HTTPS-Anfragen von `pnpm check:server-stack` (stack.mjs) an den Türsteher: unter welchem Rechnernamen, mit welcher
// Absender-Angabe. Eigene Datei, weil auch der Absender von außen (outside-sender.mjs) mit denselben Angaben fragt.
import https from 'node:https';

// Rechnername der Wegwerf-Aufstellung (FLOVU_PUBLIC_HOST). Unter `.localhost` erfunden: Browser leiten ihn
// auf den eigenen Rechner, so ist die Vorführung (`--serve`) ohne Eintrag in der hosts-Datei erreichbar.
export const HOST = 'app.fluvo-check.localhost';
// Eigener Name des Betreiber-Bereichs (FLOVU_OPERATOR_HOST, ADR 0071 Punkt 1). Nicht unter `.localhost`: Das
// Programm-Image läuft als Produktion und lehnt einen lokalen Betreiber-Namen dort ab.
export const OPERATOR_HOST = 'betrieb.fluvo-check.test';
// Die Absender-Angabe jeder Anfrage: gefälscht und erkennbar erfunden.
export const SPOOFED = '203.0.113.66';
// Abstand zweier Versuche, wo auf eine Antwort oder einen Zustand gewartet wird.
export const POLL_MS = 1_000;

export function httpsGet(
  host,
  port,
  { agent, family, hostHeader = HOST, servername, path = '/api/health' } = {},
) {
  return new Promise((resolve) => {
    const request = https.request(
      {
        host,
        port,
        path,
        // Der Türsteher zeigt ohne Domain sein eigenes Zertifikat; geprüft wird hier der Weg, nicht TLS.
        rejectUnauthorized: false,
        headers: { host: hostHeader, 'x-forwarded-for': SPOOFED },
        timeout: 10_000,
        // Ohne Angabe nimmt Node den Namen aus der Host-Kopfzeile (SNI); '' schickt keinen.
        ...(servername === undefined ? {} : { servername }),
        ...(agent === undefined ? {} : { agent }),
        ...(family === undefined ? {} : { family }),
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      },
    );
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(0));
    request.end();
  });
}
