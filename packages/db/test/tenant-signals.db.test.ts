import { randomUUID } from 'node:crypto';
import { createServer, type Socket } from 'node:net';
import type { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { notifyTenantChanged, TENANT_CHANGED_CHANNEL } from '../src/tenant-changed.js';
import {
  createTenantSignals,
  type TenantSignalNotice,
  type TenantSignals,
} from '../src/tenant-signals.js';
import { withTenant } from '../src/with-tenant.js';
import { closeQuietly, connectApp } from './helpers/db-clients.js';
import { type DbLinkProxy, startDbLinkProxy } from './helpers/db-link-proxy.js';
import { signalBarrier } from './helpers/tenant-signals.js';

// Die lauschende Verbindung der Live-Meldung (ADR 0076 Punkt 3) gegen echtes PostgreSQL als `fluvo_app`. NOTIFY umgeht
// RLS: Was ein Restaurant hoert, entscheidet allein die Verteilung hier. Zeitgeber reicht der Test herein und loest sie
// selbst aus; gewartet wird nur auf Ereignisse.

const PROBE_MS = 15_000;
const PROBE_TIMEOUT_MS = 5_000;

interface ManualSchedule {
  readonly schedule: (run: () => void, delayMs: number) => () => void;
  pending(): readonly number[];
  // Wartet, bis ein Zeitgeber mit dieser Dauer geplant ist.
  planned(delayMs: number): Promise<void>;
  fire(delayMs: number): void;
}

function manualSchedule(): ManualSchedule {
  let entries: { readonly run: () => void; readonly delayMs: number }[] = [];
  let waiting: { readonly delayMs: number; readonly resolve: () => void }[] = [];
  const isPlanned = (delayMs: number) => entries.some((entry) => entry.delayMs === delayMs);
  return {
    schedule(run, delayMs) {
      const entry = { run, delayMs };
      entries.push(entry);
      for (const waiter of waiting) if (waiter.delayMs === delayMs) waiter.resolve();
      waiting = waiting.filter((waiter) => waiter.delayMs !== delayMs);
      return () => {
        entries = entries.filter((candidate) => candidate !== entry);
      };
    },
    pending: () => entries.map((entry) => entry.delayMs),
    planned: (delayMs) =>
      isPlanned(delayMs)
        ? Promise.resolve()
        : new Promise((resolve) => waiting.push({ delayMs, resolve })),
    fire(delayMs) {
      const entry = entries.find((candidate) => candidate.delayMs === delayMs);
      if (entry === undefined) throw new Error(`Testaufbau: kein Zeitgeber mit ${delayMs} ms`);
      entries = entries.filter((candidate) => candidate !== entry);
      entry.run();
    },
  };
}

interface Listener {
  readonly signals: TenantSignals;
  readonly clock: ManualSchedule;
  readonly notices: TenantSignalNotice[];
  // Wartet auf die naechste noch nicht abgeholte Meldung dieser Art.
  next(kind: TenantSignalNotice['kind']): Promise<TenantSignalNotice>;
}

function listener(): Listener {
  const clock = manualSchedule();
  const notices: TenantSignalNotice[] = [];
  const unread: TenantSignalNotice[] = [];
  let wake: () => void = () => undefined;
  const signals = createTenantSignals({
    schedule: clock.schedule,
    onNotice: (notice) => {
      notices.push(notice);
      unread.push(notice);
      wake();
    },
  });
  return {
    signals,
    clock,
    notices,
    async next(kind) {
      for (;;) {
        const index = unread.findIndex((notice) => notice.kind === kind);
        const [found] = index < 0 ? [] : unread.splice(index, 1);
        if (found !== undefined) return found;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
}

const changed = (tenantId: string) => withTenant(tenantId, notifyTenantChanged);

describe('tenant signals', () => {
  const env = { ...process.env };
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  let running: Listener[] = [];
  let proxy: DbLinkProxy | undefined;
  let observer: Client | undefined;

  beforeEach(() => {
    running = [];
  });

  afterEach(async () => {
    for (const { signals } of running) await signals.stop();
    await proxy?.close();
    proxy = undefined;
    await closeQuietly(observer);
    observer = undefined;
    process.env = { ...env };
  });

  function newListener(): Listener {
    const created = listener();
    running.push(created);
    return created;
  }

  async function connected(): Promise<Listener> {
    const created = newListener();
    created.signals.start();
    await created.next('connected');
    return created;
  }

  // Eine Verbindung, deren Leitung der Test stoeren kann; Pool und Beobachter gehen weiter direkt zur Datenbank.
  async function connectedThroughProxy(): Promise<Listener> {
    proxy = await startDbLinkProxy({
      host: env['PGHOST'] ?? 'localhost',
      port: Number(env['PGPORT'] ?? '5432'),
    });
    process.env['PGHOST'] = '127.0.0.1';
    process.env['PGPORT'] = String(proxy.port);
    const created = newListener();
    process.env = { ...env };
    created.signals.start();
    await created.next('connected');
    return created;
  }

  function hear(signals: TenantSignals, tenantId: string) {
    const heard = { signals: 0, lost: 0 };
    const unsubscribe = signals.subscribe(tenantId, {
      onSignal: () => {
        heard.signals += 1;
      },
      onLost: () => {
        heard.lost += 1;
      },
    });
    return { heard, unsubscribe };
  }

  describe('delivery', () => {
    it('signals after the commit, not before it and not after a rollback', async () => {
      const { signals } = await connected();
      const a = hear(signals, tenantA).heard;

      await withTenant(tenantA, async (tx) => {
        await notifyTenantChanged(tx);
        await signalBarrier(signals);
        expect(a.signals).toBe(0);
      });
      await signalBarrier(signals);
      expect(a.signals).toBe(1);

      await expect(
        withTenant(tenantA, async (tx) => {
          await notifyTenantChanged(tx);
          throw new Error('zurueck');
        }),
      ).rejects.toThrow('zurueck');
      await signalBarrier(signals);
      expect(a.signals).toBe(1);
    });

    it('carries nothing but the tenant id', async () => {
      observer = await connectApp();
      await observer.query(`listen ${TENANT_CHANGED_CHANNEL}`);
      const payloads: (string | undefined)[] = [];
      const arrived = new Promise<void>((resolve) => {
        observer?.on('notification', (message) => {
          // Andere Testdateien schicken auf demselben Kanal; gesucht ist die eigene Kennung.
          if (message.payload?.includes(tenantA) !== true) return;
          payloads.push(message.payload);
          resolve();
        });
      });
      await changed(tenantA);
      await arrived;
      expect(payloads).toEqual([tenantA]);
    });

    it('folds several changes of one transaction into one signal', async () => {
      const { signals } = await connected();
      const a = hear(signals, tenantA).heard;
      await withTenant(tenantA, async (tx) => {
        await notifyTenantChanged(tx);
        await tx.transaction((inner) => notifyTenantChanged(inner));
        await notifyTenantChanged(tx);
      });
      await signalBarrier(signals);
      expect(a.signals).toBe(1);
    });

    it('never tells one tenant about the change of another', async () => {
      const { signals } = await connected();
      const a = hear(signals, tenantA).heard;
      const b = hear(signals, tenantB).heard;

      await changed(tenantB);
      await signalBarrier(signals);
      expect([a.signals, b.signals]).toEqual([0, 1]);

      await changed(tenantA);
      await signalBarrier(signals);
      expect([a.signals, b.signals]).toEqual([1, 1]);
    });

    it('matches the tenant regardless of how its id is written', async () => {
      const { signals } = await connected();
      const upper = hear(signals, tenantA.toUpperCase()).heard;
      const lower = hear(signals, tenantA).heard;
      await changed(tenantA.toUpperCase());
      await changed(tenantA);
      await signalBarrier(signals);
      expect([upper.signals, lower.signals]).toEqual([2, 2]);
    });

    it('stops telling a subscriber that left and keeps telling the others', async () => {
      const { signals } = await connected();
      const left = hear(signals, tenantA);
      const stayed = hear(signals, tenantA);
      left.unsubscribe?.();
      left.unsubscribe?.();
      await changed(tenantA);
      await signalBarrier(signals);
      expect([left.heard.signals, stayed.heard.signals]).toEqual([0, 1]);
    });

    it('drops an unreadable payload and reports it without its content', async () => {
      const { signals, next } = await connected();
      const a = hear(signals, tenantA).heard;
      observer = await connectApp();
      const content = `kein Restaurant ${tenantA}`;
      await observer.query(`select pg_notify($1, $2)`, [TENANT_CHANGED_CHANNEL, content]);
      expect(await next('payload_unreadable')).toEqual({ kind: 'payload_unreadable' });
      await signalBarrier(signals);
      expect(a.signals).toBe(0);
    });

    it('a throwing subscriber does not keep the signal from the others', async () => {
      const { signals, next } = await connected();
      signals.subscribe(tenantA, {
        onSignal: () => {
          throw new Error('Kontrollwert');
        },
        onLost: () => undefined,
      });
      const other = hear(signals, tenantA).heard;
      await changed(tenantA);
      expect(await next('subscriber_failed')).toEqual({ kind: 'subscriber_failed' });
      await signalBarrier(signals);
      expect(other.signals).toBe(1);
    });
  });

  describe('loss and reconnect', () => {
    it('takes no subscription before it is up', async () => {
      const { signals } = newListener();
      expect(signals.isUp()).toBe(false);
      expect(hear(signals, tenantA).unsubscribe).toBeNull();
    });

    it('a dropped line tells every subscriber once, reconnects and delivers again', async () => {
      const { signals, next, clock, notices } = await connectedThroughProxy();
      signals.subscribe(tenantB, {
        onSignal: () => undefined,
        onLost: () => {
          throw new Error('Kontrollwert');
        },
      });
      const a = hear(signals, tenantA).heard;

      proxy?.dropOpenConnections();
      await next('lost');
      expect(a.lost).toBe(1);
      expect(signals.isUp()).toBe(false);
      expect(hear(signals, tenantA).unsubscribe).toBeNull();
      expect(clock.pending()).toEqual([1_000]);

      clock.fire(1_000);
      await next('connected');
      expect(signals.isUp()).toBe(true);
      const again = hear(signals, tenantA).heard;
      await changed(tenantA);
      await signalBarrier(signals);
      expect(again.signals).toBe(1);
      expect(a).toEqual({ signals: 0, lost: 1 });
      expect(notices.filter((notice) => notice.kind === 'lost')).toHaveLength(1);
    });

    it('a backend ended by the server counts as lost and names only the code', async () => {
      const application = `live-test-${randomUUID()}`;
      process.env['PGAPPNAME'] = application;
      const { signals, next } = await connected();
      const a = hear(signals, tenantA).heard;
      observer = await connectApp();
      await observer.query(
        `select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1
            and pid <> pg_backend_pid() and query ilike 'listen%'`,
        [application],
      );
      expect(await next('lost')).toEqual({
        kind: 'lost',
        errorName: expect.stringMatching(/^[A-Za-z]+$/),
        errorCode: '57P01',
      });
      expect(a.lost).toBe(1);
    });

    it('finds a line that is open but dead by its probe', async () => {
      const { signals, next, clock } = await connectedThroughProxy();
      const a = hear(signals, tenantA).heard;

      clock.fire(PROBE_MS);
      await clock.planned(PROBE_MS);
      expect(signals.isUp()).toBe(true);
      expect(clock.pending()).toEqual([PROBE_MS]);

      proxy?.freezeOpenConnections();
      clock.fire(PROBE_MS);
      expect(clock.pending()).toEqual([PROBE_TIMEOUT_MS]);
      clock.fire(PROBE_TIMEOUT_MS);
      await next('lost');
      expect(a.lost).toBe(1);
      expect(signals.isUp()).toBe(false);
    });

    it('waits longer after each failed attempt, up to 30 s, and reports the outage once', async () => {
      const closed = await closedPort();
      process.env['PGHOST'] = '127.0.0.1';
      process.env['PGPORT'] = String(closed);
      const { signals, next, clock, notices } = newListener();
      signals.start();
      for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
        await clock.planned(delay);
        expect(clock.pending()).toEqual([delay]);
        clock.fire(delay);
      }
      const lost = await next('lost');
      expect(lost).toMatchObject({ errorCode: 'ECONNREFUSED' });
      expect(notices).toEqual([lost]);
      const text = JSON.stringify(notices);
      for (const name of ['FLOVU_APP_USER', 'FLOVU_APP_PASSWORD']) {
        const secret = env[name];
        if (secret !== undefined && secret !== '') expect(text).not.toContain(secret);
      }
      expect(text).not.toContain('127.0.0.1');
    });

    it('a line that keeps breaking right after connecting is not retried every second', async () => {
      const { next, clock } = await connectedThroughProxy();
      for (const delay of [1_000, 2_000, 4_000]) {
        proxy?.dropOpenConnections();
        await next('lost');
        expect(clock.pending()).toEqual([delay]);
        clock.fire(delay);
        await next('connected');
      }
      // Eine beantwortete Pruefabfrage heisst: Die Leitung haelt. Danach beginnt der Abstand wieder vorn.
      clock.fire(PROBE_MS);
      await clock.planned(PROBE_MS);
      proxy?.dropOpenConnections();
      await next('lost');
      expect(clock.pending()).toEqual([1_000]);
    });
  });

  describe('stop', () => {
    it('ends the subscriptions, plans nothing more and can be called twice', async () => {
      const { signals, clock, notices } = await connected();
      const a = hear(signals, tenantA).heard;
      await Promise.all([signals.stop(), signals.stop()]);
      await signals.stop();
      expect(a.lost).toBe(1);
      expect(signals.isUp()).toBe(false);
      expect(clock.pending()).toEqual([]);
      signals.start();
      expect(clock.pending()).toEqual([]);
      // Ein gewolltes Ende ist kein Ausfall.
      expect(notices).toEqual([{ kind: 'connected' }]);
    });

    it('ends while it is still connecting to a server that never answers', async () => {
      const sockets: Socket[] = [];
      let accepted: () => void = () => undefined;
      const arrived = new Promise<void>((resolve) => {
        accepted = resolve;
      });
      const mute = createServer((socket) => {
        socket.on('error', () => undefined);
        sockets.push(socket);
        accepted();
      });
      const port = await listen(mute);
      process.env['PGHOST'] = '127.0.0.1';
      process.env['PGPORT'] = String(port);
      const { signals, clock, notices } = newListener();
      signals.start();
      await arrived;
      const gone = new Promise<void>((resolve) => sockets[0]?.once('close', () => resolve()));
      sockets[0]?.resume();

      await signals.stop();
      await gone;
      expect(clock.pending()).toEqual([]);
      expect(notices).toEqual([]);
      await new Promise<void>((resolve) => mute.close(() => resolve()));
    });

    it('ends between two attempts', async () => {
      process.env['PGHOST'] = '127.0.0.1';
      process.env['PGPORT'] = String(await closedPort());
      const { signals, clock } = newListener();
      signals.start();
      await clock.planned(1_000);
      await signals.stop();
      expect(clock.pending()).toEqual([]);
    });
  });
});

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Testaufbau: kein Port');
  return address.port;
}

// Ein Port, an dem gerade niemand lauscht.
async function closedPort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
