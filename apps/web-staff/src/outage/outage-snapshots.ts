import type { SessionInfo } from '@fluvo/schemas';
import type { OutageOrdersApi } from '../api/orders';
import { snapshotFromResponse } from './snapshot';
import { localStorageRemovalMarker } from './removal-marker';
import {
  createSnapshotStore,
  type DeviceBinding,
  type RemovalMarker,
  type SnapshotLoad,
  type SnapshotLoadContext,
  type SnapshotStorage,
} from './snapshot-store';

// Schreiben und Löschen des Stands für den Internetausfall, ohne React: Nach jedem erfolgreichen Laden der
// Übersicht und im Takt der Sitzungsprüfung holt die App den Stand neu und ersetzt den alten. Das blockiert das
// Laden nie und wirft nicht. Was scheitert, steht in `health`, damit die App es sagen kann: eine unbrauchbare
// Antwort oder eine Ablage, die nicht schreibt. Netzfehler und Bremse nicht, dann gilt der alte Stand weiter und
// sagt selbst, von wann er ist. Löschen gewinnt gegen jeden Abruf, der noch unterwegs ist.

// `not_deleted`: ein Löschen ist gescheitert. Gezeigt wird der Stand trotzdem nie mehr (Merker), die App sagt es.
export type SnapshotHealth = 'unknown' | 'ok' | 'failed' | 'not_deleted';

export type RefreshOutcome =
  | 'saved'
  // Keine Verbindung oder gebremst: der vorige Stand bleibt.
  | 'kept'
  | 'failed'
  // Der Server kennt die Sitzung nicht mehr; der Stand ist gelöscht.
  | 'session_expired'
  // Während des Abrufs gelöscht: das Ergebnis zählt nicht mehr.
  | 'dropped'
  // Ein Abruf läuft schon; danach folgt genau einer mit der neuesten Sitzung.
  | 'queued';

export interface OutageSnapshots {
  refresh(session: SessionInfo): Promise<RefreshOutcome>;
  discard(): Promise<void>;
  load(context?: SnapshotLoadContext): Promise<SnapshotLoad>;
  health(): SnapshotHealth;
  subscribe(listener: () => void): () => void;
}

export interface OutageSnapshotsOptions {
  readonly api: OutageOrdersApi;
  readonly storage: SnapshotStorage;
  // Ohne Angabe im localStorage des Browsers.
  readonly marker?: RemovalMarker;
  readonly now: () => Date;
  readonly binding: DeviceBinding;
}

export function createOutageSnapshots({
  api,
  storage,
  marker = localStorageRemovalMarker,
  now,
  binding,
}: OutageSnapshotsOptions): OutageSnapshots {
  const store = createSnapshotStore({ storage, marker, now, binding });
  const listeners = new Set<() => void>();
  let health: SnapshotHealth = 'unknown';
  let discards = 0;
  let running = false;
  let queued: SessionInfo | null = null;

  function setHealth(next: SnapshotHealth): void {
    if (next === health) return;
    health = next;
    for (const listener of listeners) listener();
  }

  // Nach jedem Löschen und Prüfen: steht ein Löschen noch aus, sagt die App es; ist es nachgeholt, nicht mehr.
  function noteRemoval(): void {
    if (store.removalPending()) setHealth('not_deleted');
    else if (health === 'not_deleted') setHealth('unknown');
  }

  async function discard(): Promise<void> {
    discards += 1;
    queued = null;
    const cleared = await store.clear();
    setHealth(cleared === 'ok' ? 'unknown' : 'not_deleted');
  }

  function takeQueued(): SessionInfo | null {
    const next = queued;
    queued = null;
    return next;
  }

  async function refreshOnce(session: SessionInfo): Promise<RefreshOutcome> {
    const discardsAtStart = discards;
    // Vor dem Abruf gemessen: der Stand ist mindestens so neu, wie „Stand von“ sagt.
    const capturedAt = now().toISOString();
    let result: Awaited<ReturnType<OutageOrdersApi['getOutageOrders']>>;
    try {
      result = await api.getOutageOrders();
    } catch {
      result = { status: 'error' };
    }
    if (discardsAtStart !== discards) return 'dropped';
    switch (result.status) {
      case 'network':
      case 'timeout':
      case 'throttled':
        return 'kept';
      case 'session_expired':
        await discard();
        return 'session_expired';
      case 'bad_request':
      case 'error':
        setHealth('failed');
        return 'failed';
      case 'ok':
        break;
    }
    let deviceBinding: string | null;
    try {
      deviceBinding = await binding();
    } catch {
      deviceBinding = null;
    }
    if (discardsAtStart !== discards) return 'dropped';
    // Ein Stand gehört zur Sitzung, für die er gelesen wurde; eine fremde Antwort wird nicht abgelegt.
    if (deviceBinding === null || result.outage.tenant_id !== session.tenant_id) {
      setHealth('failed');
      return 'failed';
    }
    const saved = await store.save(
      snapshotFromResponse(result.outage, { session, capturedAt, deviceBinding }),
    );
    if (discardsAtStart !== discards) return 'dropped';
    setHealth(saved === 'ok' ? 'ok' : 'failed');
    return saved === 'ok' ? 'saved' : 'failed';
  }

  return {
    async refresh(session) {
      if (running) {
        queued = session;
        return 'queued';
      }
      running = true;
      try {
        let outcome = await refreshOnce(session);
        for (let next = takeQueued(); next !== null; next = takeQueued()) {
          outcome = await refreshOnce(next);
        }
        return outcome;
      } finally {
        running = false;
      }
    },
    discard,
    async load(context) {
      const loaded = await store.load(context);
      noteRemoval();
      return loaded;
    },
    health: () => health,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
