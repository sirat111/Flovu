import { randomUUID } from 'node:crypto';
import { createRetellAgentAdmin, type VoiceAgentSyncDeps } from '@fluvo/module-voice';
import type { VoiceAdminConfig } from './voice-env.js';

// Die echten Ports des Abgleichs für den Takt im Server und die Betreiber-Befehle: Retell über das `fetch` der Plattform,
// Uhr und Zufall des Prozesses.
export function voiceAgentSyncDepsOf(config: VoiceAdminConfig): VoiceAgentSyncDeps {
  return {
    admin: createRetellAgentAdmin({
      apiKey: config.apiKey,
      fetch: globalThis.fetch,
      now: () => Date.now(),
    }),
    serverBaseUrl: config.serverBaseUrl,
    autoPublish: config.autoPublish,
    now: () => new Date(),
    newLeaseToken: () => randomUUID(),
  };
}
