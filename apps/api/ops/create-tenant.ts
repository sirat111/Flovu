import { randomBytes, randomUUID } from 'node:crypto';
import { createInvitation } from '@fluvo/core';
import { pingDatabase } from '@fluvo/db';
import {
  createTenant,
  isDatabaseRejection,
  openMaintenanceConnection,
  safeFailureSummary,
} from '@fluvo/db/maintenance';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { readFirstLine } from './read-first-line.js';
import { runCreateTenant } from './run-create-tenant.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm tenant:create`: legt ein leeres, echtes Restaurant mit leerer Karte an (ADR 0026
// Teilentscheidung 6-A) und stellt mit `--invite` die erste Inhaber-Einladung aus; mit `--test` traegt es die
// Testmarke (ADR 0069, ADR 0070 Punkt 6). Zerstoert nichts und
// laeuft deshalb auch auf der Pilot-Datenbank — aber nur ueber einen lokalen Host. Der Ablauf steht in
// `run-create-tenant.ts`; hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runCreateTenant(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      openConnection: openMaintenanceConnection,
      createTenant,
      createInvitation,
      isDatabaseRejection,
      readTransferPhone: () =>
        readFirstLine(process.stdin, process.stderr, 'Zweite Nummer zum Durchstellen: '),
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
