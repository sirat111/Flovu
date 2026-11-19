import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUTAGE_SNAPSHOT_VERSION, type OutageSnapshot } from '@fluvo/schemas';
import {
  BINDING,
  CAPTURED_AT,
  DAY_ENDS_AT,
  fakeMarker,
  fakeStorage,
  SIGNED_IN_AT,
  SNAPSHOT,
  TENANT_ID,
  type FakeMarker,
  type FakeStorage,
} from './fixtures.test-support';
import { createSnapshotStore, type SnapshotStore } from './snapshot-store';

// Der eine Datensatz auf dem Gerät (ADR 0013, Q10, Q75). `load` gibt ihn nur heraus, wenn er noch gilt, und
// löscht ihn sonst: unbekannte Form, anderer Geschäftstag, älter als 16 Stunden über die Geräteuhr, nach dem
// Ende des Geschäftstags, nach Ablauf der Anmeldung oder an ein anderes Gerät gebunden. Geprüft gegen einen
// Speicher-Doppelgänger, die echte Ablage belegt der Ende-zu-Ende-Test. Erfundene Testdaten.

const HOUR_MS = 60 * 60 * 1000;
const capturedMs = Date.parse(CAPTURED_AT);

interface Setup {
  readonly storage: FakeStorage;
  readonly marker: FakeMarker;
  readonly store: SnapshotStore;
  // Dieselbe Ablage und derselbe Merker, neue Instanz: wie nach einem Neustart der App.
  restart(): SnapshotStore;
  setNow(at: number): void;
  setBinding(value: string | null): void;
}

// Ohne Angabe liegt ein gültiger Stand da; `setup(undefined)` heißt: nichts abgelegt.
function setup(...stored: [unknown?]): Setup {
  const storage = fakeStorage(stored.length === 0 ? SNAPSHOT : stored[0]);
  const marker = fakeMarker();
  let now = capturedMs + HOUR_MS;
  let binding: string | null = BINDING;
  const create = () =>
    createSnapshotStore({
      storage,
      marker,
      now: () => new Date(now),
      binding: async () => binding,
    });
  return {
    storage,
    marker,
    store: create(),
    restart: create,
    setNow: (at) => {
      now = at;
    },
    setBinding: (value) => {
      binding = value;
    },
  };
}

