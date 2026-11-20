import { describe, expect, it } from 'vitest';
import type { PipelineResult } from '../src/pipeline.ts';
import type { SelfCheck } from '../src/database/source.ts';
import { registerLoop, runOnce, serve, startupCheck, type ServiceDeps } from '../src/service.ts';
import type { StorageCheck } from '../src/storage/storage.ts';
import {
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
  existing?: readonly string[];
  selfCheck?: SelfCheck;
  storageCheck?: StorageCheck;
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
  let now = START;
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
      if (startupDone && o.failOpenAt?.(now) === true) {
        openFailures.push(now);
        throw new Error('connect ECONNREFUSED');
      }
      const fake = fakeSource(calls, {
        selfCheck: () => {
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
      probes += 1;
      return fakeProbe(calls).probe;
    },
    pipeline: pipeline.run,
    storage: fakeStorage(calls, { check: () => o.storageCheck ?? { ok: true } }).storage,
    heartbeat: {
      ok: async () => {
        beats.push({ kind: 'ok', at: now });
      },
      failed: async () => {
        beats.push({ kind: 'failed', at: now });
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
