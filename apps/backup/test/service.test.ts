import { describe, expect, it } from 'vitest';
import type { PipelineResult } from '../src/pipeline.ts';
import type { SelfCheck } from '../src/database/source.ts';
import { httpHeartbeat } from '../src/heartbeat.ts';
import { backupName } from '../src/names.ts';
import { registerLoop, runOnce, serve, startupCheck, type ServiceDeps } from '../src/service.ts';
import type { StorageCheck } from '../src/storage/storage.ts';
import {
  DATABASE,
  PIPELINE_OK,
  fakePipeline,
  fakeProbe,
  fakeSource,
  fakeStorage,
  memoryFs,
  pipelineFailure,
  recordingLog,
  testConfig,
  type SourceStats,
} from './helpers/fakes.ts';

// Der Zeitplan läuft im Container (ADR 0062 D5). Die Uhr ist ein Ersatz: `sleep` rückt sie vor und
// kehrt sofort zurück, so laufen Tage in Millisekunden und ohne feste Wartezeiten. Abgebrochen wird
// über das Signal, sobald der Test genug gesehen hat.

const START = Date.parse('2026-11-16T10:00:00.000Z');
const NEXT_SLOT = Date.parse('2026-11-17T01:00:00.000Z');
const HOUR_MS = 3_600_000;
// Schutz gegen eine Schleife, die nie schläft: Sie würde den Test sonst ohne Meldung festhalten.
const MAX_CALLS = 20_000;

type View = { now: number; runs: number; sleeps: number };

type HarnessOptions = {
  startAt?: number;
  existing?: readonly string[];
  selfCheck?: SelfCheck;
  storageCheck?: StorageCheck | ((now: number) => StorageCheck);
  // Nimmt die Datenbank bzw. die Wegwerf-Probe zu diesem Zeitpunkt Verbindungen an? Gilt auch beim Start.
  sourceUp?: (now: number) => boolean;
  probeUp?: (now: number) => boolean;
  // Hält die Verbindung die Selbstprüfung durch, oder reißt sie dabei ab?
  selfCheckUp?: (now: number) => boolean;
  // Der letzte Lauf vor dem Start war gescheitert (Merker im Sicherungsordner).
  lastRunFailed?: boolean;
  // Der Sicherungsordner lässt den Merker nicht lesen oder nicht schreiben.
  brokenMark?: 'read' | 'write';
  // Nummer des Versuchs über alle Verbindungen (ab 1) → Sperre bekommen?
  tryLock?: (attempt: number) => boolean;
  pipeline?: (run: number) => PipelineResult;
  // Nach der Startprüfung: Soll das Öffnen der Quelle zu diesem Zeitpunkt scheitern?
  failOpenAt?: (now: number) => boolean;
  // Zahl der angewandten Migrationen zu diesem Zeitpunkt; darf werfen.
  appliedMigrations?: (now: number) => number;
  stopWhen?: (view: View) => boolean;
};

type Beat = { kind: 'ok' | 'failed'; at: number };

