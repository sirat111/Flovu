import { randomBytes, randomUUID } from 'node:crypto';
import { createInvitation } from '@fluvo/core';
import { assertDatabaseEnv, pingDatabase } from '@fluvo/db';
import {
  createTenant,
  isDatabaseRejection,
  MaintenanceSetupError,
  openMaintenanceConnection,
  safeFailureSummary,
} from '@fluvo/db/maintenance';
import { runCreateTenant } from './run-create-tenant.js';

// `pnpm tenant:create`: legt ein leeres, echtes Restaurant mit leerer Karte an (ADR 0026
// Teilentscheidung 6-A) und stellt mit `--invite` die erste Inhaber-Einladung aus. Zerstoert nichts und
// laeuft deshalb auch auf der Pilot-Datenbank — aber nur ueber einen lokalen Host. Der Ablauf steht in
// `run-create-tenant.ts`; hier werden nur die echten Ports eingesetzt.

const write =
  (stream: NodeJS.WriteStream) =>
  (text: string): void => {
    stream.write(`${text}\n`);
  };

// Vor `process.exit` muessen stdout und stderr geleert sein; an Windows-Pipes schreibt Node asynchron.
function flush(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => {
    stream.write('', () => {
      resolve();
    });
  });
}

let code: number;
try {
  code = await runCreateTenant(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv: (env) => {
        try {
          assertDatabaseEnv(env);
        } catch (error) {
          // Die Pruefung der Pool-Umgebung nennt nur Variablennamen; als Einrichtungsfehler darf ihr Text
          // zum Betreiber.
          throw new MaintenanceSetupError(
            error instanceof Error ? error.message : 'Laufzeit-Umgebung ungueltig',
          );
        }
      },
      pingRuntime: pingDatabase,
      openConnection: openMaintenanceConnection,
      createTenant,
      createInvitation,
      isDatabaseRejection,
    },
    {
      now: () => new Date(),
      newId: () => randomUUID(),
      randomBytes: (size) => randomBytes(size),
    },
    { out: write(process.stdout), err: write(process.stderr) },
  );
} catch (error) {
  process.stderr.write(`Abbruch: ${safeFailureSummary(error)}\n`);
  code = 1;
}
await flush(process.stdout);
await flush(process.stderr);
// Der Laufzeit-Pool aus `withTenant` haelt sonst Verbindungen offen und der Prozess endete nicht.
process.exit(code);
