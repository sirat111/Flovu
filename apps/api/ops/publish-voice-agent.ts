import { pingDatabase } from '@fluvo/db';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { publishVoiceAgentForTenant } from './publish-voice-agent-write.js';
import { runPublishVoiceAgent } from './run-publish-voice-agent.js';
import { voiceAgentSyncDepsOf } from '../src/voice-sync-deps.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm voice:publish-agent --tenant <id>`: veröffentlicht den abgeglichenen Entwurf der Telefon-KI eines Restaurants
// bei Retell. Läuft als Laufzeitrolle unter `withTenant` und nur über einen lokalen Host. Der Ablauf steht in
// `run-publish-voice-agent.ts`; hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runPublishVoiceAgent(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      publish: (tenantId, config, options) =>
        publishVoiceAgentForTenant(tenantId, voiceAgentSyncDepsOf(config), options),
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