function harness(o: HarnessOptions = {}) {
  let now = o.startAt ?? START;
  let marked = o.lastRunFailed ?? false;
  let tryLocks = 0;
  let startupDone = false;
  let guardTripped = false;
  const controller = new AbortController();
  const calls: string[] = [];
  const guard = (): void => {
    if (calls.length > MAX_CALLS) {
      guardTripped = true;
      controller.abort();
    }
  };
  const mem = memoryFs(calls, o.existing);
  const runs: number[] = [];
  const pipeline = fakePipeline(calls, mem.files, () => {
    runs.push(now);
    return o.pipeline?.(runs.length) ?? PIPELINE_OK;
  });
  const sources: SourceStats[] = [];
  const openFailures: number[] = [];
  const beats: Beat[] = [];
  const sleeps: number[] = [];
  const log = recordingLog();
  let probes = 0;
  const view = (): View => ({ now, runs: runs.length, sleeps: sleeps.length });

  const deps: ServiceDeps = {
    config: testConfig(),
    now: () => new Date(now),
    sleep: async (ms, signal) => {
      calls.push('sleep');
      sleeps.push(ms);
      guard();
      if (signal.aborted) return;
      now += ms;
      if (o.stopWhen?.(view())) controller.abort();
    },
    openSource: async () => {
      calls.push('openSource');
      guard();
      if (o.sourceUp?.(now) === false) throw new Error('connect ECONNREFUSED');
      if (startupDone && o.failOpenAt?.(now) === true) {
        openFailures.push(now);
        throw new Error('connect ECONNREFUSED');
      }
      const fake = fakeSource(calls, {
        selfCheck: () => {
          if (o.selfCheckUp?.(now) === false) throw new Error('terminating connection');
          startupDone = true;
          return o.selfCheck ?? { ok: true };
        },
        tryLock: () => {
          tryLocks += 1;
          return o.tryLock?.(tryLocks) ?? true;
        },
        appliedMigrations: () => o.appliedMigrations?.(now) ?? 41,
      });
      sources.push(fake.stats);
      return fake.source;
    },
    openProbe: async () => {
      if (o.probeUp?.(now) === false) throw new Error('connect ECONNREFUSED');
      probes += 1;
      return fakeProbe(calls).probe;
    },
    pipeline: pipeline.run,
    storage: fakeStorage(calls, {
      check: () =>
        typeof o.storageCheck === 'function'
          ? o.storageCheck(now)
          : (o.storageCheck ?? { ok: true }),
    }).storage,
    heartbeat: {
      ok: async () => {
        beats.push({ kind: 'ok', at: now });
      },
      failed: async () => {
        beats.push({ kind: 'failed', at: now });
      },
    },
    failureMark: {
      set: async () => {
        if (o.brokenMark === 'write') throw new Error('EROFS');
        marked = true;
      },
      clear: async () => {
        if (o.brokenMark === 'write') throw new Error('EROFS');
        marked = false;
      },
      isSet: async () => {
        if (o.brokenMark === 'read') throw new Error('EACCES');
        return marked;
      },
    },
    fs: mem.fs,
    log: log.log,
  };
  return {
    deps,
    signal: controller.signal,
    runs,
    sources,
    openFailures,
    beats,
    sleeps,
    log,
    now: () => now,
    advanceTo: (at: number) => {
      now = at;
    },
    marked: () => marked,
    tryLocks: () => tryLocks,
    probes: () => probes,
    guardTripped: () => guardTripped,
  };
}

const kinds = (beats: readonly Beat[]): string[] => beats.map((beat) => beat.kind);
const allClosed = (sources: readonly SourceStats[]): boolean =>
  sources.every((stats) => stats.closes >= 1);

describe('startupCheck', () => {
  it('refuses to start when the role self-check finds a problem, and reports a failed heartbeat', async () => {
    const h = harness({ selfCheck: { ok: false, problems: ['no_bypassrls'] } });
    expect(await startupCheck(h.deps)).toBe(false);
    expect(kinds(h.beats)).toEqual(['failed']);
    expect(h.runs).toEqual([]);
    expect(JSON.stringify(h.log.entries)).toContain('no_bypassrls');
    expect(allClosed(h.sources)).toBe(true);
  });

  it('refuses to start when the storage bucket has no object lock', async () => {
    const h = harness({ storageCheck: { ok: false, reason: 'lock_not_enabled' } });
    expect(await startupCheck(h.deps)).toBe(false);
    expect(kinds(h.beats)).toEqual(['failed']);
    expect(JSON.stringify(h.log.entries)).toContain('lock_not_enabled');
    expect(allClosed(h.sources)).toBe(true);
  });

  it('passes without a heartbeat when role and storage are fine', async () => {
    const h = harness();
    expect(await startupCheck(h.deps)).toBe(true);
    expect(h.beats).toEqual([]);
    expect(allClosed(h.sources)).toBe(true);
  });
});

