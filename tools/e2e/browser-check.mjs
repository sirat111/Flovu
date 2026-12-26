// Startprobe des Test-Browsers vor `playwright test`. Playwright prüft den Browser erst im ersten Fall —
// nach dem Einspielen der Testdaten und dem Bau des Servers — und meldet einen fehlenden Browser dann in
// jedem Fall einzeln. Diese Probe startet ihn einmal vorab und bricht sofort mit dem Nachlade-Befehl ab.
// Aufgerufen über browser-check-cli.mjs; hier nur die prüfbare Logik.

const INSTALL_COMMAND = 'pnpm exec playwright install';

/**
 * Erste Zeile einer Fehlermeldung ohne Pfade: Was vor `ms-playwright` oder im Benutzerordner steht,
 * enthält den Benutzernamen und gehört nicht in die Ausgabe.
 * @param {unknown} error
 * @param {string} homeDir
 */
function describeError(error, homeDir) {
  const text = error instanceof Error ? error.message : String(error);
  let line = (text.split(/\r?\n/, 1)[0] ?? '').trim();
  line = line.replace(/\S*ms-playwright[\\/]/gi, '…/');
  if (homeDir) line = line.split(homeDir).join('~');
  return line;
}

/**
 * Startet den Browser über `launch` und schließt ihn wieder.
 * Ergebnis: `{ ok: true }` oder `{ ok: false, message }` mit einer Meldung für Menschen.
 * @param {{ launch: () => Promise<{ close: () => Promise<void> }>, version: string, homeDir?: string, browser?: string }} options
 * @returns {Promise<{ ok: true } | { ok: false, message: string }>}
 */
export async function checkBrowser({ launch, version, homeDir = '', browser: name = 'chromium' }) {
  let browser;
  try {
    browser = await launch();
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (text.includes("Executable doesn't exist")) {
      // Nur der Ordnername, nicht der ganze Pfad: der enthält den Benutzerordner.
      const folder = /((?:chromium|webkit)[\w-]*-\d+)/.exec(text)?.[1];
      return {
        ok: false,
        message:
          `Der Test-Browser für Playwright ${version} fehlt${folder ? ` (${folder})` : ''}.\n` +
          `Nachladen mit: ${INSTALL_COMMAND} ${name}\n` +
          'Danach den Lauf erneut starten.',
      };
    }
    return {
      ok: false,
      message: `Der Test-Browser für Playwright ${version} startet nicht: ${describeError(error, homeDir)}`,
    };
  }
  try {
    await browser.close();
  } catch (error) {
    return {
      ok: false,
      message: `Der Test-Browser für Playwright ${version} lässt sich nicht schließen: ${describeError(error, homeDir)}`,
    };
  }
  return { ok: true };
}
