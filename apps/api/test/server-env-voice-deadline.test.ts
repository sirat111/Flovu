import { VOICE_CREATE_ORDER_DEADLINE_MS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { parseServerEnv } from '../src/server-env.js';
import { logVoiceDeadlineStartup, voiceInputsOf } from '../src/voice-env.js';

// Frist des Servers fuer `create_order` aus der Umgebung: `FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS`, ganze Millisekunden.
// Fehlt sie oder ist sie leer, gilt der Standard aus `@fluvo/schemas`. Gesetzt liegt sie zwischen 1 und dem Standard:
// Sie darf die Frist nur verkuerzen, nie verlaengern, denn die Pruefliste nimmt eine Wartezeit bei Retell schon ab
// Standard plus Abstand an, und eine laengere Frist liesse dann keinen Abstand. Eine kurze Frist ist erlaubt: Mit ihr
// laesst sich belegen, dass Retell nach einem 503 wiederholt. Die Meldung nennt nur den Namen der Variable, nie den Wert.

const NAME = 'FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS';
const LONGEST = VOICE_CREATE_ORDER_DEADLINE_MS;

function messageOf(env: NodeJS.ProcessEnv): string {
  try {
    parseServerEnv(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('parseServerEnv sollte werfen, hat aber eine Konfiguration geliefert');
}

describe('parseServerEnv: the deadline of create_order', () => {
  it('is the default of the schemas without the variable or with an empty one', () => {
    expect(parseServerEnv({}).voiceCreateOrderDeadlineMs).toBe(VOICE_CREATE_ORDER_DEADLINE_MS);
    expect(parseServerEnv({ [NAME]: '' }).voiceCreateOrderDeadlineMs).toBe(
      VOICE_CREATE_ORDER_DEADLINE_MS,
    );
  });

  it.each([1, 250, VOICE_CREATE_ORDER_DEADLINE_MS - 1])('accepts %i ms', (ms) => {
    expect(parseServerEnv({ [NAME]: String(ms) }).voiceCreateOrderDeadlineMs).toBe(ms);
  });

  it('accepts 6000 ms, the default, as the longest deadline', () => {
    expect(LONGEST).toBe(6_000);
    expect(parseServerEnv({ [NAME]: '6000' }).voiceCreateOrderDeadlineMs).toBe(6_000);
  });

  it.each([
    ['6001, longer than the default', '6001'],
    ['7000, which would leave Retell no margin', '7000'],
    ['0', '0'],
    ['negative', '-5'],
    ['no number', 'kurz'],
    ['a fraction', '1.5'],
    ['an exponent', '1e3'],
    ['blanks around it', ' 500 '],
  ])('refuses %s, naming the variable only', (_label, value) => {
    const message = messageOf({ [NAME]: value });
    expect(message).toContain(NAME);
    expect(message).not.toContain(value.trim());
  });
});

// Die Frist aus der Umgebung gilt nur fuer Test-Restaurants (`tenants.is_test`); die Route bekommt sie getrennt von der
// Frist aller anderen, die immer der Standard bleibt.
describe('voiceInputsOf: the deadline reaches the inputs of Retell', () => {
  const VOICE = {
    retellApiKeys: ['key_unecht_0123456789abcdef'],
    retellSourceIps: ['198.51.100.7'],
  };
  // Die Naehte des Eingangs vor dem Abheben; was sie lesen, prueft voice-retell-inbound-wiring.db.test.ts.
  const INBOUND = {
    isAiIntakeActive: expect.any(Function),
    readTransferPhone: expect.any(Function),
    isIntakeDeviceReachable: expect.any(Function),
  };

  it('hands the deadline from the environment to the route for test restaurants only', () => {
    const config = parseServerEnv({ [NAME]: '1' });
    expect(voiceInputsOf(VOICE, config)).toEqual({
      ...VOICE,
      inbound: INBOUND,
      testCreateOrderDeadlineMs: 1,
    });
  });

  it('hands no deadline for test restaurants on without the variable', () => {
    expect(voiceInputsOf(VOICE, parseServerEnv({}))).toEqual({ ...VOICE, inbound: INBOUND });
  });
});

// Eine abweichende Frist soll im Protokoll auffallen, auch wenn sie nur Test-Restaurants trifft; ohne Telefon-KI gilt
// sie fuer niemanden, dann bleibt die Warnung aus.
describe('logVoiceDeadlineStartup', () => {
  const VOICE = {
    retellApiKeys: ['key_unecht_0123456789abcdef'],
    retellSourceIps: ['198.51.100.7'],
  };

  function collect(): {
    readonly lines: string[];
    readonly log: Parameters<typeof logVoiceDeadlineStartup>[2];
  } {
    const lines: string[] = [];
    return {
      lines,
      log: {
        info: () => undefined,
        warn: (fields, message) => {
          lines.push(JSON.stringify({ ...fields, msg: message }));
        },
      },
    };
  }

  it('warns that a deadline from the environment applies to test restaurants only', () => {
    const { lines, log } = collect();
    logVoiceDeadlineStartup(VOICE, parseServerEnv({ [NAME]: '1' }), log);
    expect(lines).toHaveLength(1);
    const line: unknown = JSON.parse(lines[0] ?? '{}');
    expect(line).toMatchObject({
      event: 'voice.create_order_deadline',
      deadline_ms: 1,
      applies_to: 'test_tenants',
    });
    expect(Reflect.get(Object(line), 'msg')).toMatch(/test restaurants only/);
  });

  it('stays silent with the default deadline', () => {
    const { lines, log } = collect();
    logVoiceDeadlineStartup(VOICE, parseServerEnv({}), log);
    expect(lines).toEqual([]);
  });

  it('stays silent without the phone AI, even with the variable set', () => {
    const { lines, log } = collect();
    logVoiceDeadlineStartup(undefined, parseServerEnv({ [NAME]: '1' }), log);
    expect(lines).toEqual([]);
  });
});