describe('runOnce', () => {
  it('runs a backup when the lock is free, sends the ok heartbeat and exits 0', async () => {
    const h = harness();
    expect(await runOnce(h.deps, h.signal)).toBe(0);
    expect(h.runs).toHaveLength(1);
    expect(kinds(h.beats)).toEqual(['ok']);
    expect(allClosed(h.sources)).toBe(true);
    expect(h.sources.filter((s) => s.locked).every((s) => s.unlocks >= 1)).toBe(true);
  });

  // Der Wächter ist nur Beobachter: Zählt er die Meldung nicht, bleibt die Sicherung gelungen und der Deploy läuft.
  it.each([
    ['a deleted entry', () => Promise.resolve(new Response('OK (not found)'))],
    ['an empty answer', () => Promise.resolve(new Response(null))],
    ['a server error', () => Promise.resolve(new Response('error', { status: 500 }))],
    ['no connection', () => Promise.reject(new TypeError('fetch failed'))],
  ] satisfies [string, () => Promise<Response>][])(
    'keeps a good backup good when the watcher answers with %s',
    async (_label, answer) => {
      const h = harness({ lastRunFailed: true });
      const heartbeat = httpHeartbeat({
        watcher: 'backup',
        okUrl: 'https://puls.invalid/ok',
        failUrl: 'https://puls.invalid/fail',
        fetch: answer,
        timeoutMs: 10_000,
        log: h.log.log,
      });
      expect(await runOnce({ ...h.deps, heartbeat }, h.signal)).toBe(0);
      expect(h.runs).toHaveLength(1);
      expect(h.marked()).toBe(false);
      const failed = h.log.entries.filter((entry) => entry.event === 'heartbeat_failed');
      expect(failed).toHaveLength(1);
      expect(allClosed(h.sources)).toBe(true);
    },
  );

  it('makes a fresh backup even when a recent one exists', async () => {
    const h = harness({ existing: ['fluvo-fluvo_pilot-20261116T090000Z.dump.age'] });
    expect(await runOnce(h.deps, h.signal)).toBe(0);
    expect(h.runs).toHaveLength(1);
  });

  it('exits 1 with a failed heartbeat when the run fails, and still unlocks and closes', async () => {
    const h = harness({ pipeline: () => pipelineFailure('restore') });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(kinds(h.beats)).toEqual(['failed']);
    expect(allClosed(h.sources)).toBe(true);
    expect(h.sources.some((s) => s.locked)).toBe(true);
    expect(h.sources.filter((s) => s.locked).every((s) => s.unlocks >= 1)).toBe(true);
  });

  it('retries a busy lock every 5 s at most and gives up with lock_timeout after the wait limit', async () => {
    const h = harness({ tryLock: () => false });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(h.runs).toEqual([]);
    expect(kinds(h.beats)).toEqual(['failed']);
    expect(h.log.events()).toContain('lock_timeout');
    const waited = h.now() - START;
    expect(waited).toBeGreaterThanOrEqual(30_000);
    expect(waited).toBeLessThanOrEqual(35_000);
    expect(h.sleeps.every((ms) => ms > 0 && ms <= 5_000)).toBe(true);
    expect(h.tryLocks()).toBeGreaterThanOrEqual(6);
    expect(allClosed(h.sources)).toBe(true);
    expect(h.guardTripped()).toBe(false);
  });

  it('runs once the lock becomes free on the third attempt', async () => {
    const h = harness({ tryLock: (attempt) => attempt >= 3 });
    expect(await runOnce(h.deps, h.signal)).toBe(0);
    expect(h.tryLocks()).toBe(3);
    expect(h.runs).toHaveLength(1);
    expect(h.now() - START).toBeLessThanOrEqual(10_000);
    expect(kinds(h.beats)).toEqual(['ok']);
    expect(allClosed(h.sources)).toBe(true);
  });

  // Vor dem ersten Umbau gibt es nichts zu sichern: Ein Abzug davon bestünde die Probe nie, und der erste
  // Deploy käme nie über die Sicherung hinaus.
  it('skips without dump, probe or heartbeat and exits 0 while no migration has run', async () => {
    const h = harness({ appliedMigrations: () => 0 });
    expect(await runOnce(h.deps, h.signal)).toBe(0);
    expect(h.runs).toEqual([]);
    expect(h.probes()).toBe(0);
    expect(h.log.events()).toContain('run_skipped_empty');
    expect(h.log.events()).not.toContain('run_started');
    expect(h.beats).toEqual([]);
    expect(allClosed(h.sources)).toBe(true);
    expect(h.sources.filter((s) => s.locked).every((s) => s.unlocks >= 1)).toBe(true);
  });

  it('exits 1 with a failed heartbeat when the migration ledger cannot be read', async () => {
    const h = harness({
      appliedMigrations: () => {
        throw new Error('permission denied');
      },
    });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(h.runs).toEqual([]);
    expect(h.log.events()).not.toContain('run_skipped_empty');
    expect(kinds(h.beats)).toEqual(['failed']);
    expect(allClosed(h.sources)).toBe(true);
  });

  it('exits 1 without running when the startup check fails', async () => {
    const h = harness({ selfCheck: { ok: false, problems: ['can_write'] } });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(h.runs).toEqual([]);
    expect(kinds(h.beats)).toEqual(['failed']);
  });
});

