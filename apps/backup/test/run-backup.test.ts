import { describe, expect, it } from 'vitest';
import type { PipelineResult } from '../src/pipeline.ts';
import { runBackup, type RunDeps } from '../src/run-backup.ts';
import {
  DIR,
  ENCRYPTED,
  PIPELINE_OK,
  SECRETS,
  errno,
  fakePipeline,
  fakeProbe,
  fakeSource,
  fakeStorage,
  inOrder,
  memoryFs,
  pipelineFailure,
  posix,
  recordingLog,
  testConfig,
  type ProbeBehaviour,
  type SourceBehaviour,
  type StorageBehaviour,
} from './helpers/fakes.ts';

// Ein Lauf ist erst fertig, wenn die verschlüsselte Datei zur Probe zurückgespielt, geprüft, unter
// ihrem Endnamen abgelegt und hochgeladen ist (ADR 0062 D3). Die Probe-Kopie enthält Klartext und
// wird deshalb in jedem Fall wieder verworfen.

const NOW = new Date('2026-11-16T01:00:05.000Z');
const NAME = 'fluvo-fluvo_pilot-20261116T010005Z.dump.age';
const PARTIAL = `${NAME}.partial`;
const DAY_MS = 86_400_000;

type Setup = {
  pipeline?: () => PipelineResult;
  source?: SourceBehaviour;
  probe?: ProbeBehaviour;
  storage?: StorageBehaviour;
  existing?: readonly string[];
};

function setup(o: Setup = {}) {
  const calls: string[] = [];
  const mem = memoryFs(calls, o.existing);
  const pipeline = fakePipeline(calls, mem.files, o.pipeline);
  const source = fakeSource(calls, o.source);
  const probe = fakeProbe(calls, o.probe);
  const storage = fakeStorage(calls, o.storage);
  const log = recordingLog();
  const deps: RunDeps = {
    config: testConfig(),
    now: () => NOW,
    source: source.source,
    probe: probe.probe,
    pipeline: pipeline.run,
    storage: storage.storage,
    fs: mem.fs,
    log: log.log,
  };
  return { calls, mem, pipeline, source, probe, storage, log, deps };
}

describe('runBackup — successful run', () => {
  // Den Endnamen bekommt die Datei erst nach dem Hochladen: Der Zeitplan liest den letzten Erfolg aus
  // den Endnamen, und ein Abzug, der nie am zweiten Ort ankam, darf nicht als Sicherung zählen.
  it('restores into the probe, checks, drops the probe, uploads, finalizes and cleans up in this order', async () => {
    const s = setup();
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: true, name: NAME, bytes: PIPELINE_OK.bytes });
    expect(
      inOrder(s.calls, [
        'probe.reset',
        'pipeline',
        'probe.check',
        'probe.drop',
        'storage.put',
        'fs.link',
        `fs.remove:${PARTIAL}`,
        'fs.list',
      ]),
    ).toEqual([]);
    // Der Vergleich mit der Quelle braucht die Probe-Kopie, also vor dem Verwerfen.
    const drop = s.calls.indexOf('probe.drop');
    expect(s.calls.lastIndexOf('probe.migrationState')).toBeLessThan(drop);
    expect(s.calls.lastIndexOf('probe.ownership')).toBeLessThan(drop);
    expect(s.probe.stats.drops).toBe(1);
  });

  it('writes the pipeline output to the partial name in the backup folder', async () => {
    const s = setup();
    await runBackup(s.deps);
    expect(s.pipeline.paths).toEqual([`${DIR}/${PARTIAL}`]);
  });

  it('leaves only the final file, not the partial one', async () => {
    const s = setup();
    await runBackup(s.deps);
    expect(s.mem.files.get(`${DIR}/${NAME}`)).toBe(ENCRYPTED);
    expect(s.mem.files.has(`${DIR}/${PARTIAL}`)).toBe(false);
  });

  it('uploads the partial file under the final name with the checksum and size of the encrypted stream, locked until now plus the lock period', async () => {
    const s = setup();
    await runBackup(s.deps);
    expect(s.storage.puts).toHaveLength(1);
    const put = s.storage.puts[0];
    expect(put?.name).toBe(NAME);
    expect(posix(put?.filePath ?? '')).toBe(`${DIR}/${PARTIAL}`);
    expect(put?.sha256Base64).toBe(PIPELINE_OK.sha256Base64);
    expect(put?.bytes).toBe(PIPELINE_OK.bytes);
    expect(put?.retainUntil.getTime()).toBe(NOW.getTime() + 14 * DAY_MS);
  });

  it('removes backups older than the keep period and leftover partial files, keeping the newest and foreign files', async () => {
    const s = setup({
      existing: [
        'fluvo-fluvo_pilot-20261001T010000Z.dump.age',
        'fluvo-fluvo_pilot-20261110T010000Z.dump.age',
        'fluvo-fluvo_pilot-20261115T010000Z.dump.age.partial',
        'fluvo-fluvo_other-20260901T010000Z.dump.age',
        'notes.txt',
      ],
    });
    const result = await runBackup(s.deps);
    expect(result.ok).toBe(true);
    expect(s.mem.names()).toEqual(
      [
        NAME,
        'fluvo-fluvo_pilot-20261110T010000Z.dump.age',
        'fluvo-fluvo_other-20260901T010000Z.dump.age',
        'notes.txt',
      ].sort(),
    );
  });
});

