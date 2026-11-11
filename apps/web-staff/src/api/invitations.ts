import { RedeemInvitationResponseSchema } from '@fluvo/schemas';
import type { TransportSignal } from '../connectivity/transport-signal';
import { DEFAULT_TIMEOUT_MS, readParsed, timedRequest } from './http';

// Einlösen der Einladung (ADR 0050, ADR 0026 Punkt 4). Token und PIN stehen nur im JSON-Body, nie in der
// URL. 409 und 400 sind dieselbe Ablehnung: die Seite verrät nicht, ob ein Link je gegolten hat. Geworfen wird
// nichts.

export type RedeemResult =
  | { readonly status: 'ok'; readonly deviceToken: string }
  | { readonly status: 'invalid' }
  | { readonly status: 'throttled' }
  | { readonly status: 'network' }
  | { readonly status: 'timeout' }
  | { readonly status: 'error' };

export interface InvitationsApi {
  redeem(token: string, pin: string): Promise<RedeemResult>;
}

export function createInvitationsApi(
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  transport?: TransportSignal,
): InvitationsApi {
  return {
    redeem(token, pin) {
      return timedRequest(
        fetchImpl,
        '/api/invitations/redeem',
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token, pin }),
        },
        timeoutMs,
        async (res): Promise<RedeemResult> => {
          if (res.status === 200) {
            const parsed = await readParsed(res, RedeemInvitationResponseSchema);
            return parsed === undefined
              ? { status: 'error' }
              : { status: 'ok', deviceToken: parsed.device_token };
          }
          if (res.status === 409 || res.status === 400) return { status: 'invalid' };
          if (res.status === 429) return { status: 'throttled' };
          return { status: 'error' };
        },
        undefined,
        transport,
      );
    },
  };
}
