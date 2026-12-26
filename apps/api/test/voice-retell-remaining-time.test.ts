import type { OrderCheckPort } from '@fluvo/module-voice';
import { VOICE_CREATE_ORDER_DEADLINE_MS, VOICE_FUNCTION_DEADLINE_MS } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { CheckPortHooks } from '../src/routes/voice-retell-functions.js';
import { movableClock } from './helpers/clock.js';
import {
  collectingLog,
  postRetell,
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  retellCall,
} from './helpers/retell.js';

// Was die Route dem Port als Restzeit nennt: die Frist der Funktion ab Eingang der Anfrage. Die Uhr stellt der Test, die
// Fristen laufen nie ab. Ohne Datenbank, erfundene Kennungen.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TEST_DEADLINE_MS = 3_000;
const SPENT_BEFORE_MS = 1_200;

// Laesst einen Aufruf bis zum Port laufen und gibt zurueck, was `read` dort liest. Das Nachschlagen des Agenten
// verbraucht `SPENT_BEFORE_MS`.
async function atPort(
  name: string,
  read: (hooks: CheckPortHooks, spend: (ms: number) => void) => readonly number[],
): Promise<readonly number[]> {
  let elapsed = 50_000;
  let seen: readonly number[] = [];
  const reached = new Error('Test: Port erreicht');
  const app = buildApp({
    deps: movableClock(T0).deps,
    log: collectingLog([]),
    voice: {
      retellApiKeys: RETELL_KEYS,
      retellSourceIps: RETELL_SOURCE_IPS,
      elapsedMs: () => elapsed,
      sleep: () => new Promise(() => undefined),
      testCreateOrderDeadlineMs: TEST_DEADLINE_MS,
      resolveAgent: async () => {
        elapsed += SPENT_BEFORE_MS;
        return { tenant_id: randomUUID(), role: 'order' };
      },
      checkPortFor: (_tenantId, hooks) => {
        const stop = async (): Promise<never> => {
          seen = read(hooks, (ms) => (elapsed += ms));
          throw reached;
        };
        const port: OrderCheckPort = {
          checkMenuItem: stop,
          checkDeliveryAddress: stop,
          checkOpeningState: stop,
          findKnownCustomer: stop,
          expectsContactName: stop,
          isRestaurantPhone: stop,
          saveQuote: stop,
          supersedeQuotes: stop,
          openCallbackTicket: stop,
          createOrder: stop,
        };
        return port;
      },
    },
  });
  try {
    await postRetell(app, RETELL_FUNCTIONS_URL, {
      raw: JSON.stringify({
        name,
        args: name === 'create_order' ? { quote_id: randomUUID() } : { reason: 'other' },
        call: retellCall(`call_restzeit_${randomUUID()}`, 'agent_restzeit_erfunden'),
      }),
      ts: T0.getTime(),
    });
  } finally {
    await app.close();
  }
  return seen;
}

describe('POST /api/voice/retell/functions — the time left for the port', () => {
  it('counts the deadline of create_order from the arrival of the request', async () => {
    const seen = await atPort('create_order', (hooks, spend) => {
      const first = hooks.remainingMs();
      spend(800);
      return [first, hooks.remainingMs()];
    });
    expect(seen).toEqual([
      VOICE_CREATE_ORDER_DEADLINE_MS - SPENT_BEFORE_MS,
      VOICE_CREATE_ORDER_DEADLINE_MS - SPENT_BEFORE_MS - 800,
    ]);
  });

  it('follows the shorter deadline of a test restaurant', async () => {
    const seen = await atPort('create_order', (hooks) => {
      hooks.onTestMark?.(true);
      return [hooks.remainingMs()];
    });
    expect(seen).toEqual([TEST_DEADLINE_MS - SPENT_BEFORE_MS]);
  });

  it('counts the deadline of the checks for a callback ticket', async () => {
    const seen = await atPort('escalate_to_human', (hooks) => [hooks.remainingMs()]);
    expect(seen).toEqual([VOICE_FUNCTION_DEADLINE_MS - SPENT_BEFORE_MS]);
  });
});
