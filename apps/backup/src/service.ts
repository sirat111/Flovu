// Steuerung des Sicherungs-Containers (ADR 0062 D5). `serve` ist der Zeitplan im Container, `once`
// die Sicherung vor einem Deploy. Doppelläufe verhindert eine Advisory-Sperre in der Datenbank: Sie
// hängt an der Verbindung, braucht weder Tabelle noch Schreibrecht und ist frei, sobald die
// Verbindung abreißt. Uhr und Warten werden hereingereicht (testbar).
import type { BackupConfig } from './config.ts';
import type { Heartbeat } from './heartbeat.ts';
import type { Log } from './log.ts';
import { lastBackupAt } from './names.ts';
import type { PipelineResult } from './pipeline.ts';
import type { ProbeDatabase } from './database/probe.ts';
import type { SourceDatabase } from './database/source.ts';
import { runBackup, type BackupFs, type RunResult } from './run-backup.ts';
import { isDue, nextRunAt } from './schedule.ts';
import type { BackupStorage } from './storage/storage.ts';

export type ServiceDeps = {
  config: BackupConfig;
  now: () => Date;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  openSource: () => Promise<SourceDatabase>;
  openProbe: () => Promise<ProbeDatabase>;
  pipeline: (partialPath: string) => Promise<PipelineResult>;
  storage: BackupStorage;
  heartbeat: Heartbeat;
  fs: BackupFs;
  log: Log;
  /** Schieber des Löschregisters; fehlt er, schiebt dieser Container nichts (etwa bei `local-only`). */
  register?: RegisterLoop;
};

/** Ein Lauf des Schiebers (ADR 0066 Abschnitt 7) und der Abstand zwischen zwei Läufen. */
export type RegisterLoop = { tick(): Promise<unknown>; intervalMs: number };

const LOCK_POLL_MS = 5_000;
const MAX_SLEEP_MS = 3_600_000;
// Nach einem Fehlschlag frühestens nach einer Stunde erneut: kein Dauerlauf gegen eine kranke
// Datenbank, der Wächter hat die Meldung „gescheitert“ ohnehin schon.
const RETRY_AFTER_MS = 3_600_000;

async function closeQuietly(db: { close(): Promise<void> }, log: Log): Promise<void> {
  try {
    await db.close();
  } catch {
    // Die Verbindung ist ohnehin weg; die Sperre fällt damit vom Server aus frei.
    log('close_failed');
  }
}

/** Rolle und Speicher-Einstellungen beim Start prüfen. Scheitert etwas, startet kein Lauf. */
export async function startupCheck(deps: ServiceDeps): Promise<boolean> {
  let ok = true;
  try {
    const source = await deps.openSource();
    try {
      const self = await source.selfCheck();
      if (!self.ok) {
        deps.log('self_check_failed', { problems: self.problems.join(',') });
        ok = false;
      }
    } finally {
      await closeQuietly(source, deps.log);
    }
  } catch {
    deps.log('source_unreachable');
    ok = false;
  }
  const storage = await deps.storage.check();
  if (!storage.ok) {
    deps.log('storage_check_failed', { reason: storage.reason });
    ok = false;
  }
  if (!ok) await deps.heartbeat.failed();
  return ok;
}

async function runWithLockedSource(deps: ServiceDeps, source: SourceDatabase): Promise<RunResult> {
  const probe = await deps.openProbe();
  try {
    return await runBackup({
      config: deps.config,
      now: deps.now,
      source,
      probe,
      pipeline: deps.pipeline,
      storage: deps.storage,
      fs: deps.fs,
      log: deps.log,
    });
  } finally {
    await closeQuietly(probe, deps.log);
  }
}

// Vor dem ersten Umbau gibt es nichts zu sichern: Die Probe fände keine Tabellen, und der erste Deploy käme
// nie über die Sicherung hinaus. Wie ein Lauf, der wegen der Sperre ausfällt, ohne Lebenszeichen — gesichert
// ist ja nichts. Ist das Ledger unlesbar, wirft das hier und gilt als Fehlschlag, nie als „leer“.
async function nothingToBackUp(deps: ServiceDeps, source: SourceDatabase): Promise<boolean> {
  if ((await source.appliedMigrations()) > 0) return false;
  deps.log('run_skipped_empty');
  return true;
}

async function report(deps: ServiceDeps, result: RunResult): Promise<number> {
  if (result.ok) {
    await deps.heartbeat.ok();
    return 0;
  }
  await deps.heartbeat.failed();
  return 1;
}

async function waitForLock(
  deps: ServiceDeps,
  source: SourceDatabase,
  signal: AbortSignal,
): Promise<boolean> {
  const deadline = deps.now().getTime() + deps.config.lockWaitSeconds * 1000;
  while (!signal.aborted) {
    if (await source.tryLock()) return true;
    const left = deadline - deps.now().getTime();
    if (left <= 0) return false;
    await deps.sleep(Math.min(LOCK_POLL_MS, left), signal);
  }
  return false;
}