// Der Schieber des Löschregisters läuft im selben Zeitplan (ADR 0066 Abschnitt 7: jede Minute),
// neben der Sicherung und unabhängig von ihr: Ein Lauf, der scheitert, hält weder die Sicherung noch den nächsten an.
describe('registerLoop', () => {
  it('ticks, sleeps one interval and ticks again until aborted, also after a crash', async () => {
    const controller = new AbortController();
    const ticks: number[] = [];
    const sleeps: number[] = [];
    const log = recordingLog();
    await registerLoop(
      {
        intervalMs: 60_000,
        tick: async () => {
          ticks.push(ticks.length);
          if (ticks.length === 2) throw new Error('unexpected');
          if (ticks.length === 3) controller.abort();
        },
      },
      {
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        log: log.log,
      },
      controller.signal,
    );
    expect(ticks).toHaveLength(3);
    expect(sleeps).toEqual([60_000, 60_000]);
    expect(log.events()).toContain('register_run_crashed');
  });
});

describe('serve', () => {
  it('runs the register pusher next to the backup schedule', async () => {
    const h = harness({ stopWhen: (v) => v.sleeps >= 4 });
    let ticks = 0;
    const deps: ServiceDeps = {
      ...h.deps,
      register: {
        intervalMs: 60_000,
        tick: async () => {
          ticks += 1;
        },
      },
    };
    expect(await serve(deps, h.signal)).toBe(0);
    expect(ticks).toBeGreaterThanOrEqual(1);
    expect(h.sleeps).toContain(60_000);
    // Beide Schleifen stellen dieselbe Ersatz-Uhr vor; es zählt, dass die Sicherung trotzdem genau einmal lief.
    expect(h.runs).toHaveLength(1);
    expect(h.guardTripped()).toBe(false);
  });

  it('starts no register pusher when the startup check fails', async () => {
    const h = harness({ selfCheck: { ok: false, problems: ['superuser'] } });
    let ticks = 0;
    const deps: ServiceDeps = {
      ...h.deps,
      register: {
        intervalMs: 60_000,
        tick: async () => {
          ticks += 1;
        },
      },
    };
    expect(await serve(deps, h.signal)).toBe(1);
    expect(ticks).toBe(0);
  });

  it('runs at once when there is no backup yet and returns 0 when aborted', async () => {
    const h = harness({ stopWhen: (v) => v.sleeps >= 1 });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toEqual([START]);
    expect(kinds(h.beats)).toEqual(['ok']);
    expect(allClosed(h.sources)).toBe(true);
    expect(h.guardTripped()).toBe(false);
  });

  it('waits for the next slot when the last backup is fresh, sleeping at most one hour at a time', async () => {
    const h = harness({
      existing: ['fluvo-fluvo_pilot-20261116T010000Z.dump.age'],
      stopWhen: (v) => v.runs >= 1 || v.now >= NEXT_SLOT + HOUR_MS,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]).toBeGreaterThanOrEqual(NEXT_SLOT);
    expect(h.runs[0]).toBeLessThan(NEXT_SLOT + 60_000);
    expect(h.sleeps.every((ms) => ms <= HOUR_MS)).toBe(true);
    expect(h.guardTripped()).toBe(false);
  });

  it('catches up with exactly one run after three missed days, then follows the regular slot', async () => {
    const h = harness({
      existing: ['fluvo-fluvo_pilot-20261113T010000Z.dump.age'],
      stopWhen: (v) => v.now >= NEXT_SLOT + HOUR_MS / 2,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toHaveLength(2);
    expect(h.runs[0]).toBe(START);
    expect(h.runs[1]).toBeGreaterThanOrEqual(NEXT_SLOT);
    expect(h.runs[1]).toBeLessThan(NEXT_SLOT + 60_000);
    expect(h.guardTripped()).toBe(false);
  });

  it('skips the run without a heartbeat when another run holds the lock', async () => {
    const h = harness({ tryLock: () => false, stopWhen: (v) => v.sleeps >= 1 });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toEqual([]);
    expect(h.log.events()).toContain('run_skipped_locked');
    expect(h.beats).toEqual([]);
    expect(allClosed(h.sources)).toBe(true);
  });

  it('skips without a heartbeat while no migration has run and backs up soon after the first one', async () => {
    const migratedAt = START + 5 * 60_000;
    const h = harness({
      appliedMigrations: (now) => (now < migratedAt ? 0 : 41),
      stopWhen: (v) => v.runs >= 1 || v.now >= START + HOUR_MS,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.log.events()).toContain('run_skipped_empty');
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]).toBeGreaterThanOrEqual(migratedAt);
    expect(h.runs[0]).toBeLessThan(migratedAt + 2 * 60_000);
    expect(kinds(h.beats)).toEqual(['ok']);
    expect(allClosed(h.sources)).toBe(true);
    expect(h.guardTripped()).toBe(false);
  });

  it('reports a failed connection, keeps serving and retries no sooner than one hour later', async () => {
    const h = harness({
      failOpenAt: (now) => now < START + HOUR_MS,
      stopWhen: (v) => v.runs >= 1 || v.now >= START + 3 * HOUR_MS,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.openFailures).toEqual([START]);
    expect(h.beats[0]).toEqual({ kind: 'failed', at: START });
    expect(h.runs).toHaveLength(1);
    expect(h.runs[0]).toBeGreaterThanOrEqual(START + HOUR_MS);
    expect(h.runs[0]).toBeLessThan(START + 2 * HOUR_MS);
    expect(kinds(h.beats)).toEqual(['failed', 'ok']);
    expect(h.guardTripped()).toBe(false);
  });

  it('retries a failed run no sooner than one hour later', async () => {
    const h = harness({
      pipeline: (run) => (run === 1 ? pipelineFailure('dump') : PIPELINE_OK),
      stopWhen: (v) => v.runs >= 2 || v.now >= START + 3 * HOUR_MS,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toHaveLength(2);
    expect(h.runs[0]).toBe(START);
    expect(h.runs[1]).toBeGreaterThanOrEqual(START + HOUR_MS);
    expect(h.runs[1]).toBeLessThan(START + 2 * HOUR_MS);
    expect(kinds(h.beats)).toEqual(['failed', 'ok']);
    expect(allClosed(h.sources)).toBe(true);
    expect(h.guardTripped()).toBe(false);
  });

  it('returns 1 without serving when the startup check fails', async () => {
    const h = harness({
      storageCheck: { ok: false, reason: 'denied' },
      stopWhen: (v) => v.sleeps >= 1,
    });
    expect(await serve(h.deps, h.signal)).toBe(1);
    expect(h.runs).toEqual([]);
    expect(kinds(h.beats)).toEqual(['failed']);
  });
});

const MINUTE_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;
// Neustart nach Sicherheits-Updates; der letzte geplante Lauf war drei Stunden vorher (01:00 UTC).
const REBOOT = Date.parse('2026-11-16T04:00:00.000Z');
const backupFrom = (iso: string): string => backupName(DATABASE, new Date(iso));
const FRESH = backupFrom('2026-11-16T01:00:00.000Z');
const OVERDUE = backupFrom('2026-11-15T01:00:00.000Z');

// Startet der Server neu, laufen alle Container zugleich an, und die Datenbank braucht länger als der
// Sicherungs-Dienst. Der Dienst wartet deshalb einige Minuten, statt „gescheitert“ zu melden.
describe('serve after a restart', () => {
  it('raises no false alarm over ten restarts with a slow database and reports ok after each', async () => {
    const delays = [0, 1_000, 7_000, 20_000, 45_000, 90_000, 120_000, 180_000, 240_000, 280_000];
    let upAt = 0;
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      sourceUp: (now) => now >= upAt,
      probeUp: (now) => now >= upAt,
    });
    const okDelays: number[] = [];
    for (const [day, delay] of delays.entries()) {
      const reboot = REBOOT + day * DAY_MS;
      h.advanceTo(reboot);
      upAt = reboot + delay;
      const before = h.beats.length;
      // Bis kurz vor dem nächsten Neustart. Endet der Dienst mit Fehler, startet Docker ihn gleich wieder.
      const until = reboot + DAY_MS - MINUTE_MS;
      const container = new AbortController();
      const deps: ServiceDeps = {
        ...h.deps,
        sleep: async (ms, signal) => {
          await h.deps.sleep(ms, signal);
          if (h.now() >= until) container.abort();
        },
      };
      while (!container.signal.aborted) {
        if ((await serve(deps, container.signal)) !== 0) await deps.sleep(1_000, container.signal);
      }
      const firstOk = h.beats.slice(before).find((beat) => beat.kind === 'ok');
      okDelays.push((firstOk?.at ?? Number.POSITIVE_INFINITY) - upAt);
    }
    expect(h.beats.filter((beat) => beat.kind === 'failed')).toEqual([]);
    // „gut“, kurz nachdem die Datenbank da ist, nicht erst mit dem Lauf der nächsten Nacht.
    expect(okDelays).toHaveLength(10);
    expect(okDelays.filter((ms) => ms < 0 || ms > MINUTE_MS)).toEqual([]);
    // Die nächtlichen Läufe finden weiter statt, je Nacht genau einer.
    expect(h.runs).toHaveLength(10);
    expect(h.guardTripped()).toBe(false);
  });

  it('raises the alarm after a few minutes when the database stays away and exits 1', async () => {
    const h = harness({ startAt: REBOOT, existing: [FRESH], sourceUp: () => false });
    expect(await serve(h.deps, h.signal)).toBe(1);
    expect(kinds(h.beats)).toEqual(['failed']);
    const waited = (h.beats[0]?.at ?? 0) - REBOOT;
    expect(waited).toBeGreaterThanOrEqual(3 * MINUTE_MS);
    expect(waited).toBeLessThanOrEqual(10 * MINUTE_MS);
    expect(h.log.events()).toContain('source_unreachable');
    expect(h.runs).toEqual([]);
    expect(h.guardTripped()).toBe(false);
  });

  it('clears that alarm once the database is back and the last backup is fresh', async () => {
    const upAt = REBOOT + 20 * MINUTE_MS;
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      sourceUp: (now) => now >= upAt,
      stopWhen: (v) => v.now >= upAt + 10 * MINUTE_MS,
    });
    while (!h.signal.aborted) {
      if ((await serve(h.deps, h.signal)) !== 0) await h.deps.sleep(1_000, h.signal);
    }
    expect(h.beats[0]?.kind).toBe('failed');
    expect(h.beats.at(-1)?.kind).toBe('ok');
    expect(h.beats.at(-1)?.at).toBeGreaterThanOrEqual(upAt);
    expect(h.guardTripped()).toBe(false);
  });

  it('stops without an alarm when it is told to end while still waiting', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      sourceUp: () => false,
      stopWhen: (v) => v.sleeps >= 2,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.beats).toEqual([]);
  });

  it('does not wait when the role is wrong: that is no slow start', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      selfCheck: { ok: false, problems: ['superuser'] },
    });
    expect(await serve(h.deps, h.signal)).toBe(1);
    expect(h.beats).toEqual([{ kind: 'failed', at: REBOOT }]);
  });

  it('waits for a second storage that is not reachable yet as well', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      storageCheck: (now) =>
        now < REBOOT + MINUTE_MS ? { ok: false, reason: 'unreachable' } : { ok: true },
      stopWhen: (v) => v.now >= REBOOT + HOUR_MS,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(kinds(h.beats)).toEqual(['ok']);
  });

  it('does not report ok when the last backup is overdue but runs one at once', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [OVERDUE],
      pipeline: () => pipelineFailure('dump'),
      stopWhen: (v) => v.sleeps >= 1,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toEqual([REBOOT]);
    expect(kinds(h.beats)).toEqual(['failed']);
  });

  // Die Probe richtet sich nach jedem Neustart im Arbeitsspeicher neu ein und ist die langsamere von beiden.
  it('waits for the throwaway probe before a run that is due at the start', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [OVERDUE],
      probeUp: (now) => now >= REBOOT + 2 * MINUTE_MS,
      stopWhen: (v) => v.now >= REBOOT + HOUR_MS,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toHaveLength(1);
    expect(kinds(h.beats)).toEqual(['ok']);
  });

  it('raises the alarm when the probe stays away although a run is due', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [OVERDUE],
      probeUp: () => false,
      stopWhen: (v) => v.now >= REBOOT + HOUR_MS / 2,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toEqual([]);
    expect(kinds(h.beats)).toEqual(['failed']);
  });

  it('stops without an alarm when it is told to end while waiting for the probe', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [OVERDUE],
      probeUp: () => false,
      stopWhen: (v) => v.sleeps >= 2,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.beats).toEqual([]);
    expect(h.marked()).toBe(false);
    expect(h.log.events()).toContain('run_aborted');
    expect(allClosed(h.sources)).toBe(true);
    expect(h.sources.filter((s) => s.locked).every((s) => s.unlocks >= 1)).toBe(true);
  });

  it('starts no run when it is told to end just before the probe is up', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [OVERDUE],
      probeUp: (now) => now > REBOOT,
      stopWhen: (v) => v.sleeps >= 1,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.runs).toEqual([]);
    expect(h.beats).toEqual([]);
    expect(h.probes()).toBe(0);
  });

  it('keeps waiting when the connection breaks during the self-check', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      selfCheckUp: (now) => now >= REBOOT + MINUTE_MS,
      stopWhen: (v) => v.now >= REBOOT + HOUR_MS,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(kinds(h.beats)).toEqual(['ok']);
    expect(allClosed(h.sources)).toBe(true);
  });

  it('never reports ok for a backup that claims to be from the future', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [backupFrom('2027-01-01T01:00:00.000Z')],
      stopWhen: (v) => v.sleeps >= 1,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.beats).toEqual([]);
  });
});

