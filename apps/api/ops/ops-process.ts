import { assertDatabaseEnv } from '@fluvo/db';
import { MaintenanceSetupError } from '@fluvo/db/maintenance';

// Prozess-Rand der Betreiber-Skripte: Ausgabe und die Prüfung der Laufzeit-Umgebung mit den echten Werkzeugen.

type Env = Readonly<Record<string, string | undefined>>;

export const write =
  (stream: NodeJS.WriteStream) =>
  (text: string): void => {
    stream.write(`${text}\n`);
  };

// Vor `process.exit` muessen stdout und stderr geleert sein; an Windows-Pipes schreibt Node asynchron. Ergebnis: der
// Fehler, falls das Schreiben bis hierher scheiterte (etwa EPIPE, weil der Leser der Pipe weg ist), sonst `undefined`.
// Wer es nicht braucht, wartet wie bisher nur.
export function flush(stream: NodeJS.WritableStream): Promise<Error | undefined> {
  return new Promise((resolve) => {
    stream.write('', (error) => {
      resolve(error ?? undefined);
    });
  });
}

export function assertRuntimeEnv(env: Env): void {
  try {
    assertDatabaseEnv(env);
  } catch (error) {
    // Die Pruefung der Pool-Umgebung nennt nur Variablennamen; als Einrichtungsfehler darf ihr Text
    // zum Betreiber.
    throw new MaintenanceSetupError(
      error instanceof Error ? error.message : 'Laufzeit-Umgebung ungueltig',
    );
  }
}
