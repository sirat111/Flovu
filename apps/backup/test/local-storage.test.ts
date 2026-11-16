import { describe, expect, it } from 'vitest';
import { localOnlyStorage } from '../src/storage/storage.ts';

// Ohne zweiten Ort (Entwicklung, erster Testserver) bleibt die verschlüsselte Datei nur im Ordner
// des Containers; Prüfung und Ablage gelingen, ohne etwas zu tun.

describe('localOnlyStorage', () => {
  it('is of kind local-only', () => {
    expect(localOnlyStorage().kind).toBe('local-only');
  });

  it('passes the check', async () => {
    await expect(localOnlyStorage().check()).resolves.toEqual({ ok: true });
  });

  it('accepts every file without doing anything', async () => {
    await expect(
      localOnlyStorage().put({
        name: 'fluvo-fluvo-20261116T010000Z.dump.age',
        filePath: '/backups/fluvo-fluvo-20261116T010000Z.dump.age',
        sha256Base64: 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=',
        bytes: 1234,
        retainUntil: new Date('2026-11-30T01:00:00Z'),
      }),
    ).resolves.toEqual({ ok: true });
  });
});
