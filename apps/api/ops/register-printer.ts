import { randomBytes } from 'node:crypto';
import { pingDatabase } from '@fluvo/db';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { registerPrinterForTenant } from './register-printer-write.js';
import { runRegisterPrinter } from './run-register-printer.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm printer:register --tenant <id> [--label <text>]`: meldet einen Drucker fuer ein Restaurant an und gibt
// Geraete-ID und Schluessel einmal aus, fuer den CloudPRNT-Zugang am Drucker (ADR 0058). Laeuft als Laufzeitrolle
// unter `withTenant` und nur ueber einen lokalen Host. Der Ablauf steht in `run-register-printer.ts`; hier werden nur
// die echten Ports eingesetzt.

let code: number;
try {
  code = await runRegisterPrinter(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      register: (tenantId, label) =>
        registerPrinterForTenant(tenantId, label, {
          now: () => new Date(),
          randomBytes: (size) => randomBytes(size),
        }),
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
