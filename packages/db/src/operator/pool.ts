import type { Pool } from 'pg';
import { z } from 'zod';
import { resolveDatabaseSsl } from '../database-tls.js';
import { createPool, logDatabaseError, type PoolConfig, TIMEOUT_FIELDS } from '../pool-core.js';

// Pool des Betreiber-Bereichs (ADR 0069 A), angemeldet als `fluvo_operator`. Er bleibt in diesem Ordner; nach
// aussen geht nur `withOperator`.
//
// Anders als der Laufzeit-Pool kennt er keine Standardwerte fuer die Verbindung, auch nicht mit Testkennzeichen, und
// liest nie die Zugangsdaten der Laufzeitrolle: Fehlte die Betreiber-Rolle, liefe der Bereich sonst still als
// `fluvo_app` und saehe Restaurant-Daten. Ein leeres Passwort zaehlt als fehlend, sonst griffe der Treiber auf
// PGPASSWORD zurueck. Die Zeitlimits teilt er mit dem Laufzeit-Pool. Der Rollenname steht fest, weil die Policies
// der Betreiber-Tabellen ihn woertlich nennen (Migration 0053): Unter jedem anderen Namen saehe der Bereich nichts
// oder, als andere Rolle angemeldet, etwas anderes. Fehler protokolliert er wie der Laufzeit-Pool an dem Ziel, das
// die App mit `setDatabaseErrorLog` setzt.
const OPERATOR_ROLE = 'fluvo_operator';

const OperatorEnvSchema = z.object({
  PGHOST: z.string().min(1),
  PGPORT: z.coerce.number().int().positive(),
  PGDATABASE: z.string().min(1),
  FLOVU_OPERATOR_USER: z.literal(OPERATOR_ROLE),
  FLOVU_OPERATOR_PASSWORD: z.string().min(1),
  ...TIMEOUT_FIELDS,
});

// Den Bereich benutzt eine einzelne Person; wenige Verbindungen lassen den Restaurants das Verbindungsbudget der
// Datenbank.
const OPERATOR_POOL_MAX = 2;

type Env = Readonly<Record<string, string | undefined>>;

function resolveOperatorPoolConfig(env: Env): PoolConfig {
  const parsed = OperatorEnvSchema.safeParse(env);
  const tls = resolveDatabaseSsl(env);
  if (!parsed.success || !tls.ok) {
    // Nur Namen, nie Werte: darunter ist das Passwort.
    const fields = [
      ...new Set([
        ...(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.') || '(root)')),
        ...(tls.ok ? [] : tls.fields),
      ]),
    ].join(', ');
    throw new Error(
      `Datenbank-Umgebung des Betreiber-Bereichs fehlt oder ist ungueltig (pruefe: ${fields}). ` +
        'Es gibt keine Standardwerte und keinen Rueckfall auf andere Zugangsdaten.',
    );
  }
  const e = parsed.data;
  return {
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.FLOVU_OPERATOR_USER,
    password: e.FLOVU_OPERATOR_PASSWORD,
    max: OPERATOR_POOL_MAX,
    lockTimeoutMs: e.FLOVU_LOCK_TIMEOUT_MS,
    statementTimeoutMs: e.FLOVU_STATEMENT_TIMEOUT_MS,
    queryTimeoutBufferMs: e.FLOVU_QUERY_TIMEOUT_BUFFER_MS,
    ssl: tls.ssl,
  };
}

// Fuer den Start: die Umgebung pruefen, ohne die Zugangsdaten herauszugeben.
export function assertOperatorDatabaseEnv(env: Env): void {
  resolveOperatorPoolConfig(env);
}

let operatorPool: Pool | undefined;

export function getOperatorPool(): Pool {
  operatorPool ??= createPool(resolveOperatorPoolConfig(process.env), logDatabaseError);
  return operatorPool;
}
