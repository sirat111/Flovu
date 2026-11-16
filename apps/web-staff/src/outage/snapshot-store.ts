import { OutageSnapshotSchema, type OutageSnapshot } from '@fluvo/schemas';
import { reportClientError } from '../error-report/client-error-report';

// Der eine Datensatz auf dem Gerät (ADR 0013, Q10, Q75), hinter einer Schnittstelle: `SnapshotStorage` ist die
// dünne Ablage, dieser Baustein entscheidet, ob ein Satz noch gezeigt werden darf. `load` gibt ihn nur heraus,
// wenn er noch gilt, und löscht ihn sonst. Eine neue App-Fassung darf einen alten Satz so nur lesen oder
// verwerfen, nie daran abstürzen. Die Grenzen messen mit der Uhr des Geräts: Offline gibt es keine andere, und
// zu früh zu löschen ist unkritisch. Nichts wirft; geloggt wird nur der Name eines Fehlers, nie ein Inhalt.

const MAX_AGE_MS = 16 * 60 * 60 * 1000;
// Eine Anmeldung gilt höchstens 24 Stunden (ADR 0037); spätestens dann ist auch der Stand aus ihr hinfällig.
const SESSION_LIFETIME_MS = 24 * 60 * 60 * 1000;
// Kleine Korrekturen der Geräteuhr verwerfen den Stand nicht, ein zurückgestelltes Gerät schon.
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

export interface SnapshotStorage {
  // `undefined`, wenn nichts abgelegt ist. Alle drei dürfen scheitern.
  read(): Promise<unknown>;
  write(value: unknown): Promise<void>;
  remove(): Promise<void>;
}

// Merker „Löschen offen“, der einen Neustart übersteht (Standard: localStorage, `removal-marker.ts`). Gesetzt vor
// jedem Löschen, entfernt erst nach dem Erfolg; solange er steht, gibt `load` nichts heraus. `writable` prüft, ob
// er sich gerade setzen ließe: nur dann darf ein Stand gezeigt werden, denn sonst könnte ein späteres Löschen ihn
// nicht festhalten.
export interface RemovalMarker {
  set(): boolean;
  clear(): boolean;
  isSet(): boolean;
  writable(): boolean;
}

// Hash des Geräte-Codes; `null`, wenn das Gerät keinen hat oder er sich nicht bilden lässt.
export type DeviceBinding = () => Promise<string | null>;

export type SnapshotLoad =
  | { readonly status: 'ok'; readonly snapshot: OutageSnapshot }
  | { readonly status: 'none' }
  | { readonly status: 'failed' };

export interface SnapshotLoadContext {
  // Geschäftstag und Tenant laut Sitzung; ohne Netz gibt es beide nicht, dann bindet nur der Geräte-Code.
  readonly businessDay?: string;
  readonly tenantId?: string;
}

export interface SnapshotStore {
  save(snapshot: OutageSnapshot): Promise<'ok' | 'failed'>;
  load(context?: SnapshotLoadContext): Promise<SnapshotLoad>;
  clear(): Promise<'ok' | 'failed'>;
  // Ein Löschen steht noch aus (auch aus der Zeit vor einem Neustart).
  removalPending(): boolean;
}

export interface SnapshotStoreOptions {
  readonly storage: SnapshotStorage;
  readonly marker: RemovalMarker;
  readonly now: () => Date;
  readonly binding: DeviceBinding;
}

function reportStorageError(operation: string, error: unknown): void {
  console.error(
    'outage-snapshot-storage-error',
    operation,
    error instanceof Error ? error.name : 'unknown',
  );
  reportClientError('client.outage_snapshot', { error });
}

async function currentBinding(binding: DeviceBinding): Promise<string | null> {
  try {
    return await binding();
  } catch (error) {
    reportStorageError('binding', error);
    return null;
  }
}