describe('runBackup — pipeline failures', () => {
  it.each(['dump', 'encrypt', 'restore', 'write'] as const)(
    'reports a failed %s from the pipeline, drops the probe and neither finalizes nor uploads',
    async (step) => {
      const s = setup({ pipeline: () => pipelineFailure(step) });
      const result = await runBackup(s.deps);
      expect(result).toEqual({ ok: false, step });
      expect(s.probe.stats.drops).toBe(1);
      expect(s.calls).not.toContain('fs.link');
      expect(s.storage.puts).toEqual([]);
      expect(s.mem.names()).toEqual([]);
    },
  );

  it('fails as probe_reset when the probe cannot be prepared, without running the pipeline, and still drops the probe', async () => {
    const s = setup({
      probe: {
        reset: () => {
          throw new Error('probe unreachable');
        },
      },
    });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: false, step: 'probe_reset' });
    expect(s.calls).not.toContain('pipeline');
    expect(s.probe.stats.drops).toBe(1);
    expect(s.storage.puts).toEqual([]);
  });
});

describe('runBackup — probe check', () => {
  it('fails as probe_check when the restored copy fails its checks and removes the partial file', async () => {
    const s = setup({ probe: { check: () => ({ ok: false, findings: ['unsealed'] }) } });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: false, step: 'probe_check' });
    expect(s.mem.files.has(`${DIR}/${PARTIAL}`)).toBe(false);
    expect(s.mem.files.has(`${DIR}/${NAME}`)).toBe(false);
    expect(s.calls).not.toContain('fs.link');
    expect(s.storage.puts).toEqual([]);
    expect(s.probe.stats.drops).toBe(1);
  });

  it('fails as probe_check when the migration state matches but ownership differs', async () => {
    const s = setup({
      probe: {
        ownership: () => [
          'orders|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=arw/fluvo_migrator}',
          'orders|policies|0',
          'tenants|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=r/fluvo_migrator}',
          'tenants|policies|1',
        ],
      },
    });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: false, step: 'probe_check' });
    expect(s.mem.files.has(`${DIR}/${PARTIAL}`)).toBe(false);
    expect(s.calls).not.toContain('fs.link');
    expect(s.storage.puts).toEqual([]);
    expect(s.probe.stats.drops).toBe(1);
  });

  it('compares ownership as a set: the same lines in another order pass', async () => {
    const s = setup({
      probe: {
        ownership: () => [
          'tenants|policies|1',
          'orders|policies|1',
          'tenants|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=r/fluvo_migrator}',
          'orders|r|fluvo_migrator|{fluvo_migrator=arwdDxtm/fluvo_migrator,fluvo_app=arw/fluvo_migrator}',
        ],
      },
    });
    const result = await runBackup(s.deps);
    expect(result.ok).toBe(true);
  });

  it.each([
    {
      label: 'the migration states differ',
      source: { migrationState: () => '43|1794500000000' },
      probe: {},
    },
    {
      label: 'the source state is unreadable',
      source: { migrationState: () => undefined },
      probe: {},
    },
    {
      label: 'the probe state is unreadable',
      source: {},
      probe: { migrationState: () => undefined },
    },
  ])('logs compare_skipped and still succeeds when $label', async ({ source, probe }) => {
    const s = setup({
      source,
      // Ohne gleichen Stand ist der Besitz nicht vergleichbar; eine Abweichung darf nicht zählen.
      probe: { ...probe, ownership: () => ['tenants|policies|0'] },
    });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: true, name: NAME, bytes: PIPELINE_OK.bytes });
    expect(s.log.events()).toContain('compare_skipped');
    expect(s.storage.puts).toHaveLength(1);
  });
});

