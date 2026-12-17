import { Agent, get, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import type { TenantSignalNotice, TenantSignals, TenantSignalSubscriber } from '@fluvo/db';
import type { FastifyInstance } from 'fastify';
import type { Ticker } from '../../src/dispatch-loop.js';

// Helfer der Tests fuer `GET /api/live/stream`: ein Empfaenger ueber einen echten HTTP-Port, ein Takt von Hand und eine
// Signalquelle ohne Datenbank. Gewartet wird nur auf Ereignisse.

export interface OpenedLine {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  // Namen der bisher angekommenen Ereignisse.
  events(): readonly string[];
  text(): string;
  // Wartet, bis insgesamt so viele Ereignisse da sind.
  received(count: number): Promise<readonly string[]>;
  // Wartet auf das Ende, gleich ob geordnet oder abgerissen.
  readonly ended: Promise<void>;
  // Der Empfaenger geht weg.
  leave(): void;
}

export async function listenLocally(app: FastifyInstance): Promise<number> {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('Testaufbau: kein Port');
  return address.port;
}

function eventsIn(text: string): string[] {
  return text
    .split('\n\n')
    .slice(0, -1)
    .flatMap((block) => /^event: (.*)$/m.exec(block)?.[1] ?? []);
}

export async function openLine(
  port: number,
  headers: Record<string, string> = {},
): Promise<OpenedLine> {
  // Wie ein Browser: Er laesst die Verbindung nach der Antwort offen, der Server muss sie selbst beenden.
  const agent = new Agent({ keepAlive: true });
  const request = get({
    host: '127.0.0.1',
    port,
    path: '/api/live/stream',
    agent,
    headers,
  });
  // Ein abgerissenes Ende meldet sich auch hier; es zaehlt als `ended`.
  request.on('error', () => undefined);
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    request.once('response', resolve);
    request.once('error', reject);
  });
  response.on('error', () => undefined);
  let text = '';
  let wake: () => void = () => undefined;
  let over = false;
  // Nicht `once` aus node:events: Das wirft, wenn die Leitung abreisst.
  const ended = new Promise<void>((resolve) => {
    response.once('close', () => {
      over = true;
      wake();
      resolve();
    });
  });
  response.setEncoding('utf8');
  response.on('data', (chunk: string) => {
    text += chunk;
    wake();
  });
  return {
    status: response.statusCode ?? 0,
    headers: response.headers,
    events: () => eventsIn(text),
    text: () => text,
    async received(count) {
      while (eventsIn(text).length < count) {
        if (over) throw new Error(`Leitung endete nach ${eventsIn(text).length} Ereignissen`);
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      return eventsIn(text);
    },
    ended,
    leave: () => {
      request.destroy();
      agent.destroy();
    },
  };
}

export interface TickerByHand {
  readonly ticker: Ticker;
  scheduled(): readonly number[];
  // Loest alle mit dieser Dauer geplanten Takte aus und wartet, bis sie fertig sind.
  fire(delayMs: number): Promise<void>;
}

export function tickerByHand(): TickerByHand {
  let entries: { readonly tick: () => Promise<void>; readonly delayMs: number }[] = [];
  return {
    ticker: {
      schedule(tick, delayMs) {
        const entry = { tick, delayMs };
        entries.push(entry);
        return () => {
          entries = entries.filter((candidate) => candidate !== entry);
        };
      },
    },
    scheduled: () => entries.map((entry) => entry.delayMs),
    async fire(delayMs) {
      const due = entries.filter((entry) => entry.delayMs === delayMs);
      if (due.length === 0) throw new Error(`Testaufbau: kein Takt mit ${delayMs} ms`);
      entries = entries.filter((entry) => entry.delayMs !== delayMs);
      await Promise.all(due.map((entry) => entry.tick()));
    },
  };
}

export interface FakeSignals {
  readonly signals: TenantSignals;
  readonly calls: readonly string[];
  subscriberCount(): number;
  signal(tenantId: string): void;
  // Verbindung weg: beendet alle Abos wie die echte; `restore` nimmt wieder welche an.
  lose(): void;
  restore(): void;
  notice(notice: TenantSignalNotice): void;
  create(onNotice: (notice: TenantSignalNotice) => void): TenantSignals;
}

export function fakeSignals(): FakeSignals {
  let up = true;
  let onNotice: (notice: TenantSignalNotice) => void = () => undefined;
  const calls: string[] = [];
  const entries = new Set<{
    readonly tenantId: string;
    readonly subscriber: TenantSignalSubscriber;
  }>();
  const signals: TenantSignals = {
    start: () => void calls.push('start'),
    stop: async () => void calls.push('stop'),
    isUp: () => up,
    subscribe(tenantId, subscriber) {
      if (!up) return null;
      const entry = { tenantId, subscriber };
      entries.add(entry);
      return () => void entries.delete(entry);
    },
  };
  return {
    signals,
    calls,
    subscriberCount: () => entries.size,
    signal(tenantId) {
      for (const entry of [...entries]) {
        if (entry.tenantId === tenantId) entry.subscriber.onSignal();
      }
    },
    lose() {
      up = false;
      const ended = [...entries];
      entries.clear();
      for (const entry of ended) entry.subscriber.onLost();
    },
    restore() {
      up = true;
    },
    notice: (notice) => onNotice(notice),
    create(handler) {
      onNotice = handler;
      return signals;
    },
  };
}
