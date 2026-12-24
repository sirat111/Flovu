// Steuerung des Sicherungs-Containers (ADR 0062 D5). `serve` ist der Zeitplan im Container, `once`
// die Sicherung vor einem Deploy. Doppelläufe verhindert eine Advisory-Sperre in der Datenbank: Sie
// hängt an der Verbindung, braucht weder Tabelle noch Schreibrecht und ist frei, sobald die
// Verbindung abreißt. Uhr und Warten werden hereingereicht (testbar).
import type { BackupConfig } from './config.ts';
import type { FailureMark } from './failure-mark.ts';
import type { Heartbeat } from './heartbeat.ts';
import type { Log, LogFields } from './log.ts';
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
  /** Übersteht einen Neustart; solange er gesetzt ist, meldet der Start nie „gut“. */
  failureMark: FailureMark;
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
// Nach einem Neustart des Servers laufen alle Container zugleich an (`depends_on` gilt nur für `compose up`): So lange
// darf eine Gegenstelle zum Hochfahren brauchen, bevor ihr Fehlen ein Alarm ist.
const START_WAIT_MS = 5 * 60_000;
const START_POLL_MS = 5_000;

async function closeQuietly(db: { close(): Promise<void> }, log: Log): Promise<void> {
  try {
    await db.close();
  } catch {
    // Die Verbindung ist ohnehin weg; die Sperre fällt damit vom Server aus frei.
    log('close_failed');
  }
}

// `passing`: kann sich von selbst geben, weil die Gegenstelle noch hochfährt. Eine falsche Rolle oder ein Speicher
// ohne Sperre gibt sich nie.
type StartProblem = { event: string; fields?: LogFields; passing: boolean };

async function sourceProblem(deps: ServiceDeps): Promise<StartProblem | undefined> {
  const unreachable: StartProblem = { event: 'source_unreachable', passing: true };
  let source: SourceDatabase;
  try {
    source = await deps.openSource();
  } catch {
    return unreachable;
  }
  try {
    const self = await source.selfCheck();
    if (self.ok) return undefined;
    const fields = { problems: self.problems.join(',') };
    return { event: 'self_check_failed', fields, passing: false };
  } catch {
    // Die Verbindung riss während der Prüfung ab, etwa weil die Datenbank gerade startet.
    return unreachable;
  } finally {
    await closeQuietly(source, deps.log);
  }
}

async function storageProblem(deps: ServiceDeps): Promise<StartProblem | undefined> {
  const storage = await deps.storage.check();
  if (storage.ok) return undefined;
  const passing = storage.reason === 'unreachable' || storage.reason === 'unknown';
  return { event: 'storage_check_failed', fields: { reason: storage.reason }, passing };
}

async function startProblems(deps: ServiceDeps): Promise<StartProblem[]> {
  const found = [await sourceProblem(deps), await storageProblem(deps)];
  return found.filter((problem) => problem !== undefined);
}

function logProblems(deps: ServiceDeps, problems: readonly StartProblem[]): void {
  for (const problem of problems) deps.log(problem.event, problem.fields);
}

/** Rolle und Speicher-Einstellungen vor einem einzelnen Lauf prüfen. Scheitert etwas, ist der Lauf gescheitert. */
export async function startupCheck(deps: ServiceDeps): Promise<boolean> {
  const problems = await startProblems(deps);
  if (problems.length === 0) return true;
  logProblems(deps, problems);
  await reportFailedRun(deps);
  return false;
}

/** Wie `startupCheck`, wartet aber einige Minuten auf Gegenstellen, die noch hochfahren. */
async function waitForStart(
  deps: ServiceDeps,
  signal: AbortSignal,
): Promise<'ready' | 'refused' | 'aborted'> {
  const deadline = deps.now().getTime() + START_WAIT_MS;
  let announced = false;
  while (!signal.aborted) {
    const problems = await startProblems(deps);
    if (problems.length === 0) return 'ready';
    const left = deadline - deps.now().getTime();
    if (left <= 0 || problems.some((problem) => !problem.passing)) {
      logProblems(deps, problems);
      // Ohne Merker: Es scheiterte kein Lauf, und der nächste Start prüft dasselbe noch einmal.
      await deps.heartbeat.failed();
      return 'refused';
    }
    if (!announced) deps.log('start_waiting', { seconds: Math.ceil(left / 1000) });
    announced = true;
    await deps.sleep(Math.min(START_POLL_MS, left), signal);
  }
  return 'aborted';
}

// Die Wegwerf-Probe richtet sich nach jedem Neustart im Arbeitsspeicher neu ein und kommt deshalb später als die
// Datenbank; jeder Lauf gibt ihr diese Zeit. Wird der Dienst währenddessen beendet, ist das kein Fehlschlag.
async function openProbeWhenUp(
  deps: ServiceDeps,
  signal: AbortSignal,
): Promise<ProbeDatabase | 'aborted'> {
  const deadline = deps.now().getTime() + START_WAIT_MS;
  for (;;) {
    try {
      return await deps.openProbe();
    } catch (error) {
      const left = deadline - deps.now().getTime();
      if (left <= 0) {
        deps.log('probe_unreachable');
        throw error;
      }
      await deps.sleep(Math.min(START_POLL_MS, left), signal);
      if (signal.aborted) return 'aborted';
    }
  }
}

