import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Fällt eine ruhende Verbindung des Betreiber-Pools weg (ADR 0069 A), landet der Fehler im selben Protokoll
// wie beim Laufzeit-Pool: an dem Ziel, das die App mit `setDatabaseErrorLog` setzt, nur mit Name und Code.
// Echter pg-Pool ohne Verbindung; die Umgebung ist erfunden.
import { getOperatorPool } from '../src/operator/pool.js';
import { type PoolErrorLogEntry, setDatabaseErrorLog } from '../src/pool.js';

describe('operator pool idle error handling', () => {
  beforeEach(() => {
    vi.stubEnv('PGHOST', 'db.erfunden.invalid');
    vi.stubEnv('PGPORT', '5432');
    vi.stubEnv('PGDATABASE', 'fluvo_erfunden');
    vi.stubEnv('FLOVU_OPERATOR_USER', 'fluvo_operator');
    vi.stubEnv('FLOVU_OPERATOR_PASSWORD', 'erfunden-betreiber-geheimnis-5e21');
  });

  afterEach(() => {
    setDatabaseErrorLog();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends an idle error to the target set with setDatabaseErrorLog', () => {
    const pool = getOperatorPool();
    const entries: PoolErrorLogEntry[] = [];
    setDatabaseErrorLog((entry) => entries.push(entry));
    pool.emit(
      'error',
      Object.assign(new Error('host db.erfunden.invalid user fluvo_operator'), { code: '57P01' }),
    );
    expect(entries).toEqual([{ event: 'db_pool_idle_error', name: 'Error', code: '57P01' }]);
  });
});
