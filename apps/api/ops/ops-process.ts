import { assertDatabaseEnv } from '@fluvo/db';
import { MaintenanceSetupError } from '@fluvo/db/maintenance';

// Prozess-Rand der Betreiber-Skripte: Ausgabe und die Prüfung der Laufzeit-Umgebung mit den echten Werkzeugen.

type Env = Readonly<Record<string, string | undefined>>;

export { flush, write } from './ops-output.js';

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