describe('SnapshotStore', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  describe('load', () => {
    it('gives back a valid snapshot and leaves it in place', async () => {
      const { store, storage } = setup();

      expect(await store.load()).toEqual({ status: 'ok', snapshot: SNAPSHOT });
      expect(storage.value).toEqual(SNAPSHOT);
    });

    it('says none when nothing is stored', async () => {
      const { store } = setup(undefined);

      expect(await store.load()).toEqual({ status: 'none' });
    });

    it.each([
      ['text instead of a record', 'kaputt'],
      ['another version', { ...SNAPSHOT, version: OUTAGE_SNAPSHOT_VERSION + 1 }],
      ['a record with a name', { ...SNAPSHOT, contact_name: 'Erika (erfunden)' }],
      [
        'an order with a phone number',
        {
          ...SNAPSHOT,
          orders: [{ ...SNAPSHOT.orders[0], contact_phone: '+49 30 23125 999' }],
        },
      ],
      ['a missing field', { version: OUTAGE_SNAPSHOT_VERSION }],
      [
        'a snapshot of version 2 without the offer name',
        {
          ...SNAPSHOT,
          version: 2,
          orders: SNAPSHOT.orders.map((order) => ({
            ...order,
            positions: order.positions.map(({ offer_name: _offer, ...position }) => position),
          })),
        },
      ],
      [
        'a snapshot of version 3 without the combo groups',
        {
          ...SNAPSHOT,
          version: 3,
          orders: SNAPSHOT.orders.map(({ combo_groups: _groups, ...order }) => ({
            ...order,
            positions: order.positions.map(
              ({ included_extras: _included, ...position }) => position,
            ),
          })),
        },
      ],
    ])('drops and deletes %s without crashing', async (_label, stored) => {
      const { store, storage } = setup(stored);

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('stays valid just under 16 hours', async () => {
      const { store, setNow } = setup({
        ...SNAPSHOT,
        business_day_ends_at: new Date(capturedMs + 48 * HOUR_MS).toISOString(),
        signed_in_at: CAPTURED_AT,
      });
      setNow(capturedMs + 16 * HOUR_MS - 1);

      expect((await store.load()).status).toBe('ok');
    });

    it('drops and deletes at 16 hours', async () => {
      const { store, storage, setNow } = setup({
        ...SNAPSHOT,
        business_day_ends_at: new Date(capturedMs + 48 * HOUR_MS).toISOString(),
        signed_in_at: CAPTURED_AT,
      });
      setNow(capturedMs + 16 * HOUR_MS);

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('drops and deletes a snapshot from the future of the device clock', async () => {
      const { store, storage, setNow } = setup();
      setNow(capturedMs - 6 * 60 * 1000);

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('tolerates a small correction of the device clock', async () => {
      const { store, setNow } = setup();
      setNow(capturedMs - 60 * 1000);

      expect((await store.load()).status).toBe('ok');
    });

    it('drops and deletes once the business day named by the server has ended', async () => {
      const { store, storage, setNow } = setup();
      setNow(Date.parse(DAY_ENDS_AT));

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('drops and deletes when the sign-in it came from must have run out', async () => {
      const { store, storage, setNow } = setup({
        ...SNAPSHOT,
        business_day_ends_at: new Date(capturedMs + 48 * HOUR_MS).toISOString(),
      });
      setNow(Date.parse(SIGNED_IN_AT) + 24 * HOUR_MS);

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('drops and deletes on another business day from the session', async () => {
      const { store, storage } = setup();

      expect(await store.load({ businessDay: '2026-10-07' })).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('drops and deletes when the session belongs to another tenant', async () => {
      const { store, storage } = setup();

      expect(await store.load({ tenantId: '0d0d0d0d-0000-4000-8000-0000000000b2' })).toEqual({
        status: 'none',
      });
      expect(storage.value).toBeUndefined();
    });

    it('keeps it for the tenant of the session', async () => {
      const { store } = setup();

      expect((await store.load({ tenantId: TENANT_ID })).status).toBe('ok');
    });

    it('keeps it on the same business day from the session', async () => {
      const { store } = setup();

      expect((await store.load({ businessDay: '2026-10-06' })).status).toBe('ok');
    });

    it('drops and deletes when bound to another device code', async () => {
      const { store, storage, setBinding } = setup();
      setBinding('b'.repeat(64));

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('drops and deletes when the device has no code any more', async () => {
      const { store, storage, setBinding } = setup();
      setBinding(null);

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('reports an unreadable storage as failed, with the error name only', async () => {
      const { store, storage } = setup();
      storage.failNext.read = true;

      expect(await store.load()).toEqual({ status: 'failed' });
      // Was sich nicht prüfen ließ, gilt als zu löschen.
      expect(storage.value).toBeUndefined();
      expect(JSON.stringify(consoleError.mock.calls)).toContain('InvalidStateError');
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('Musterstraße');
    });
  });

  describe('save', () => {
    it('replaces the one record instead of adding one', async () => {
      const { store, storage } = setup();
      const newer = { ...SNAPSHOT, capturedAt: '2026-10-06T16:30:00.000Z' };

      expect(await store.save(newer)).toBe('ok');

      expect(storage.value).toEqual(newer);
      expect(storage.writes).toBe(1);
    });

    it('refuses a record with a name and writes nothing', async () => {
      const { store, storage } = setup(undefined);
      const carrying: OutageSnapshot & { readonly contact_name: string } = {
        ...SNAPSHOT,
        contact_name: 'Erika (erfunden)',
      };

      expect(await store.save(carrying)).toBe('failed');

      expect(storage.value).toBeUndefined();
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('Erika');
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('klingeln');
    });

    it('answers failed instead of throwing when the storage is full', async () => {
      const { store, storage } = setup(undefined);
      storage.failNext.write = true;

      expect(await store.save(SNAPSHOT)).toBe('failed');

      expect(JSON.stringify(consoleError.mock.calls)).toContain('QuotaExceededError');
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('Musterstraße');
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('klingeln');
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('durchgebacken');
    });
  });

  describe('clear', () => {
    it('deletes the record', async () => {
      const { store, storage } = setup();

      expect(await store.clear()).toBe('ok');

      expect(storage.value).toBeUndefined();
    });

    it('wins against a save that is still being written', async () => {
      const { store, storage } = setup(undefined);
      const release = storage.holdWrites();

      const saving = store.save(SNAPSHOT);
      const clearing = store.clear();
      release();
      await Promise.all([saving, clearing]);

      expect(storage.value).toBeUndefined();
    });

    it('answers failed without throwing and deletes on the next load', async () => {
      const { store, storage } = setup();
      storage.failNext.remove = true;

      expect(await store.clear()).toBe('failed');
      expect(storage.value).toEqual(SNAPSHOT);
      expect(store.removalPending()).toBe(true);

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
      expect(store.removalPending()).toBe(false);
    });

    it('a failed deletion survives a restart: the new instance shows nothing and deletes', async () => {
      const { store, storage, marker, restart } = setup();
      storage.failNext.remove = true;
      await store.clear();

      const afterRestart = restart();

      expect(marker.owed).toBe(true);
      expect(await afterRestart.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
      expect(marker.owed).toBe(false);
    });

    it('keeps the mark while deleting keeps failing, across restarts', async () => {
      const { store, storage, marker, restart } = setup();
      storage.failNext.remove = true;
      await store.clear();
      storage.failNext.remove = true;

      expect(await restart().load()).toEqual({ status: 'none' });

      expect(storage.value).toEqual(SNAPSHOT);
      expect(marker.owed).toBe(true);
      expect(await restart().load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('marker not writable and deleting fails: after a restart without network nothing is shown', async () => {
      const { store, storage, marker, restart } = setup();
      marker.readOnly = true;
      storage.failNext.remove = true;

      expect(await store.clear()).toBe('failed');
      expect(marker.owed).toBe(false);
      expect(storage.value).toEqual(SNAPSHOT);

      expect(await restart().load()).toEqual({ status: 'none' });
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('Musterstraße');
    });

    it('shows nothing while the marker cannot be written, and deletes', async () => {
      const { store, storage, marker } = setup();
      marker.readOnly = true;

      expect(await store.load()).toEqual({ status: 'none' });
      expect(storage.value).toBeUndefined();
    });

    it('a mark that cannot be lifted after deleting does not count as data left on the device', async () => {
      const { store, storage, marker } = setup();
      marker.clearFails = true;

      expect(await store.clear()).toBe('ok');

      expect(storage.value).toBeUndefined();
      expect(store.removalPending()).toBe(false);
      expect(JSON.stringify(consoleError.mock.calls)).toContain('unmark');
      // Der stehende Merker zeigt weiter nichts an; das ist die sichere Seite.
      expect(await store.load()).toEqual({ status: 'none' });
      expect(store.removalPending()).toBe(false);
    });

    it('a new snapshot replaces the undeleted one and lifts the mark', async () => {
      const { store, storage, restart } = setup();
      storage.failNext.remove = true;
      await store.clear();
      const newer = { ...SNAPSHOT, capturedAt: '2026-10-06T16:30:00.000Z' };

      expect(await store.save(newer)).toBe('ok');

      expect(await restart().load()).toEqual({ status: 'ok', snapshot: newer });
    });

    it('never shows a record whose deletion failed twice', async () => {
      const { store, storage } = setup();
      storage.failNext.remove = true;
      await store.clear();
      storage.failNext.remove = true;

      expect(await store.load()).toEqual({ status: 'none' });
    });
  });
});
