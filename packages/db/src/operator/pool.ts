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
// der Betreiber-Tabellen ihn woertlich nennen (Migration 0055): Unter jedem anderen Namen saehe der Bereich nichts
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
// Datenbank. Die Rolle hat `CONNECTION LIMIT 3` (Rollen-Skript): Der Server haelt hoechstens zwei, ein Konto-Befehl,
// der als eigener Prozess daneben laeuft, stellt sich mit `limitOperatorPool(1)` auf eine (ADR 0071 Punkt 7).
const OPERATOR_POOL_MAX = 2;
let configuredMax = OPERATOR_POOL_MAX;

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
    max: configuredMax,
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

// Senkt die Groesse des Pools, bevor er entsteht. Danach wirft der Aufruf: Eine stille Wirkungslosigkeit liesse den
// Prozess mehr Verbindungen halten als gedacht. Mehr als der Standard ist nicht vorgesehen.
export function limitOperatorPool(max: number): void {
  if (!Number.isInteger(max) || max < 1 || max > OPERATOR_POOL_MAX) {
    throw new Error(`limitOperatorPool: 1 bis ${OPERATOR_POOL_MAX} Verbindungen`);
  }
  if (operatorPool !== undefined) {
    throw new Error('limitOperatorPool: der Betreiber-Pool besteht schon');
  }
  configuredMax = max;
}

// Die Zahl der Verbindungen, die der Pool hoechstens haelt: die des bestehenden Pools, sonst die eingestellte.
export function operatorPoolMax(): number {
  return operatorPool?.options.max ?? configuredMax;
}

export function getOperatorPool(): Pool {
  operatorPool ??= createPool(resolveOperatorPoolConfig(process.env), logDatabaseError);
  return operatorPool;
}
