import { pingDatabase } from '@fluvo/db';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { restoreVoiceAgentForTenant } from './restore-voice-agent-write.js';
import { runRestoreVoiceAgent } from './run-restore-voice-agent.js';
import { voiceAgentSyncDepsOf } from '../src/voice-sync-deps.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm voice:restore-agent --tenant <id>`: stellt die vorige veröffentlichte Fassung der Telefon-KI eines Restaurants
// wieder her. Läuft als Laufzeitrolle unter `withTenant` und nur über einen lokalen Host. Der Ablauf steht in
// `run-restore-voice-agent.ts`; hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runRestoreVoiceAgent(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      restore: (tenantId, config) =>
        restoreVoiceAgentForTenant(tenantId, voiceAgentSyncDepsOf(config)),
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
