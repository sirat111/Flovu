import { afterEach, describe, expect, it, vi } from 'vitest';
// Ein Fehler einer Verbindung im Leerlauf (Server neu gestartet, Netz weg) kommt als 'error'-Ereignis am
// Pool an. Ohne Zuhörer wirft Node es als unbehandelten Fehler und beendet den Prozess. Echter pg-Pool,
// ohne Verbindung aufzubauen: geprüft wird nur das Ereignis am Pool.
import {
  type PoolErrorLogEntry,
  createPool,
  getPool,
  resolvePoolConfig,
  setDatabaseErrorLog,
} from '../src/pool.js';

function poolWithLog(): { pool: ReturnType<typeof createPool>; entries: PoolErrorLogEntry[] } {
  const entries: PoolErrorLogEntry[] = [];
  const pool = createPool(resolvePoolConfig({ VITEST: 'true' }), (entry) => entries.push(entry));
  return { pool, entries };
}

describe('createPool idle error handling', () => {
  it('lässt den Prozess bei einem Fehler einer Leerlauf-Verbindung weiterlaufen', async () => {
    const { pool } = poolWithLog();
    expect(() => pool.emit('error', new Error('connection terminated unexpectedly'))).not.toThrow();
    await pool.end();
  });

  it('protokolliert nur Fehlername und Fehlercode, keinen Text', async () => {
    const { pool, entries } = poolWithLog();
    const error = Object.assign(new Error('host db.internal user fluvo_app: terminated'), {
      code: '57P01',
    });
    pool.emit('error', error);
    expect(entries).toEqual([{ event: 'db_pool_idle_error', name: 'Error', code: '57P01' }]);
    expect(JSON.stringify(entries)).not.toContain('db.internal');
    await pool.end();
  });

  it('lässt einen fehlenden Fehlercode weg', async () => {
    const { pool, entries } = poolWithLog();
    pool.emit('error', new TypeError('socket closed'));
    expect(entries).toEqual([{ event: 'db_pool_idle_error', name: 'TypeError' }]);
    await pool.end();
  });

  it('übernimmt Name und Code nur in unverdächtiger Form', async () => {
    const { pool, entries } = poolWithLog();
    const error = Object.assign(new Error('x'), { code: 'user=fluvo_app host=db.internal' });
    error.name = 'Error for +49 30 23125 000';
    pool.emit('error', error);
    expect(entries).toEqual([{ event: 'db_pool_idle_error', name: 'unknown', code: 'unknown' }]);
    await pool.end();
  });

  it('protokolliert auch einen Wert, der kein Error ist, ohne seinen Inhalt', async () => {
    const { pool, entries } = poolWithLog();
    pool.emit('error', 'host db.internal unreachable');
    expect(entries).toEqual([{ event: 'db_pool_idle_error', name: 'unknown' }]);
    await pool.end();
  });
});

// Der Pool entsteht beim ersten Zugriff irgendwo im Prozess, der Logger erst beim Aufbau der App: das
// Ziel muss deshalb auch für einen schon bestehenden Pool gelten.
describe('setDatabaseErrorLog', () => {
  afterEach(() => {
    setDatabaseErrorLog();
    vi.restoreAllMocks();
  });

  it('leitet Fehler des schon bestehenden Pools an das gesetzte Ziel', () => {
    const pool = getPool();
    const entries: PoolErrorLogEntry[] = [];
    setDatabaseErrorLog((entry) => entries.push(entry));
    pool.emit('error', Object.assign(new Error('host db.internal'), { code: '57P01' }));
    expect(entries).toEqual([{ event: 'db_pool_idle_error', name: 'Error', code: '57P01' }]);
  });

  it('schreibt ohne gesetztes Ziel eine Zeile auf stderr', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    getPool().emit('error', new TypeError('socket closed'));
    expect(write).toHaveBeenCalledWith('{"event":"db_pool_idle_error","name":"TypeError"}\n');
  });
});