function stillValid(
  snapshot: OutageSnapshot,
  now: number,
  binding: string | null,
  context: SnapshotLoadContext,
): boolean {
  const age = now - Date.parse(snapshot.capturedAt);
  return (
    binding === snapshot.device_binding &&
    age < MAX_AGE_MS &&
    age > -CLOCK_TOLERANCE_MS &&
    now < Date.parse(snapshot.business_day_ends_at) &&
    now - Date.parse(snapshot.signed_in_at) < SESSION_LIFETIME_MS &&
    (context.businessDay === undefined || context.businessDay === snapshot.business_date) &&
    (context.tenantId === undefined || context.tenantId === snapshot.tenant_id)
  );
}

export function createSnapshotStore({
  storage,
  marker,
  now,
  binding,
}: SnapshotStoreOptions): SnapshotStore {
  // Eine Reihe, damit ein Löschen immer nach einem Schreiben davor wirkt und zwischen Lesen und Verwerfen
  // kein neuerer Stand verloren geht.
  let queue: Promise<unknown> = Promise.resolve();
  function inTurn<T>(step: () => Promise<T>): Promise<T> {
    const next = queue.then(step);
    queue = next.catch(() => undefined);
    return next;
  }

  // Ob noch ein Satz auf dem Gerät liegen kann, dessen Löschen offen ist. Beim Start aus dem Merker (vor einem
  // Neustart gescheitert), danach aus dem Ausgang des letzten Löschens. Ein Merker, der nach gelungenem Löschen
  // stehen bleibt, zählt nicht: die Daten sind weg, und er verhindert nur weiter jede Anzeige.
  let dataOwed = marker.isSet();

  function note(operation: string): void {
    console.error('outage-snapshot-storage-error', operation, 'unknown');
    reportClientError('client.outage_snapshot');
  }

  // Erst der Merker, dann das Löschen: scheitert es, holt der nächste Zugriff es nach, auch nach einem Neustart,
  // und bis dahin wird nichts gezeigt. Lässt sich der Merker nicht setzen, zeigt `load` ohnehin nichts, solange er
  // nicht schreibbar ist.
  async function remove(): Promise<'ok' | 'failed'> {
    if (!marker.set()) note('mark');
    try {
      await storage.remove();
    } catch (error) {
      reportStorageError('remove', error);
      dataOwed = true;
      return 'failed';
    }
    dataOwed = false;
    if (!marker.clear()) note('unmark');
    return 'ok';
  }

  return {
    save: (snapshot) =>
      inTurn(async () => {
        const checked = OutageSnapshotSchema.safeParse(snapshot);
        if (!checked.success) {
          console.error('outage-snapshot-invalid');
          reportClientError('client.outage_snapshot');
          return 'failed';
        }
        try {
          // Ersetzt auch einen Satz, dessen Löschen offen war.
          await storage.write(checked.data);
          dataOwed = false;
          // Bleibt der Merker stehen, zeigt das Gerät den neuen Stand ohne Netz nicht: die sichere Seite.
          if (!marker.clear()) note('unmark');
          return 'ok';
        } catch (error) {
          reportStorageError('write', error);
          return 'failed';
        }
      }),

    load: (context = {}) =>
      inTurn(async (): Promise<SnapshotLoad> => {
        // Ein offenes Löschen oder ein Merker, der sich nicht setzen ließe: nichts zeigen, erneut löschen.
        if (marker.isSet() || !marker.writable()) {
          await remove();
          return { status: 'none' };
        }
        let stored: unknown;
        try {
          stored = await storage.read();
        } catch (error) {
          reportStorageError('read', error);
          // Was sich nicht prüfen lässt, darf nicht bleiben.
          await remove();
          return { status: 'failed' };
        }
        if (stored === undefined) return { status: 'none' };
        const parsed = OutageSnapshotSchema.safeParse(stored);
        if (
          !parsed.success ||
          !stillValid(parsed.data, now().getTime(), await currentBinding(binding), context)
        ) {
          await remove();
          return { status: 'none' };
        }
        return { status: 'ok', snapshot: parsed.data };
      }),

    clear: () => inTurn(remove),
    removalPending: () => dataOwed,
  };
}
