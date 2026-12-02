import { pingDatabase } from '@fluvo/db';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { registerVoiceAgentForTenant } from './register-voice-agent-write.js';
import { runRegisterVoiceAgent } from './run-register-voice-agent.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm voice:register-agent --tenant <id> --agent <Agent-ID>`: ordnet einen Agenten von Retell einem Restaurant zu,
// damit dessen Anrufe dort ankommen. Laeuft als Laufzeitrolle unter `withTenant` und nur ueber einen lokalen Host. Der
// Ablauf steht in `run-register-voice-agent.ts`; hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runRegisterVoiceAgent(
    process.argv.slice(2),
    process.env,
    { assertRuntimeEnv, pingRuntime: pingDatabase, register: registerVoiceAgentForTenant },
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
