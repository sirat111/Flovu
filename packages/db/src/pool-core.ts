import { type NodePgDatabase, drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig as PgPoolConfig } from 'pg';
import { z } from 'zod';
import type { DatabaseSsl } from './database-tls.js';
import * as schema from './schema/index.js';

// Allgemeine Teile jedes Pools dieses Pakets, ohne einen Pool selbst: Erzeugung, Zeitlimits, Fehlerprotokoll und
// die Transaktion, die eine Verbindung bei jedem Fehler verwirft. Der Laufzeit-Pool (`pool.ts`, angemeldet als
// `fluvo_app`) baut darauf auf, ebenso der Pool des Betreiber-Bereichs (`operator/pool.ts`, ADR 0069 A). Getrennt,
// damit der Betreiber-Zugang den Laufzeit-Pool nicht einmal erreicht: Die Importregel
// `operator-code-reaches-only-allowed-db` in .dependency-cruiser.cjs erlaubt ihm dieses Modul, `pool.ts` nicht.

// Eine Aktion soll nach wenigen Sekunden laut scheitern statt an einer Sperre zu haengen.
// positive(): 0 hiesse in PostgreSQL "kein Limit" — das Gegenteil der Absicht.
export const TIMEOUT_FIELDS = {
  FLOVU_LOCK_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  FLOVU_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  // Abstand des Client-Limits zum Server-Limit. Tests verkuerzen ihn, um das Client-Limit ohne lange
  // Wartezeit zu erreichen; als Aufschlag kann es nie vor dem Server-Limit greifen.
  FLOVU_QUERY_TIMEOUT_BUFFER_MS: z.coerce.number().int().positive().default(5000),
};

export interface PoolConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly max?: number;
  readonly lockTimeoutMs: number;
  readonly statementTimeoutMs: number;
  readonly queryTimeoutBufferMs: number;
  // TLS zur Datenbank (Q32); die Zertifikatsdatei ist hier schon gelesen.
  readonly ssl: DatabaseSsl;
}

// Wartet der Pool auf eine Verbindung (alle belegt, Datenbank nicht erreichbar), gibt er nach dieser Frist
// auf, statt die Anfrage endlos haengen zu lassen — fuer jeden Weg zur Datenbank.
const CONNECTION_TIMEOUT_MS = 5_000;
// Ohne Angabe wartet das Betriebssystem bis zur ersten Keepalive-Probe oft zwei Stunden.
const KEEP_ALIVE_INITIAL_DELAY_MS = 10_000;

// Optionen des pg-Pools aus der geprueften Konfiguration; rein, damit sie ohne Datenbank pruefbar sind. Die
// Limits gehen als Startoption mit, damit sie fuer jede Verbindung des Pools gelten.
export function poolOptions(config: PoolConfig): PgPoolConfig {
  return {
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ...(config.max !== undefined ? { max: config.max } : {}),
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    // `statement_timeout` wirkt nur im Server. Antwortet eine halb offene Verbindung nie (Server eingefroren,
    // Failover, NAT-Eintrag verworfen), bricht erst dieses Limit im Client ab. Der Puffer laesst dem Abbruch
    // des Servers Vorrang.
    query_timeout: config.statementTimeoutMs + config.queryTimeoutBufferMs,
    // TCP-Keepalive laesst tote Verbindungen im Leerlauf auffallen, statt sie spaeter auszugeben.
    keepAlive: true,
    keepAliveInitialDelayMillis: KEEP_ALIVE_INITIAL_DELAY_MS,
    options: `-c lock_timeout=${config.lockTimeoutMs} -c statement_timeout=${config.statementTimeoutMs}`,
    // Immer gesetzt, auch als `false`: Sonst entschiede node-pg selbst nach PGSSLMODE.
    ssl: config.ssl,
  };
}

export type Database = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface PoolErrorLogEntry {
  readonly event: 'db_pool_idle_error' | 'db_pool_checked_out_error';
  readonly name: string;
  readonly code?: string;
}

// Name und Code nur in der erwarteten Form (Klassenname, SQLSTATE, Node-Fehlercode): der Fehlertext und
// alles Abweichende kann Verbindungsdaten tragen und bleibt draussen.
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const SAFE_CODE = /^[A-Z0-9_]{1,32}$/;

export function safeErrorParts(error: unknown): { readonly name: string; readonly code?: string } {
  if (!(error instanceof Error)) return { name: 'unknown' };
  const name = SAFE_NAME.test(error.name) ? error.name : 'unknown';
  const code: unknown = 'code' in error ? error.code : undefined;
  if (code === undefined) return { name };
  const safeCode = typeof code === 'string' && SAFE_CODE.test(code) ? code : 'unknown';
  return { name, code: safeCode };
}

function errorLogEntry(event: PoolErrorLogEntry['event'], error: unknown): PoolErrorLogEntry {
  return { event, ...safeErrorParts(error) };
}

function writeToStderr(entry: PoolErrorLogEntry): void {
  process.stderr.write(`${JSON.stringify(entry)}
`);
}

// Faellt eine Verbindung im Leerlauf weg, meldet pg-pool das als 'error' am Pool und entfernt sie selbst.
// Ohne Zuhoerer beendet Node den Prozess; mit Zuhoerer bleibt es bei einem Protokolleintrag.
export function createPool(
  config: PoolConfig,
  log: (entry: PoolErrorLogEntry) => void = writeToStderr,
): Pool {
  const pool = new Pool(poolOptions(config));
  pool.on('error', (error: unknown) => {
    log(errorLogEntry('db_pool_idle_error', error));
  });
  return pool;
}

let errorLog: (entry: PoolErrorLogEntry) => void = writeToStderr;

// Der Pool entsteht beim ersten Zugriff irgendwo im Prozess, der Logger erst mit der App. Das Ziel wird
// deshalb je Meldung nachgeschlagen und gilt auch fuer einen schon bestehenden Pool.
export function setDatabaseErrorLog(log: (entry: PoolErrorLogEntry) => void = writeToStderr): void {
  errorLog = log;
}

// Meldet an das gerade gesetzte Ziel; fuer jeden Pool des Prozesses, auch den des Betreiber-Bereichs.
export function logDatabaseError(entry: PoolErrorLogEntry): void {
  errorLog(entry);
}

function logCheckedOutError(error: unknown): void {
  errorLog(errorLogEntry('db_pool_checked_out_error', error));
}

// Holt die Verbindung selbst, statt `transaction` auf dem Pool aufzurufen: drizzle ruft dort `begin` vor
// seinem `try` (scheitert es, ist die Verbindung verloren) und gibt sie auch nach einem Fehler als gesund
// zurueck. Das Client-Limit von pg beantwortet aber nur den Aufrufer, eine haengende Verbindung bliebe im
// Pool. Deshalb wird sie bei jedem Fehler verworfen, auch wenn sie noch gesund sein koennte: ob sie es ist,
// laesst sich von hier nicht unterscheiden. Auf einer einzelnen Verbindung fuehrt drizzle `begin`, `commit`
// und `rollback` weiter selbst.
export async function runInTransactionOn<T>(pool: Pool, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  // pg-pool lauscht nur an ruhenden Verbindungen. Ohne Zuhoerer wirft Node einen Abriss als unbehandelten
  // Fehler und beendet den Server; die laufende Abfrage scheitert ohnehin selbst.
  client.on('error', logCheckedOutError);
  let failed = true;
  try {
    const result = await drizzle(client, { schema }).transaction(fn);
    failed = false;
    return result;
  } finally {
    client.off('error', logCheckedOutError);
    client.release(failed);
  }
}
