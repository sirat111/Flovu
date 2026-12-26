// Der Browser des Ende-zu-Ende-Laufs. Chromium fährt alle Fälle; WebKit, die Grundlage von Safari, nur eine kleine
// Auswahl der wichtigsten Abläufe (wöchentlich, .github/workflows/weekly.yml).

const BROWSER_VARIABLE = 'E2E_BROWSER';
const BROWSERS = ['chromium', 'webkit'];

/** Dateinamen unter `e2e/`: Hülle, Anmelden, Bestellung aufnehmen, ändern und durch die Übersicht führen. */
export const WEBKIT_SPECS = [
  'shell.spec.ts',
  'anmelden.spec.ts',
  'neue-bestellung.spec.ts',
  'bestellung-aendern.spec.ts',
  'uebersicht.spec.ts',
];

/** @param {Readonly<Record<string, string | undefined>>} env */
export function e2eBrowserFrom(env) {
  const name = env[BROWSER_VARIABLE] ?? '';
  if (name === '') return 'chromium';
  if (!BROWSERS.includes(name)) {
    throw new Error(`${BROWSER_VARIABLE} muss eines von ${BROWSERS.join(', ')} sein.`);
  }
  return name;
}
