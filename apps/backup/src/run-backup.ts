// Ein Sicherungslauf (ADR 0062 D3): Probe vorbereiten, Abzug verschließen und zugleich in die Probe
// spielen, die Kopie prüfen und verwerfen, die verschlüsselte Datei fertig benennen, am zweiten Ort
// ablegen, alte Stände im Ordner aufräumen. Nur ein geprüfter Abzug zählt als Sicherung.
import { join } from 'node:path';
import type { BackupConfig } from './config.ts';
import type { Log } from './log.ts';
import { backupName, partialName } from './names.ts';
import type { PipelineResult, PipelineStep } from './pipeline.ts';
import type { ProbeDatabase } from './database/probe.ts';
import type { SourceDatabase } from './database/source.ts';
import { filesToRemove } from './retention.ts';
import type { BackupStorage } from './storage/storage.ts';

export type RunStep =
  'probe_reset' | PipelineStep | 'probe_check' | 'finalize' | 'upload' | 'cleanup';
export type RunResult = { ok: true; name: string; bytes: number } | { ok: false; step: RunStep };
export type BackupFs = {
  list(dir: string): Promise<string[]>;
  link(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
};
export type RunDeps = {
  config: BackupConfig;
  now: () => Date;
  source: SourceDatabase;
  probe: ProbeDatabase;
  pipeline: (partialPath: string) => Promise<PipelineResult>;
  storage: BackupStorage;
  fs: BackupFs;
  log: Log;
};

class StepFailed extends Error {
  readonly step: RunStep;
  constructor(step: RunStep) {
    super(step);
    this.step = step;
  }
}

async function attempt<T>(step: RunStep, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof StepFailed) throw error;
    throw new StepFailed(step);
  }
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((line) => right.has(line));
};

// Besitzer, Rechte und Policies der Kopie wie in Produktion — nur vergleichbar bei gleichem
// Migrationsstand; sonst wird nur dieser Vergleich übersprungen.
async function compareWithSource(deps: RunDeps): Promise<void> {
  const [sourceState, probeState] = await Promise.all([
    deps.source.migrationState(),
    deps.probe.migrationState(),
  ]);
  if (sourceState === undefined || sourceState !== probeState) {
    deps.log('compare_skipped');
    return;
  }
  const [sourceLines, probeLines] = await Promise.all([
    deps.source.ownership(),
    deps.probe.ownership(),
  ]);
  if (!sameSet(sourceLines, probeLines)) {
    deps.log('ownership_differs', { lines: Math.abs(sourceLines.length - probeLines.length) });
    throw new StepFailed('probe_check');
  }
}

async function checkProbe(deps: RunDeps): Promise<number> {
  const result = await deps.probe.check();
  if (!result.ok) {
    deps.log('probe_findings', { findings: result.findings.join(',') });
    throw new StepFailed('probe_check');
  }
  await compareWithSource(deps);
  return result.tables;
}

// Abzug in die Probe und in die Zwischendatei, Prüfung der Kopie. Die Kopie enthält Klartext und wird
// immer verworfen; scheitert schon das, gilt der Lauf als gescheitert.
async function dumpAndProbe(
  deps: RunDeps,
  partialPath: string,
): Promise<{ bytes: number; sha256Base64: string; tables: number }> {
  let primary: StepFailed | undefined;
  let outcome: { bytes: number; sha256Base64: string; tables: number } | undefined;
  try {
    await attempt('probe_reset', () => deps.probe.reset());
    const piped = await deps.pipeline(partialPath);
    if (!piped.ok) {
      deps.log('pipeline_failed', {
        step: piped.step,
        code: piped.code ?? -1,
        summary: piped.summary,
      });
      throw new StepFailed(piped.step);
    }
    const tables = await attempt('probe_check', () => checkProbe(deps));
    outcome = { bytes: piped.bytes, sha256Base64: piped.sha256Base64, tables };
  } catch (error) {
    primary = error instanceof StepFailed ? error : new StepFailed('probe_check');
  }
  try {
    await deps.probe.drop();
  } catch {
    deps.log('probe_drop_failed');
    primary ??= new StepFailed('probe_check');
  }
  if (primary !== undefined || outcome === undefined) {
    await deps.fs.remove(partialPath).catch(() => deps.log('partial_remove_failed'));
    throw primary ?? new StepFailed('probe_check');
  }
  return outcome;
}

// Erst ablegen, dann den Endnamen vergeben: Der Zeitplan liest den letzten Erfolg aus den Endnamen im
// Ordner, und nur ein Abzug, der am zweiten Ort angekommen ist, zählt als Sicherung. Scheitert das
// Ablegen, verschwindet die Zwischendatei; der nächste Versuch macht einen frischen Abzug.
async function uploadAndFinalize(
  deps: RunDeps,
  paths: { partial: string; final: string; name: string },
  piped: { bytes: number; sha256Base64: string },
): Promise<void> {
  const dropPartial = (): Promise<void> =>
    deps.fs.remove(paths.partial).catch(() => deps.log('partial_remove_failed'));
  const retainUntil = new Date(deps.now().getTime() + deps.config.retention.lockSeconds * 1000);
  const put = await deps.storage
    .put({ name: paths.name, filePath: paths.partial, ...piped, retainUntil })
    .catch(() => ({ ok: false, reason: 'unknown' }) as const);
  if (!put.ok) {
    deps.log('upload_failed', { reason: put.reason });
    await dropPartial();
    throw new StepFailed('upload');
  }
  try {
    // link legt den Endnamen an und scheitert, wenn es ihn schon gibt; nie überschreiben.
    await deps.fs.link(paths.partial, paths.final);
  } catch {
    await dropPartial();
    throw new StepFailed('finalize');
  }
  await dropPartial();
}

async function cleanUp(deps: RunDeps, now: Date): Promise<number> {
  const { dir, source, retention } = deps.config;
  const names = await deps.fs.list(dir);
  const old = filesToRemove(names, source.database, now, retention);
  for (const name of old) await deps.fs.remove(join(dir, name));
  return old.length;
}

export async function runBackup(deps: RunDeps): Promise<RunResult> {
  const startedAt = deps.now();
  const name = backupName(deps.config.source.database, startedAt);
  const paths = {
    name,
    final: join(deps.config.dir, name),
    partial: join(deps.config.dir, partialName(name)),
  };
  deps.log('run_started', { name });
  try {
    const { tables, ...piped } = await dumpAndProbe(deps, paths.partial);
    await uploadAndFinalize(deps, paths, piped);
    const removed = await attempt('cleanup', () => cleanUp(deps, startedAt));
    deps.log('run_succeeded', { name, bytes: piped.bytes, tables, removed });
    return { ok: true, name, bytes: piped.bytes };
  } catch (error) {
    const step = error instanceof StepFailed ? error.step : 'probe_check';
    deps.log('run_failed', { step });
    return { ok: false, step };
  }
}
