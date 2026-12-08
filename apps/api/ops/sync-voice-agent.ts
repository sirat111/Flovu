import { pingDatabase } from '@fluvo/db';
import { createVoiceAgent } from '@fluvo/module-voice';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { runSyncVoiceAgent } from './run-sync-voice-agent.js';
import { voiceAgentSyncDepsOf } from '../src/voice-sync-deps.js';
import { syncVoiceAgentForTenant } from './sync-voice-agent-write.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm voice:sync-agent --tenant <id> [--create]`: legt die Telefon-KI eines Restaurants bei Retell als Entwurf an oder
// gleicht sie mit Karte und Profil ab. Veröffentlicht nichts. Läuft als Laufzeitrolle unter `withTenant` und nur über
// einen lokalen Host. Der Ablauf steht in `run-sync-voice-agent.ts`; hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runSyncVoiceAgent(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      create: (tenantId, config) => createVoiceAgent(voiceAgentSyncDepsOf(config), tenantId),
      sync: (tenantId, config) => syncVoiceAgentForTenant(tenantId, voiceAgentSyncDepsOf(config)),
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
