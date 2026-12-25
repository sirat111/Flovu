import { randomUUID } from 'node:crypto';
import { readTenantTransferPhone } from '@fluvo/core';
import {
  createRetellAgentAdmin,
  createRetellCallHistory,
  createRetellClient,
  createRetellFallbackAgentAdmin,
  createRetellProviderProbe,
  type RetellClient,
  type VoiceAgentSyncDeps,
  type VoiceModuleOptions,
  type VoiceProviderProbe,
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

export interface VoiceBackgroundParts {
  // Takte des Moduls `voice`: Abgleich, Drift-Abgleich und der Abgleich der Anrufe mit der Anrufliste.
  readonly module: VoiceModuleOptions;
  // Für den Wächter „antwortet der Anbieter?“.
  readonly probe: VoiceProviderProbe;
}

// Was im Server ohne Anfrage mit Retell spricht, alles über eine Verbindung und damit einen Begrenzer, denn Retell
// begrenzt je Konto.
export function voiceBackgroundOf(config: VoiceAdminConfig): VoiceBackgroundParts {
  const client = retellClientOf(config);
  const deps = voiceAgentSyncDepsOf(config, client);
  return {
    module: {
      sync: { deps },
      drift: { deps },
      callAudit: { history: createRetellCallHistory(client) },
    },
    probe: createRetellProviderProbe(client),
  };
}
