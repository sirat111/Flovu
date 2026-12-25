import type { OrderCheckPort, TenantCheckPortOptions } from '@fluvo/module-voice';
import {
  VOICE_CREATE_ORDER_DEADLINE_MS,
  VOICE_FUNCTION_DEADLINE_MS,
  type CreateOrderCheck,
} from '@fluvo/schemas';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { movableClock } from './helpers/clock.js';
import {
  RETELL_FUNCTIONS_URL,
  RETELL_KEYS,
  RETELL_SOURCE_IPS,
  collectingLog,
  logEntries,
  postRetell,
  retellCall,
} from './helpers/retell.js';

// Die Frist von `create_order` und die Testmarke des Restaurants, ohne Datenbank: Meldet das Anlegen ein
// Test-Restaurant, ersetzt die Route die Frist von 6 s durch die kurze Frist fuer Test-Restaurants, ab Eingang. Das
// gilt nur, solange die alte Frist laeuft und die Antwort noch nicht feststeht; jeder Aufruf bekommt genau eine Antwort,
// und nach ihr laeuft kein Zeitgeber mehr. Die Fristen laufen ueber eine `sleep`, die der Test von Hand ablaufen laesst;
// die Dauer seit Eingang bleibt 0, jede Frist kommt so ungekuerzt bei `sleep` an. Erfundene Kennungen.

const T0 = new Date('2026-12-01T10:00:00.000Z');
const TS = T0.getTime();
const SHORT_MS = 1;
const AGENT = 'agent_frist_erfunden';

type Mark = NonNullable<TenantCheckPortOptions['onTestMark']>;

interface Timer {
  readonly ms: number;
  readonly signal: AbortSignal;
  // Das Versprechen, das `sleep` zurueckgibt; ein Test kann sich dahinter einreihen.
  readonly elapsed: Promise<void>;
  readonly expire: () => void;
  done: boolean;
}

const QUOTE_UNKNOWN: CreateOrderCheck = { outcome: 'quote_unknown', next_step: 'hand_to_human' };

// Ein Port, der nur `create_order` kennt; jede andere Funktion waere ein Fehler im Aufbau.
function portWith(createOrder: OrderCheckPort['createOrder']): OrderCheckPort {
  const unused = (): Promise<never> =>
    Promise.reject(new Error('Testaufbau: nur create_order erwartet'));
  return {
    checkMenuItem: unused,
    checkDeliveryAddress: unused,
    checkOpeningState: unused,
    findKnownCustomer: unused,
    expectsContactName: unused,
    isRestaurantPhone: unused,
    saveQuote: unused,
    supersedeQuotes: unused,
    openCallbackTicket: unused,
    createOrder,
  };
}

interface Harness {
  readonly app: FastifyInstance;
  readonly timers: readonly Timer[];
  readonly lines: readonly string[];
  readonly order: () => Promise<LightMyRequestResponse>;
  // Die Marke, die die Route dem letzten Anlegen mitgegeben hat.
  readonly mark: () => Mark | undefined;
}

// `work` ist das Anlegen; es bekommt den Empfaenger der Marke und die bisher gestarteten Zeitgeber.
function harness(
  work: (mark: Mark | undefined, timers: readonly Timer[]) => Promise<CreateOrderCheck>,
): Harness {
  const timers: Timer[] = [];
  const lines: string[] = [];
  let lastMark: Mark | undefined;
  const sleep = (ms: number, signal: AbortSignal): Promise<void> => {
    let resolve: () => void = () => undefined;
    const elapsed = new Promise<void>((done) => {
      resolve = done;
    });
    const timer: Timer = {
      ms,
      signal,
      elapsed,
      expire: () => {
        timer.done = true;
        resolve();
      },
      done: false,
    };
    timers.push(timer);
    return elapsed;
  };
  const app = buildApp({
    deps: movableClock(T0).deps,
    log: collectingLog(lines),
    voice: {
      retellApiKeys: RETELL_KEYS,
      retellSourceIps: RETELL_SOURCE_IPS,
      elapsedMs: () => 0,
      sleep,
      testCreateOrderDeadlineMs: SHORT_MS,
      resolveAgent: async () => ({ tenant_id: randomUUID(), role: 'order' }),
      checkPortFor: (_tenantId, hooks) =>
        portWith(async () => {
          lastMark = hooks.onTestMark;
          return work(hooks.onTestMark, timers);
        }),
    },
  });
  const order = (): Promise<LightMyRequestResponse> =>
    postRetell(app, RETELL_FUNCTIONS_URL, {
      raw: JSON.stringify({
        name: 'create_order',
        args: { quote_id: randomUUID() },
        call: retellCall(`call_frist_${randomUUID()}`, AGENT),
      }),
      ts: TS,
    });
  return { app, timers, lines, order, mark: () => lastMark };
}

// Ein Durchlauf der Ereignisschleife: Was schon ansteht, ist danach erledigt. Keine Wartezeit.
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

// Ein Versprechen, das der Test von Hand erfuellt.
function gate(): { readonly passed: Promise<void>; readonly open: () => void } {
  let open: () => void = () => undefined;
  const passed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { passed, open };
}

function find(timers: readonly Timer[], ms: number): Timer {
  const timer = timers.find((candidate) => candidate.ms === ms && !candidate.signal.aborted);
  if (timer === undefined) throw new Error(`Testaufbau: keine laufende Frist von ${String(ms)} ms`);
  return timer;
}

const openTimers = (timers: readonly Timer[]): readonly Timer[] =>
  timers.filter((timer) => !timer.done && !timer.signal.aborted);

const startedMs = (timers: readonly Timer[]): readonly number[] => timers.map((timer) => timer.ms);

