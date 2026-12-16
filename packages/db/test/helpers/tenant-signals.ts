import { randomUUID } from 'node:crypto';
import { createTenantSignals, type TenantSignals } from '../../src/tenant-signals.js';
import { notifyTenantChanged } from '../../src/tenant-changed.js';
import { withTenant } from '../../src/with-tenant.js';

// Zaehlt die Aenderungs-Signale je Restaurant ueber die echte lauschende Verbindung. `counts` schickt vorher das Signal
// eines erfundenen Restaurants und wartet darauf: PostgreSQL liefert in der Reihenfolge der Commits, also ist danach
// alles Fruehere angekommen. So laesst sich auch „kein Signal“ ohne Wartezeit pruefen.
export interface SignalRecorder {
  counts(): Promise<readonly number[]>;
  stop(): Promise<void>;
}

export async function recordTenantSignals(tenantIds: readonly string[]): Promise<SignalRecorder> {
  const signals = await startedTenantSignals();
  const counts = tenantIds.map(() => 0);
  tenantIds.forEach((tenantId, index) => {
    const unsubscribe = signals.subscribe(tenantId, {
      onSignal: () => {
        counts[index] = (counts[index] ?? 0) + 1;
      },
      onLost: () => undefined,
    });
    if (unsubscribe === null) throw new Error('Testaufbau: Signal-Verbindung steht nicht');
  });
  return {
    async counts() {
      await signalBarrier(signals);
      return [...counts];
    },
    stop: () => signals.stop(),
  };
}

async function startedTenantSignals(): Promise<TenantSignals> {
  let connected: () => void = () => undefined;
  const up = new Promise<void>((resolve) => {
    connected = resolve;
  });
  const signals = createTenantSignals({
    onNotice: (notice) => {
      if (notice.kind === 'connected') connected();
    },
  });
  signals.start();
  await up;
  return signals;
}

// Wartet, bis alles bis hierher Gespeicherte an dieser Verbindung angekommen ist.
export async function signalBarrier(signals: TenantSignals): Promise<void> {
  const marker = randomUUID();
  await new Promise<void>((resolve, reject) => {
    const unsubscribe = signals.subscribe(marker, {
      onSignal: () => {
        unsubscribe?.();
        resolve();
      },
      onLost: () => reject(new Error('Testaufbau: Signal-Verbindung verloren')),
    });
    if (unsubscribe === null) {
      reject(new Error('Testaufbau: Signal-Verbindung steht nicht'));
      return;
    }
    withTenant(marker, notifyTenantChanged).catch(reject);
  });
}
