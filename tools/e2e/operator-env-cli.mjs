// Erster Schritt des Ende-zu-Ende-Servers mit Umgebungsdatei: bricht mit Exit-Code 1 und einer Meldung ab, wenn die
// Einstellungen des Betreiber-Bereichs fehlen — bevor Testdaten und Builds laufen.
import { assertNoLegacyEnv } from '../legacy-env/legacy-env.mjs';
import { checkOperatorE2eEnv } from './operator-env.mjs';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

const result = checkOperatorE2eEnv(process.env);
if (!result.ok) {
  process.stderr.write(`\n${result.message}\n\n`);
  process.exitCode = 1;
}
