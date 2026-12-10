import { sql, withOperator } from '@fluvo/db/operator';
import { SqlStateSchema } from '@fluvo/schemas';

// Nur ein gueltiger SQLSTATE, nie die Meldung; bei einem eingehuellten Fehler der der Ursache. Eigene kleine Lesung
// statt `../sqlstate.js`: Die baut auf dem Restaurant-Eingang von @fluvo/db auf, den Betreiber-Code nie erreicht
// (Regel operator-code-reaches-only-allowed-db). Wirft nie, auch nicht an einem Getter, der selbst wirft.
function sqlstateOf(error: unknown): string | undefined {
  try {
    for (let current = error, depth = 0; depth < 3; depth += 1) {
      if (typeof current !== 'object' || current === null) return undefined;
      const code: unknown = Reflect.get(current, 'code');
      if (SqlStateSchema.safeParse(code).success && typeof code === 'string') return code;
      current = Reflect.get(current, 'cause');
    }
  } catch {
    // Mehr als „kein Code“ laesst sich dann nicht sagen.
    return undefined;
  }
  return undefined;
}

// Einmal beim Start fragt der Server ueber den Betreiber-Zugang (fluvo_operator), ob die Datenbank ihn annimmt. Sonst
// fiele eine abgelehnte Rolle (pg_hba), ein falsches Passwort oder eine fehlende Rolle erst bei der ersten Anmeldung
// im Betreiber-Bereich auf. Ein Fehlschlag verweigert den Start nicht: Die Restaurants brauchen diesen Zugang nicht.
// Ins Protokoll kommt eine feste Zeile mit dem SQLSTATE (28P01 Passwort, 28000 Rolle abgelehnt oder unbekannt, 53300
// Verbindungen der Rolle belegt; null, wenn die Datenbank gar nicht antwortete), nie der Fehlertext (Regel 8).

export const OPERATOR_DB_REACHABLE = 'server.operator_db_reachable';
export const OPERATOR_DB_UNREACHABLE = 'server.operator_db_unreachable';

export interface OperatorDbProbeLog {
  info(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export interface OperatorDbProbeDeps {
  readonly query: () => Promise<unknown>;
  readonly log: OperatorDbProbeLog;
}

export type OperatorDbProbeResult = 'off' | 'reachable' | 'unreachable';

// Harmlos: liest nichts, aendert nichts, nur Anmeldung und eine Transaktion als fluvo_operator.
export function queryOperatorDatabase(): Promise<unknown> {
  return withOperator((tx) => tx.execute(sql`select 1`));
}

export async function probeOperatorDatabaseOnStart(
  enabled: boolean,
  deps: OperatorDbProbeDeps,
): Promise<OperatorDbProbeResult> {
  if (!enabled) return 'off';
  try {
    await deps.query();
  } catch (error) {
    deps.log.error(
      { event: OPERATOR_DB_UNREACHABLE, sqlstate: sqlstateOf(error) ?? null },
      'operator database access refused or unreachable',
    );
    return 'unreachable';
  }
  deps.log.info({ event: OPERATOR_DB_REACHABLE }, 'operator database access works');
  return 'reachable';
}
