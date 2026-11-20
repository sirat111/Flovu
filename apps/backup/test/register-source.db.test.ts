import { afterEach, describe, expect, it } from 'vitest';
import type { BackupConfig } from '../src/config.ts';
import { connectRegisterSource } from '../src/database/register-source.ts';
import { registerObjectName } from '../src/register/entry.ts';
import type { RegisterSource } from '../src/register/push.ts';

// Lesen des Löschregisters gegen die echte Test-DB, verbunden als Sicherungsrolle (ADR 0066 Abschnitt 7). Was im
// Register steht, schreiben die Kern-Tests; hier geht es darum, dass die Rolle es lesen darf, die Abfragen zur Form
// des Eintrags passen und der Schnappschuss lesbar ist. Die Rückspiel-Probe in apps/api liest mit derselben Abfrage.

function sourceConfig(): BackupConfig['source'] {
  const user = process.env.FLOVU_BACKUP_USER;
  const password = process.env.FLOVU_BACKUP_PASSWORD;
  if (user === undefined || user === '' || password === undefined || password === '') {
    throw new Error('FLOVU_BACKUP_USER und FLOVU_BACKUP_PASSWORD fehlen in der Test-Umgebung.');
  }
  return {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || '5432'),
    database: process.env.PGDATABASE || 'fluvo_test',
    user,
    password,
    tls: { mode: 'off' },
  };
}

const opened: RegisterSource[] = [];

async function open(): Promise<RegisterSource> {
  const source = await connectRegisterSource(sourceConfig());
  opened.push(source);
  return source;
}

afterEach(async () => {
  await Promise.all(opened.splice(0).map((source) => source.close().catch(() => undefined)));
});

describe('connectRegisterSource as the backup role', () => {
  it('reads entries in number order across restaurants, and each one again by its number', async () => {
    const source = await open();
    const rows = await source.after('0', 50);
    for (let i = 1; i < rows.length; i += 1) {
      expect(BigInt(rows[i]?.seq ?? '0')).toBeGreaterThan(BigInt(rows[i - 1]?.seq ?? '0'));
    }
    const first = rows[0];
    if (first !== undefined) {
      const again = await source.entryAt(first.seq);
      expect(again).toEqual(first);
      expect(registerObjectName(again ?? first)).toBe(registerObjectName(first));
    }
  });

  it('finds nothing above the last number and nothing at a number that was never given', async () => {
    const source = await open();
    expect(await source.after('9223372036854775806', 10)).toEqual([]);
    expect(await source.entryAt('9223372036854775806')).toBeUndefined();
  });

  it('reads a snapshot whose oldest running transaction is not after the next one', async () => {
    const source = await open();
    const snapshot = await source.snapshot();
    expect(snapshot.xmin).toBeGreaterThan(0n);
    expect(snapshot.xmin).toBeLessThanOrEqual(snapshot.xmax);
  });
});
