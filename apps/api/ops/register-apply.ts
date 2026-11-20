import { replayErasures } from '@fluvo/core';
import { pingDatabase, withTenant } from '@fluvo/db';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { readStreetSource } from './read-street-source.js';
import { MAX_REGISTER_LIST_BYTES, runRegisterApply } from './run-register-apply.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm register:apply --file <Liste|->`: holt nach einem Rueckspielen vor dem Start jede Loeschung aus dem
// Loeschregister nach (ADR 0066 Abschnitt 7). Laeuft als Laufzeitrolle unter `withTenant` und nur ueber einen lokalen
// Host oder im Betreiber-Container des Servers. Der Ablauf steht in `run-register-apply.ts`; hier werden nur die echten
// Ports eingesetzt.

let code: number;
try {
  code = await runRegisterApply(
    process.argv.slice(2),
    process.env,
    {
      readSource: (file) =>
        readStreetSource(file, { maxBytes: MAX_REGISTER_LIST_BYTES, stdin: process.stdin }),
      stdinIsInteractive: () => process.stdin.isTTY === true,
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      replay: (tenantId, input) =>
        withTenant(tenantId, (tx) => replayErasures(tx, input, { now: () => new Date() })),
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
