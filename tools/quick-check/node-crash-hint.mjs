// Node 24 vor 24.16 stürzt unter Windows selten ab, wenn ein Programm eine Verbindung zum eigenen Rechner öffnet
// (Fehler in libuv 1.51, behoben mit nodejs/node#62561). Im Testlauf sieht das aus wie ein roter Test ohne Meldung.
const FIXED_IN = { major: 24, minor: 16 };

/**
 * Hinweis für einen roten Lauf, wenn dieser Rechner den Fehler haben kann, sonst `undefined`.
 * @param {{ platform: string, version: string }} process
 */
export function nodeCrashHint({ platform, version }) {
  const [major, minor] = version.slice(1).split('.').map(Number);
  if (platform !== 'win32' || major !== FIXED_IN.major || minor >= FIXED_IN.minor) return undefined;
  return (
    `Hinweis: Steht oben „Worker exited unexpectedly“ mit Code 3221226505, ist die dort genannte Testdatei ` +
    `wahrscheinlich an einem Fehler von Node ${version} unter Windows abgestürzt und damit nicht geprüft: neu laufen ` +
    `lassen. Andere rote Tests bleiben rot. Behoben ab Node ${FIXED_IN.major}.${FIXED_IN.minor} ` +
    `(docs/entwicklung.md, Abschnitt 3).`
  );
}
