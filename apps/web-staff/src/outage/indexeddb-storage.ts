import type { SnapshotStorage } from './snapshot-store';

// Dünne Ablage des Stands in IndexedDB: eine Datenbank, ein Objektspeicher, ein Schlüssel. Ersetzen statt
// anfügen. Die Verbindung bleibt nur für einen Vorgang offen, damit keine Fassung eine andere blockiert. Prüfen
// und Entscheiden liegt in `snapshot-store`; hier scheitert ein Vorgang einfach als Ablehnung. Belegt im
// Ende-zu-Ende-Test, weil jsdom kein IndexedDB kennt.

const DB_NAME = 'fluvo-outage';
const DB_VERSION = 1;
const STORE_NAME = 'snapshot';
const RECORD_KEY = 'current';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexeddb open failed'));
    request.onblocked = () => reject(new Error('indexeddb open blocked'));
  });
}

async function inTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = run(transaction.objectStore(STORE_NAME));
      // Erst mit dem Abschluss der Transaktion liegt der Wert sicher auf dem Gerät.
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error('indexeddb transaction aborted'));
      transaction.onerror = () =>
        reject(transaction.error ?? new Error('indexeddb transaction failed'));
    });
  } finally {
    database.close();
  }
}

export function createIndexedDbSnapshotStorage(): SnapshotStorage {
  return {
    read: () => inTransaction<unknown>('readonly', (store) => store.get(RECORD_KEY)),
    write: async (value) => {
      await inTransaction('readwrite', (store) => store.put(value, RECORD_KEY));
    },
    remove: async () => {
      await inTransaction('readwrite', (store) => store.delete(RECORD_KEY));
    },
  };
}
