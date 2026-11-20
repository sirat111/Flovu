// Ersatz für die Anschlussstellen von runBackup und dem Dienst: Datenbanken, Speicher, Dateien und
// Protokoll leben im Arbeitsspeicher. Jeder Aufruf landet in `calls`, damit die Tests die
// Reihenfolge prüfen können, ohne eine Datenbank, einen Speicher-Anbieter oder die Platte zu brauchen.
import { posix as posixPath } from 'node:path';
import type { BackupConfig } from '../../src/config.ts';
import type { Log, LogFields } from '../../src/log.ts';
import type { PipelineResult } from '../../src/pipeline.ts';
import type { ProbeCheck, ProbeDatabase } from '../../src/database/probe.ts';
import type { SelfCheck, SourceDatabase } from '../../src/database/source.ts';
import type { BackupFs } from '../../src/run-backup.ts';
import type {
  BackupStorage,
  PutInput,
  PutResult,
  StorageCheck,
} from '../../src/storage/storage.ts';

export const DIR = '/backups';
export const DATABASE = 'fluvo_pilot';

// Erkennbar unechte Geheimnisse: Keines davon darf je in einer Protokollzeile stehen.
export const SECRETS = {
  sourcePassword: 'Quelle-Geheim-4711',
  probePassword: 'Probe-Geheim-4712',
  s3Secret: 'S3-Geheim-4713',
  s3KeyId: 'FAKEKEYID4714',
  heartbeatToken: 'puls-token-4715',
} as const;

export function testConfig(overrides: Partial<BackupConfig> = {}): BackupConfig {
  return {
    source: {
      host: 'db.invalid',
      port: 5432,
      database: DATABASE,
      user: 'fluvo_backup',
      password: SECRETS.sourcePassword,
      tls: { mode: 'off' },
    },
    probe: {
      host: 'probe.invalid',
      port: 5432,
      user: 'postgres',
      password: SECRETS.probePassword,
    },
    recipient: `age1${'q'.repeat(58)}`,
    dir: DIR,
    schedule: { intervalSeconds: 86_400, anchorSecondsOfDay: 3_600 },
    retention: {
      lockSeconds: 14 * 86_400,
      keepSeconds: 30 * 86_400,
      maxSeconds: 30 * 86_400,
    },
    storage: {
      kind: 's3',
      endpoint: 'https://s3.invalid',
      region: 'eu-central-1',
      bucket: 'fluvo-backup-test',
      prefix: 'test/',
      accessKeyId: SECRETS.s3KeyId,
      secretAccessKey: SECRETS.s3Secret,
      forcePathStyle: true,
      lockMode: 'GOVERNANCE',
    },
    heartbeat: {
      kind: 'http',
      okUrl: `https://puls.invalid/${SECRETS.heartbeatToken}`,
      failUrl: `https://puls.invalid/${SECRETS.heartbeatToken}/fail`,
    },
    register: { heartbeat: { kind: 'off' }, alarmSeconds: 900 },
    lockWaitSeconds: 30,
    ...overrides,
  };
}

// Der Container läuft unter Linux; unter Windows dürfte die Umsetzung Pfade mit `\` bilden. Die Tests
// vergleichen deshalb mit `/`, damit sie auf beiden Plattformen dasselbe prüfen.
export const posix = (path: string): string => path.replaceAll('\\', '/');

export function errno(code: string): Error {
  return Object.assign(new Error(code), { code });
}

export type MemoryFs = {
  fs: BackupFs;
  files: Map<string, string>;
  names(): string[];
};

export function memoryFs(calls: string[], existing: readonly string[] = []): MemoryFs {
  const files = new Map<string, string>(existing.map((name) => [`${DIR}/${name}`, `old:${name}`]));
  const fs: BackupFs = {
    list: async (dir) => {
      calls.push('fs.list');
      const prefix = `${posix(dir).replace(/\/$/, '')}/`;
      return [...files.keys()]
        .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
        .map((key) => key.slice(prefix.length));
    },
    // Wie `link(2)`: legt den Endnamen an und scheitert, wenn es ihn schon gibt.
    link: async (from, to) => {
      calls.push('fs.link');
      const content = files.get(posix(from));
      if (content === undefined) throw errno('ENOENT');
      if (files.has(posix(to))) throw errno('EEXIST');
      files.set(posix(to), content);
    },
    remove: async (path) => {
      calls.push(`fs.remove:${posixPath.basename(posix(path))}`);
      files.delete(posix(path));
    },
  };
  const names = (): string[] =>
    [...files.keys()]
      .filter((key) => key.startsWith(`${DIR}/`))
      .map((key) => key.slice(DIR.length + 1))
      .sort();
  return { fs, files, names };
}

export const ENCRYPTED = 'age-encrypted-fake-content';
export const PIPELINE_OK = {
  ok: true,
  bytes: 4242,
  sha256Base64: 'ZmFrZS1zaGEyNTYtb2YtZW5jcnlwdGVk',
} as const satisfies PipelineResult;

export function pipelineFailure(step: 'dump' | 'encrypt' | 'restore' | 'write'): PipelineResult {
  return { ok: false, step, code: 3, summary: 'pg_restore: error: ERROR:  value …' };
}

