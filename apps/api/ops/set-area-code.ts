import { pingDatabase } from '@fluvo/db';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { runSetAreaCode } from './run-set-area-code.js';
import { setAreaCodeForTenant } from './set-area-code-write.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm tenant:area-code --tenant <id> --area-code <30|none>`: setzt die Ortsvorwahl eines Restaurants und stellt die
// Rufnummern-Schluessel seines Bestands um (E16, ADR 0066 Nachtrag 2026-12-11). Laeuft als Laufzeitrolle unter
// `withTenant` und nur ueber einen lokalen Host. Der Ablauf steht in `run-set-area-code.ts`; hier werden nur die echten
// Ports eingesetzt.

let code: number;
try {
  code = await runSetAreaCode(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      setAreaCode: (tenantId, areaCode) =>
        setAreaCodeForTenant(tenantId, areaCode, { now: () => new Date() }),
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
