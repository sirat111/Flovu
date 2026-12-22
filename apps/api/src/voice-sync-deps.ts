import { randomUUID } from 'node:crypto';
import { readTenantTransferPhone } from '@fluvo/core';
import {
  createRetellAgentAdmin,
  createRetellCallHistory,
  createRetellClient,
  createRetellFallbackAgentAdmin,
  type RetellClient,
  type VoiceAgentSyncDeps,
  type VoiceModuleOptions,
} from '@fluvo/module-voice';
import type { VoiceAdminConfig } from './voice-env.js';

// Die Verbindung zu Retell mit dem Verwaltungs-Schlüssel: über das `fetch` der Plattform und die Uhr des Prozesses.
function retellClientOf(config: VoiceAdminConfig): RetellClient {
  return createRetellClient({
    apiKey: config.apiKey,
    fetch: globalThis.fetch,
    now: () => Date.now(),
  });
}

// Die echten Ports des Abgleichs für den Takt im Server und die Betreiber-Befehle: Retell über die hereingereichte
// Verbindung (ohne Angabe eine eigene), Uhr und Zufall des Prozesses. Der Notfall-Agent läuft über dieselbe Verbindung
// (ein Begrenzer, denn Retell begrenzt je Konto); seine zweite Nummer liest der Kern unter dem Tenant der Sitzung.
export function voiceAgentSyncDepsOf(
  config: VoiceAdminConfig,
  client: RetellClient = retellClientOf(config),
): VoiceAgentSyncDeps {
  return {
    admin: createRetellAgentAdmin(client),
    serverBaseUrl: config.serverBaseUrl,
    autoPublish: config.autoPublish,
    now: () => new Date(),
    newLeaseToken: () => randomUUID(),
    fallback: {
      admin: createRetellFallbackAgentAdmin(client),
      readTransferNumber: (tx) => readTenantTransferPhone(tx),
    },
  };
}

// Die Takte des Moduls `voice` im Server: Abgleich, Drift-Abgleich und der Abgleich der Anrufe mit der Anrufliste, alle
// über eine Verbindung und damit einen Begrenzer, denn Retell begrenzt je Konto.
export function voiceModuleOptionsOf(config: VoiceAdminConfig): VoiceModuleOptions {
  const client = retellClientOf(config);
  const deps = voiceAgentSyncDepsOf(config, client);
  return {
    sync: { deps },
    drift: { deps },
    callAudit: { history: createRetellCallHistory(client) },
  };
}