const unavailableLines = (lines: readonly string[]) =>
  logEntries(lines).filter((entry) => entry['event'] === 'voice.order_unavailable');

const answers = (lines: readonly string[]) =>
  logEntries(lines).filter((entry) => entry['msg'] === 'request completed');

// Fehlerzeilen ab Stufe `error`, etwa eine zweite Antwort auf dieselbe Anfrage oder ein spaeter Fehler.
const errorLines = (lines: readonly string[]) =>
  logEntries(lines).filter((entry) => Number(entry['level']) >= 50);

describe('POST /api/voice/retell/functions — create_order replaces its deadline for a test restaurant', () => {
  it('replaces the deadline; when the work finishes first there is one answer and no open timer', async () => {
    const h = harness(async (mark) => {
      mark?.(true);
      await settle();
      return QUOTE_UNKNOWN;
    });
    try {
      const res = await h.order();

      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('quote_unknown');
      expect(startedMs(h.timers)).toEqual([
        VOICE_FUNCTION_DEADLINE_MS,
        VOICE_CREATE_ORDER_DEADLINE_MS,
        SHORT_MS,
      ]);
      expect(openTimers(h.timers)).toEqual([]);
      expect(answers(h.lines)).toHaveLength(1);
      expect(unavailableLines(h.lines)).toEqual([]);
      expect(errorLines(h.lines)).toEqual([]);
    } finally {
      await h.app.close();
    }
  });

  it('keeps the old deadline when it has passed before the mark: 503 naming 6 s', async () => {
    const late = gate();
    const h = harness(async (mark, timers) => {
      const old = find(timers, VOICE_CREATE_ORDER_DEADLINE_MS);
      // Die Marke kommt, sobald die alte Frist abgelaufen ist, noch bevor die Route darauf antwortet.
      void old.elapsed.then(() => {
        mark?.(true);
      });
      old.expire();
      await late.passed;
      return QUOTE_UNKNOWN;
    });
    try {
      const res = await h.order();

      expect(res.statusCode).toBe(503);
      expect(unavailableLines(h.lines)).toEqual([
        expect.objectContaining({
          reason: 'deadline',
          deadline_ms: VOICE_CREATE_ORDER_DEADLINE_MS,
        }),
      ]);
      expect(startedMs(h.timers)).not.toContain(SHORT_MS);

      late.open();
      await settle();
      expect(startedMs(h.timers)).not.toContain(SHORT_MS);
      expect(openTimers(h.timers)).toEqual([]);
      expect(answers(h.lines)).toHaveLength(1);
    } finally {
      await h.app.close();
    }
  });

  it('ignores a mark that arrives after the answer', async () => {
    const h = harness(async () => QUOTE_UNKNOWN);
    try {
      const res = await h.order();
      expect(res.statusCode).toBe(200);
      const before = startedMs(h.timers);

      h.mark()?.(true);
      await settle();

      expect(h.mark()).toBeDefined();
      expect(startedMs(h.timers)).toEqual(before);
      expect(openTimers(h.timers)).toEqual([]);
      expect(answers(h.lines)).toHaveLength(1);
      expect(unavailableLines(h.lines)).toEqual([]);
    } finally {
      await h.app.close();
    }
  });

  it('answers 503 naming the short deadline once it runs out; a late finish adds no second answer or 503 line', async () => {
    const late = gate();
    let finished: () => void = () => undefined;
    const workDone = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const h = harness(async (mark, timers) => {
      mark?.(true);
      find(timers, SHORT_MS).expire();
      await late.passed;
      finished();
      return QUOTE_UNKNOWN;
    });
    try {
      const res = await h.order();

      expect(res.statusCode).toBe(503);
      expect(unavailableLines(h.lines)).toEqual([
        expect.objectContaining({ reason: 'deadline', deadline_ms: SHORT_MS }),
      ]);
      const linesAtAnswer = h.lines.length;

      late.open();
      await workDone;
      await settle();

      // Nach der Antwort steht nur noch die Ergebniszeile des Anlegens selbst im Protokoll: keine zweite Antwort, keine
      // zweite 503-Zeile, kein Fehler.
      const afterAnswer = logEntries(h.lines.slice(linesAtAnswer));
      expect(afterAnswer.map((entry) => entry['event'])).toEqual(['voice.check']);
      expect(answers(h.lines)).toHaveLength(1);
      expect(unavailableLines(h.lines)).toHaveLength(1);
      expect(openTimers(h.timers)).toEqual([]);
    } finally {
      await h.app.close();
    }
  });

  it('keeps the deadline of 6 s when the mark says it is no test restaurant', async () => {
    const h = harness(async (mark) => {
      mark?.(false);
      await settle();
      return QUOTE_UNKNOWN;
    });
    try {
      const res = await h.order();

      expect(res.statusCode).toBe(200);
      expect(startedMs(h.timers)).toEqual([
        VOICE_FUNCTION_DEADLINE_MS,
        VOICE_CREATE_ORDER_DEADLINE_MS,
      ]);
      expect(openTimers(h.timers)).toEqual([]);
    } finally {
      await h.app.close();
    }
  });

  it('gives one answer when the mark arrives twice', async () => {
    const h = harness(async (mark) => {
      mark?.(true);
      mark?.(true);
      await settle();
      return QUOTE_UNKNOWN;
    });
    try {
      const res = await h.order();

      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('quote_unknown');
      expect(answers(h.lines)).toHaveLength(1);
      expect(unavailableLines(h.lines)).toEqual([]);
      expect(errorLines(h.lines)).toEqual([]);
      expect(openTimers(h.timers)).toEqual([]);
    } finally {
      await h.app.close();
    }
  });
});
