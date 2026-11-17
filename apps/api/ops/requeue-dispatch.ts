import { requeueFailedDispatch } from '@fluvo/core';
import { assertDatabaseEnv, pingDatabase, withTenant } from '@fluvo/db';
import { MaintenanceSetupError, safeFailureSummary } from '@fluvo/db/maintenance';
import { runRequeueDispatch } from './run-requeue-dispatch.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm dispatch:requeue --tenant <id> --order <id>`: stoesst die gescheiterten Zustellungen einer
// Bestellung wieder an (ADR 0056 Punkt 8). Laeuft als Laufzeitrolle unter `withTenant` und nur ueber
// einen lokalen Host. Der Ablauf steht in `run-requeue-dispatch.ts`; hier werden nur die echten Ports
// eingesetzt.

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
  code = await runRequeueDispatch(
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
      requeue: (tenantId, orderId) =>
        withTenant(tenantId, (tx) => requeueFailedDispatch(tx, { order_id: orderId })),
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