describe('runBackup — after the probe', () => {
  it('fails as finalize when the final name cannot be linked after the upload, and removes the partial file', async () => {
    const s = setup();
    const result = await runBackup({
      ...s.deps,
      fs: {
        ...s.deps.fs,
        link: async () => {
          s.calls.push('fs.link');
          throw errno('EIO');
        },
      },
    });
    expect(result).toEqual({ ok: false, step: 'finalize' });
    expect(s.probe.stats.drops).toBe(1);
    expect(s.mem.files.has(`${DIR}/${PARTIAL}`)).toBe(false);
  });

  it('fails as finalize and leaves an existing final file untouched', async () => {
    const s = setup({ existing: [NAME] });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: false, step: 'finalize' });
    expect(s.mem.files.get(`${DIR}/${NAME}`)).toBe(`old:${NAME}`);
  });

  // Nur ein abgelegter Abzug zählt: Liegt nach einem gescheiterten Hochladen kein Endname im Ordner,
  // sieht der Zeitplan keinen Erfolg und versucht es nach der Wartezeit erneut.
  it('fails as upload when the storage rejects the file and leaves no final name behind', async () => {
    const s = setup({ storage: { put: () => ({ ok: false, reason: 'unreachable' }) } });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: false, step: 'upload' });
    expect(s.mem.files.has(`${DIR}/${NAME}`)).toBe(false);
    expect(s.mem.files.has(`${DIR}/${PARTIAL}`)).toBe(false);
    expect(s.calls).not.toContain('fs.link');
  });

  it('fails as cleanup when the folder cannot be listed after a successful upload', async () => {
    const s = setup();
    const result = await runBackup({
      ...s.deps,
      fs: {
        ...s.deps.fs,
        list: async () => {
          throw errno('EACCES');
        },
      },
    });
    expect(result).toEqual({ ok: false, step: 'cleanup' });
    expect(s.storage.puts).toHaveLength(1);
    expect(s.mem.files.get(`${DIR}/${NAME}`)).toBe(ENCRYPTED);
  });
});

describe('runBackup — dropping the probe fails', () => {
  it('fails as probe_check when the probe copy cannot be dropped, because a plaintext copy left in the probe must not pass as a good run', async () => {
    const s = setup({
      probe: {
        drop: () => {
          throw new Error('drop failed');
        },
      },
    });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: false, step: 'probe_check' });
    expect(s.probe.stats.drops).toBe(1);
  });

  it('keeps the pipeline step as the reason when dropping the probe fails as well', async () => {
    const s = setup({
      pipeline: () => pipelineFailure('restore'),
      probe: {
        drop: () => {
          throw new Error('drop failed');
        },
      },
    });
    const result = await runBackup(s.deps);
    expect(result).toEqual({ ok: false, step: 'restore' });
  });
});

describe('runBackup — log', () => {
  it.each<{ label: string; o: Setup }>([
    { label: 'a successful run', o: {} },
    { label: 'a failed pipeline', o: { pipeline: () => pipelineFailure('restore') } },
    {
      label: 'a failed probe check',
      o: { probe: { check: () => ({ ok: false, findings: ['app_privileged'] }) } },
    },
    { label: 'a failed upload', o: { storage: { put: () => ({ ok: false, reason: 'denied' }) } } },
  ])('never writes a password, key or heartbeat address into the log for $label', async ({ o }) => {
    const s = setup(o);
    await runBackup(s.deps);
    expect(s.log.entries.length).toBeGreaterThan(0);
    const written = JSON.stringify(s.log.entries);
    for (const secret of Object.values(SECRETS)) expect(written).not.toContain(secret);
    expect(written).not.toContain('puls.invalid');
    expect(written).not.toContain('s3.invalid');
  });
});
