import type { OperatorPermission } from '@fluvo/schemas';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useWriteLock } from '../operator/write-lock';

// Warum auf einer Seite des Inhaber-Bereichs gerade nichts geändert werden kann; `null`: Es geht. Der Betreiber-Zugriff
// (ADR 0075) sperrt unabhängig von der Verbindung und geht ihr deshalb vor; sonst sperren kein Netz und ein gestörter
// Server. Die Seiten nennen ihre eigenen Texte für die Verbindung und die Befugnis, mit der ihre Handlungen im Zugriff
// offen sind; ohne sie bleiben sie dort gesperrt.
export function useChangeLock(
  connection: ConnectionStatus,
  offlineWhy: string,
  degradedWhy: string,
  permission?: OperatorPermission,
): string | null {
  const writeLock = useWriteLock(permission);
  if (writeLock !== null) return writeLock;
  if (connection === 'offline') return offlineWhy;
  return connection === 'degraded' ? degradedWhy : null;
}
