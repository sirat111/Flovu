import { useCallback, useSyncExternalStore } from 'react';
import type { OutageSnapshots, SnapshotHealth } from './outage-snapshots';

// Ob sich der Stand zuletzt sichern ließ, als Wert für die Oberfläche. Ohne Ablage gibt es nichts zu melden.
export function useSnapshotHealth(snapshots: OutageSnapshots | null): SnapshotHealth {
  const subscribe = useCallback(
    (listener: () => void) => snapshots?.subscribe(listener) ?? (() => undefined),
    [snapshots],
  );
  const read = useCallback(() => snapshots?.health() ?? 'unknown', [snapshots]);
  return useSyncExternalStore(subscribe, read);
}
