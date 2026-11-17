import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEGACY_ENV_NAMES } from '../legacy-env/legacy-env.mjs';

// Der Deploy-Befehl läuft auf dem Server ohne Node und liest die alten Einstellungsnamen (ADR 0063) aus
// einer Textdatei, ein Name je Zeile. Sie muss genau die Liste der Werkzeuge enthalten.
const LIST = fileURLToPath(new URL('../../deploy/server/legacy-env-names.txt', import.meta.url));

describe('the list of old names for the deploy command', () => {
  it('holds exactly the names of the tools list, one per line', () => {
    const lines = readFileSync(LIST, 'utf8')
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'));
    expect(lines.every((line) => /^FLUVO_[A-Z0-9_]+$/.test(line))).toBe(true);
    expect(new Set(lines).size).toBe(lines.length);
    expect([...lines].sort()).toEqual([...LEGACY_ENV_NAMES].sort());
  });
});
