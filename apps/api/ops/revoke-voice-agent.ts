import { pingDatabase } from '@fluvo/db';
import { safeFailureSummary } from '@fluvo/db/maintenance';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { assertRuntimeEnv, flush, write } from './ops-process.js';
import { revokeVoiceAgentForTenant } from './revoke-voice-agent-write.js';
import { runRevokeVoiceAgent } from './run-revoke-voice-agent.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `pnpm voice:revoke-agent --tenant <id> --agent <Agent-ID>`: widerruft einen Agenten von Retell bei einem Restaurant
// endgueltig. Laeuft als Laufzeitrolle unter `withTenant` und nur ueber einen lokalen Host. Der Ablauf steht in
// `run-revoke-voice-agent.ts`; hier werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runRevokeVoiceAgent(
    process.argv.slice(2),
    process.env,
    {
      assertRuntimeEnv,
      pingRuntime: pingDatabase,
      revoke: (tenantId, agentId) => revokeVoiceAgentForTenant(tenantId, agentId, new Date()),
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
