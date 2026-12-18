import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

// Eingaben im Terminal eines laufenden Vorfuehr-Servers: Buchstabe und Enter loest eine Handlung aus. Der Server haengt
// nicht daran: Eine geschlossene oder kaputte Eingabe beendet nur das Zuhoeren.

export type DemoKeyResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface DemoKey {
  readonly key: string;
  // Was dabei entsteht, etwa „neue KI-Bestellung“.
  readonly label: string;
  run(): Promise<DemoKeyResult>;
}

async function outcomeOf(key: DemoKey): Promise<string> {
  try {
    const result = await key.run();
    return result.ok ? 'angelegt' : `nicht angelegt (${result.error})`;
  } catch (error) {
    // Nur die Fehlerklasse: Eine Meldung kann Verbindungsdaten tragen.
    return `nicht angelegt (${error instanceof Error ? error.name : 'unbekannt'})`;
  }
}

export function listenForDemoKeys(
  input: Readable,
  keys: readonly DemoKey[],
  print: (text: string) => void,
): void {
  const hint = `Vorführung: ${keys.map(({ key, label }) => `„${key}“ + Enter = ${label}`).join(', ')}.`;
  // Ohne `output` bleibt das Terminal im Zeilenmodus, und Strg+C beendet den Server wie sonst.
  const lines = createInterface({ input });
  // readline reicht einen Lesefehler der Eingabe weiter; ohne Zuhoerer beendete er den ganzen Server.
  lines.on('error', () => {
    lines.close();
  });
  lines.on('line', (line) => {
    const typed = line.trim().toLowerCase();
    if (typed === '') return;
    const key = keys.find((entry) => entry.key === typed);
    if (key === undefined) {
      print(hint);
      return;
    }
    void outcomeOf(key).then((outcome) => {
      print(`Vorführung: ${key.label} ${outcome}.`);
    });
  });
  print(hint);
}