/**
 * Sicherung vor einem Deploy: immer ein frischer Lauf; Exit-Code ≠ 0 hält den Deploy an. Vor dem ersten
 * Umbau endet sie mit 0 und `run_skipped_empty` statt `run_succeeded`.
 */
export async function runOnce(deps: ServiceDeps, signal: AbortSignal): Promise<number> {
  if (!(await startupCheck(deps))) return 1;
  let source: SourceDatabase;
  try {
    source = await deps.openSource();
  } catch {
    deps.log('source_unreachable');
    await deps.heartbeat.failed();
    return 1;
  }
  try {
    if (!(await waitForLock(deps, source, signal))) {
      deps.log('lock_timeout');
      await deps.heartbeat.failed();
      return 1;
    }
    try {
      if (await nothingToBackUp(deps, source)) return 0;
      return await report(deps, await runWithLockedSource(deps, source));
    } finally {
      await source.unlock().catch(() => deps.log('unlock_failed'));
    }
  } catch {
    deps.log('run_crashed');
    await deps.heartbeat.failed();
    return 1;
  } finally {
    await closeQuietly(source, deps.log);
  }
}

type CycleOutcome = 'succeeded' | 'failed' | 'skipped';

async function scheduledRun(deps: ServiceDeps): Promise<CycleOutcome> {
  let source: SourceDatabase;
  try {
    source = await deps.openSource();
  } catch {
    deps.log('source_unreachable');
    await deps.heartbeat.failed();
    return 'failed';
  }
  try {
    if (!(await source.tryLock())) {
      // Ein anderer Lauf (etwa `once` vor einem Deploy) sichert gerade; er meldet sich selbst.
      deps.log('run_skipped_locked');
      return 'skipped';
    }
    try {
      if (await nothingToBackUp(deps, source)) return 'skipped';
      const code = await report(deps, await runWithLockedSource(deps, source));
      return code === 0 ? 'succeeded' : 'failed';
    } finally {
      await source.unlock().catch(() => deps.log('unlock_failed'));
    }
  } catch {
    deps.log('run_crashed');
    await deps.heartbeat.failed();
    return 'failed';
  } finally {
    await closeQuietly(source, deps.log);
  }
}

async function lastSuccess(deps: ServiceDeps): Promise<Date | undefined> {
  try {
    return lastBackupAt(await deps.fs.list(deps.config.dir), deps.config.source.database);
  } catch {
    deps.log('folder_unreadable');
    return undefined;
  }
}

/**
 * Schieber des Löschregisters im Takt (ADR 0066: jede Minute), unabhängig von der Sicherung: Ein Lauf, der
 * scheitert, hält weder die Sicherung noch den nächsten Lauf an. Den Stau meldet der Lauf selbst an den Wächter.
 */
export async function registerLoop(
  register: RegisterLoop,
  deps: Pick<ServiceDeps, 'sleep' | 'log'>,
  signal: AbortSignal,
): Promise<void> {
  while (!signal.aborted) {
    try {
      await register.tick();
    } catch {
      // Der Lauf fängt seine Fehler selbst; was hier ankommt, ist unerwartet und darf den Takt nicht beenden.
      deps.log('register_run_crashed');
    }
    if (signal.aborted) return;
    await deps.sleep(register.intervalMs, signal);
  }
}

/** Zeitplan im Container: läuft bis zum Abbruch und holt nach einem Neustart genau einmal nach. */
export async function serve(deps: ServiceDeps, signal: AbortSignal): Promise<number> {
  if (!(await startupCheck(deps))) return 1;
  const register =
    deps.register === undefined ? Promise.resolve() : registerLoop(deps.register, deps, signal);
  const code = await backupSchedule(deps, signal);
  await register;
  return code;
}

async function backupSchedule(deps: ServiceDeps, signal: AbortSignal): Promise<number> {
  // Damit im Protokoll steht, dass der Zeitplan läuft, auch wenn heute nichts fällig ist.
  deps.log('serve_started', {
    intervalSeconds: deps.config.schedule.intervalSeconds,
    storage: deps.storage.kind,
  });
  let retryAt = 0;
  while (!signal.aborted) {
    const now = deps.now().getTime();
    const last = await lastSuccess(deps);
    if (now >= retryAt && isDue(last, deps.now(), deps.config.schedule)) {
      const outcome = await scheduledRun(deps);
      if (outcome === 'failed') retryAt = deps.now().getTime() + RETRY_AFTER_MS;
      if (outcome === 'skipped') retryAt = deps.now().getTime() + LOCK_POLL_MS * 12;
      continue;
    }
    const due = nextRunAt(last, deps.config.schedule)?.getTime() ?? now;
    const wakeAt = Math.max(due, retryAt);
    await deps.sleep(Math.min(Math.max(wakeAt - now, 1_000), MAX_SLEEP_MS), signal);
  }
  return 0;
}