// Wie die echte Pipeline: Nur ein erfolgreicher Lauf hinterlässt die verschlüsselte Zwischendatei,
// ein gescheiterter räumt sie selbst weg.
export function fakePipeline(
  calls: string[],
  files: Map<string, string>,
  result: () => PipelineResult = () => PIPELINE_OK,
): { run: (partialPath: string) => Promise<PipelineResult>; paths: string[] } {
  const paths: string[] = [];
  const run = async (partialPath: string): Promise<PipelineResult> => {
    calls.push('pipeline');
    paths.push(posix(partialPath));
    const outcome = result();
    if (outcome.ok) files.set(posix(partialPath), ENCRYPTED);
    return outcome;
  };
  return { run, paths };
}

export const MIGRATION_STATE = '42|1794400000000';
export const OWNERSHIP = [
  'orders|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=arw/fluvo_migrator}',
  'orders|policies|1',
  'tenants|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=r/fluvo_migrator}',
  'tenants|policies|1',
];

export type SourceBehaviour = {
  selfCheck?: () => SelfCheck;
  tryLock?: () => boolean;
  migrationState?: () => string | undefined;
  ownership?: () => string[];
  // Zahl der angewandten Migrationen; 0 = noch kein Umbau. Darf werfen (Ledger nicht lesbar).
  appliedMigrations?: () => number;
};

export type SourceStats = { tryLocks: number; locked: boolean; unlocks: number; closes: number };

export function fakeSource(
  calls: string[],
  behaviour: SourceBehaviour = {},
): { source: SourceDatabase; stats: SourceStats } {
  const stats: SourceStats = { tryLocks: 0, locked: false, unlocks: 0, closes: 0 };
  const source: SourceDatabase = {
    selfCheck: async () => {
      calls.push('source.selfCheck');
      return behaviour.selfCheck?.() ?? { ok: true };
    },
    tryLock: async () => {
      calls.push('source.tryLock');
      stats.tryLocks += 1;
      const got = behaviour.tryLock?.() ?? true;
      if (got) stats.locked = true;
      return got;
    },
    unlock: async () => {
      calls.push('source.unlock');
      stats.unlocks += 1;
    },
    migrationState: async () => {
      calls.push('source.migrationState');
      return behaviour.migrationState === undefined ? MIGRATION_STATE : behaviour.migrationState();
    },
    appliedMigrations: async () => {
      calls.push('source.appliedMigrations');
      return behaviour.appliedMigrations?.() ?? 41;
    },
    ownership: async () => {
      calls.push('source.ownership');
      return behaviour.ownership?.() ?? [...OWNERSHIP];
    },
    close: async () => {
      calls.push('source.close');
      stats.closes += 1;
    },
  };
  return { source, stats };
}

export type ProbeBehaviour = {
  reset?: () => void;
  check?: () => ProbeCheck;
  migrationState?: () => string | undefined;
  ownership?: () => string[];
  drop?: () => void;
};

export function fakeProbe(
  calls: string[],
  behaviour: ProbeBehaviour = {},
): { probe: ProbeDatabase; stats: { drops: number; closes: number } } {
  const stats = { drops: 0, closes: 0 };
  const probe: ProbeDatabase = {
    reset: async () => {
      calls.push('probe.reset');
      behaviour.reset?.();
    },
    check: async () => {
      calls.push('probe.check');
      return behaviour.check?.() ?? { ok: true, tables: 34 };
    },
    migrationState: async () => {
      calls.push('probe.migrationState');
      return behaviour.migrationState === undefined ? MIGRATION_STATE : behaviour.migrationState();
    },
    ownership: async () => {
      calls.push('probe.ownership');
      return behaviour.ownership?.() ?? [...OWNERSHIP];
    },
    drop: async () => {
      calls.push('probe.drop');
      stats.drops += 1;
      behaviour.drop?.();
    },
    close: async () => {
      calls.push('probe.close');
      stats.closes += 1;
    },
  };
  return { probe, stats };
}

export type StorageBehaviour = { check?: () => StorageCheck; put?: () => PutResult };

export function fakeStorage(
  calls: string[],
  behaviour: StorageBehaviour = {},
): { storage: BackupStorage; puts: PutInput[] } {
  const puts: PutInput[] = [];
  const storage: BackupStorage = {
    kind: 's3',
    check: async () => {
      calls.push('storage.check');
      return behaviour.check?.() ?? { ok: true };
    },
    put: async (input) => {
      calls.push('storage.put');
      puts.push(input);
      return behaviour.put?.() ?? { ok: true };
    },
  };
  return { storage, puts };
}

export type LogEntry = { event: string; fields: LogFields };

export function recordingLog(): { log: Log; entries: LogEntry[]; events(): string[] } {
  const entries: LogEntry[] = [];
  const log: Log = (event, fields) => {
    entries.push({ event, fields: fields ?? {} });
  };
  return { log, entries, events: () => entries.map((entry) => entry.event) };
}

// Prüft, dass die genannten Aufrufe in dieser Reihenfolge vorkommen; andere dürfen dazwischen liegen.
export function inOrder(calls: readonly string[], expected: readonly string[]): string[] {
  let from = 0;
  const missing: string[] = [];
  for (const call of expected) {
    const at = calls.indexOf(call, from);
    if (at === -1) missing.push(call);
    else from = at + 1;
  }
  return missing;
}