// Ein Neustart darf einen echten Fehlschlag nicht auf „gut“ stellen: Scheitert ein Lauf erst beim Aufräumen oder
// scheitert die Sicherung vor einem Deploy, liegt trotzdem eine frische Datei im Ordner.
describe('a failed run stays an alarm across a restart', () => {
  it('does not report ok after a restart while the last run had failed', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      lastRunFailed: true,
      stopWhen: (v) => v.sleeps >= 1,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.beats).toEqual([]);
  });

  it('remembers a failed run before a deploy and forgets it after the next good one', async () => {
    const h = harness({
      existing: [FRESH],
      pipeline: (run) => (run === 1 ? pipelineFailure('restore') : PIPELINE_OK),
    });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(h.marked()).toBe(true);
    expect(await runOnce(h.deps, h.signal)).toBe(0);
    expect(h.marked()).toBe(false);
    expect(kinds(h.beats)).toEqual(['failed', 'ok']);
  });

  it('remembers a failed scheduled run', async () => {
    const h = harness({ pipeline: () => pipelineFailure('dump'), stopWhen: (v) => v.sleeps >= 1 });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.marked()).toBe(true);
  });

  it('remembers a backup before a deploy that could not even start', async () => {
    const h = harness({ existing: [FRESH], sourceUp: () => false });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(kinds(h.beats)).toEqual(['failed']);
    expect(h.marked()).toBe(true);
  });

  // Der Deploy darf ohne Sicherung nicht weiterlaufen, auch wenn niemand Alarm bekommt.
  it('exits 1 without an alarm when a backup before a deploy is told to end while waiting', async () => {
    const h = harness({ probeUp: () => false, stopWhen: (v) => v.sleeps >= 2 });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(h.beats).toEqual([]);
    expect(h.log.events()).toContain('run_aborted');
  });

  it('does not report ok when the memory of the last run cannot be read', async () => {
    const h = harness({
      startAt: REBOOT,
      existing: [FRESH],
      brokenMark: 'read',
      stopWhen: (v) => v.sleeps >= 1,
    });
    expect(await serve(h.deps, h.signal)).toBe(0);
    expect(h.beats).toEqual([]);
    expect(h.log.events()).toContain('failure_mark_unreadable');
  });

  it('raises the alarm of a failed run even when it cannot be remembered', async () => {
    const h = harness({ brokenMark: 'write', pipeline: () => pipelineFailure('dump') });
    expect(await runOnce(h.deps, h.signal)).toBe(1);
    expect(kinds(h.beats)).toEqual(['failed']);
    expect(h.log.events()).toContain('failure_mark_write_failed');
  });
});
