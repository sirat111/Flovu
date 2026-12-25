import { RetellPageSchema } from '@fluvo/schemas';
import type { VoiceProviderProbe } from '../../provider-probe.js';
import type { RetellClient } from './admin.js';

// Probe bei Retell: höchstens ein Agent aus der Liste des Kontos (`POST /v2/list-agents`, liest nur). Das deckt das Recht
// „Agent“ des Verwaltungs-Schlüssels ab; `/get-concurrency` wäre kleiner, aber die Doku nennt sein Recht nicht. Ohne
// Wiederholung, denn die nächste Probe wiederholt. Die Verbindung ist die gemeinsame (ein Begrenzer je Konto).

const PATH = '/v2/list-agents?limit=1';
const VOICE_ONLY = { filter_criteria: { channel: { type: 'string', op: 'eq', value: 'voice' } } };

export function createRetellProviderProbe(client: RetellClient): VoiceProviderProbe {
  return {
    provider: 'retell',
    async check() {
      const answer = await client.send('POST', PATH, VOICE_ONLY);
      if (!answer.ok) return answer;
      return RetellPageSchema.safeParse(answer.body).success
        ? { ok: true }
        : { ok: false, error: 'unexpected_response' };
    },
  };
}