async function runWithLockedSource(
  deps: ServiceDeps,
  source: SourceDatabase,
  signal: AbortSignal,
): Promise<RunResult | 'aborted'> {
  const probe = await openProbeWhenUp(deps, signal);
  if (probe === 'aborted') {
    deps.log('run_aborted');
    return 'aborted';
  }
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

// Der Merker ist nur eine Hilfe für den nächsten Start: Lässt er sich nicht schreiben, geht die Meldung trotzdem hinaus.
async function reportFailedRun(deps: ServiceDeps): Promise<void> {
  await deps.failureMark.set().catch(() => deps.log('failure_mark_write_failed'));
  await deps.heartbeat.failed();
}

async function report(deps: ServiceDeps, result: RunResult): Promise<number> {
  if (result.ok) {
    await deps.failureMark.clear().catch(() => deps.log('failure_mark_write_failed'));
    await deps.heartbeat.ok();
    return 0;
  }
  await reportFailedRun(deps);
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
    await reportFailedRun(deps);
    return 1;
  }
  try {
    if (!(await waitForLock(deps, source, signal))) {
      deps.log('lock_timeout');
      await reportFailedRun(deps);
      return 1;
    }
    try {
      if (await nothingToBackUp(deps, source)) return 0;
      const result = await runWithLockedSource(deps, source, signal);
      // Ohne Sicherung läuft der Deploy nicht weiter, auch wenn der Abbruch kein Alarm ist.
      return result === 'aborted' ? 1 : await report(deps, result);
    } finally {
      await source.unlock().catch(() => deps.log('unlock_failed'));
    }
  } catch {
    deps.log('run_crashed');
    await reportFailedRun(deps);
    return 1;
  } finally {
    await closeQuietly(source, deps.log);
  }
}

type CycleOutcome = 'succeeded' | 'failed' | 'skipped';

async function scheduledRun(deps: ServiceDeps, signal: AbortSignal): Promise<CycleOutcome> {
  let source: SourceDatabase;
  try {
    source = await deps.openSource();
  } catch {
    deps.log('source_unreachable');
    await reportFailedRun(deps);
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
      const result = await runWithLockedSource(deps, source, signal);
      if (result === 'aborted') return 'skipped';
      return (await report(deps, result)) === 0 ? 'succeeded' : 'failed';
    } finally {
      await source.unlock().catch(() => deps.log('unlock_failed'));
    }
  } catch {
    deps.log('run_crashed');
    await reportFailedRun(deps);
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

/**
 * Zeitplan im Container: wartet beim Start einige Minuten auf Datenbank und Speicher, läuft dann bis zum Abbruch und
 * holt nach einem Neustart genau einmal nach.
 */
export async function serve(deps: ServiceDeps, signal: AbortSignal): Promise<number> {
  const start = await waitForStart(deps, signal);
  if (start !== 'ready') return start === 'aborted' ? 0 : 1;
  const register =
    deps.register === undefined ? Promise.resolve() : registerLoop(deps.register, deps, signal);
  const code = await backupSchedule(deps, signal);
  await register;
  return code;
}

async function lastRunFailed(deps: ServiceDeps): Promise<boolean> {
  try {
    return await deps.failureMark.isSet();
  } catch {
    // Nicht lesbar: lieber kein „gut“ als ein falsches.
    deps.log('failure_mark_unreadable');
    return true;
  }
}

// Ein früherer Start kann „gescheitert“ gemeldet haben, weil die Datenbank zu lange brauchte; ohne diese Meldung bliebe
// der Alarm bis zum nächsten Lauf stehen. „gut“ nur, wenn die letzte Sicherung frisch ist und der letzte Lauf gelang.
async function reportFreshBackup(deps: ServiceDeps): Promise<void> {
  const last = await lastSuccess(deps);
  const now = deps.now();
  // Ein Zeitstempel aus der Zukunft (falsch gehende Uhr) belegt keine frische Sicherung.
  if (last === undefined || last > now || isDue(last, now, deps.config.schedule)) return;
  if (await lastRunFailed(deps)) return;
  await deps.heartbeat.ok();
}

async function backupSchedule(deps: ServiceDeps, signal: AbortSignal): Promise<number> {
  // Damit im Protokoll steht, dass der Zeitplan läuft, auch wenn heute nichts fällig ist.
  deps.log('serve_started', {
    intervalSeconds: deps.config.schedule.intervalSeconds,
    storage: deps.storage.kind,
  });
  await reportFreshBackup(deps);
  let retryAt = 0;
  while (!signal.aborted) {
    const now = deps.now().getTime();
    const last = await lastSuccess(deps);
    if (now >= retryAt && isDue(last, deps.now(), deps.config.schedule)) {
      const outcome = await scheduledRun(deps, signal);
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
