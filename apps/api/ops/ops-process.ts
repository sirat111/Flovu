import { assertDatabaseEnv } from '@fluvo/db';
import { MaintenanceSetupError } from '@fluvo/db/maintenance';

// Prozess-Rand der Betreiber-Skripte: Ausgabe und die Prüfung der Laufzeit-Umgebung mit den echten Werkzeugen.

type Env = Readonly<Record<string, string | undefined>>;

export const write =
  (stream: NodeJS.WriteStream) =>
  (text: string): void => {
    stream.write(`${text}\n`);
  };

// Vor `process.exit` muessen stdout und stderr geleert sein; an Windows-Pipes schreibt Node asynchron.
export function flush(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    stream.write('', () => {
      resolve();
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
