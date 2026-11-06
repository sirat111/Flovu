import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GetOutageOrdersResult, OutageOrdersApi } from '../api/orders';
import {
  BINDING,
  DELIVERY,
  fakeMarker,
  fakeStorage,
  RESPONSE,
  SESSION,
  SNAPSHOT,
  type FakeStorage,
} from './fixtures.test-support';
import { createOutageSnapshots, type OutageSnapshots } from './outage-snapshots';

// Schreiben und Löschen des Stands: nach erfolgreichem Laden ersetzt der neue Stand den alten; eine leere Liste
// ist ein leerer Stand. Das Schreiben wirft nie. Scheitert es an der Ablage oder einer unbrauchbaren Antwort,
// weiß die App es und kann es zeigen; ein Netzfehler lässt den alten Stand stehen. Löschen gewinnt gegen einen
// Abruf, der noch unterwegs ist. Erfundene Testdaten.

const CAPTURED = new Date('2026-10-06T16:00:00.000Z');

function deferred(): {
  readonly promise: Promise<GetOutageOrdersResult>;
  resolve(result: GetOutageOrdersResult): void;
} {
  let resolve: (result: GetOutageOrdersResult) => void = () => undefined;
  const promise = new Promise<GetOutageOrdersResult>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

interface Setup {
  readonly snapshots: OutageSnapshots;
  readonly storage: FakeStorage;
  readonly calls: () => number;
  answer(next: GetOutageOrdersResult | Promise<GetOutageOrdersResult>): void;
}

function setup(): Setup {
  const storage = fakeStorage();
  let answer: GetOutageOrdersResult | Promise<GetOutageOrdersResult> = {
    status: 'ok',
    outage: RESPONSE,
  };
  let calls = 0;
  const api: OutageOrdersApi = {
    getOutageOrders: () => {
      calls += 1;
      return Promise.resolve(answer);
    },
  };
  const snapshots = createOutageSnapshots({
    api,
    storage,
    marker: fakeMarker(),
    now: () => CAPTURED,
    binding: async () => BINDING,
  });
  return {
    snapshots,
    storage,
    calls: () => calls,
    answer: (next) => {
      answer = next;
    },
  };
}

describe('createOutageSnapshots', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('stores what the server answered', async () => {
    const { snapshots, storage } = setup();

    expect(await snapshots.refresh(SESSION)).toBe('saved');

    expect(storage.value).toEqual({ ...SNAPSHOT, capturedAt: CAPTURED.toISOString() });
    expect(snapshots.health()).toBe('ok');
  });

  it('writes an empty list as an empty snapshot', async () => {
    const { snapshots, storage, answer } = setup();
    answer({ status: 'ok', outage: { ...RESPONSE, orders: [] } });

    await snapshots.refresh(SESSION);

    expect(storage.value).toMatchObject({ orders: [] });
    expect(snapshots.health()).toBe('ok');
  });

  it.each(['network', 'timeout', 'throttled'] as const)(
    'keeps the earlier snapshot and raises no alarm on %s',
    async (status) => {
      const { snapshots, storage, answer } = setup();
      await snapshots.refresh(SESSION);
      const before = storage.value;
      answer({ status });

      expect(await snapshots.refresh(SESSION)).toBe('kept');

      expect(storage.value).toEqual(before);
      expect(snapshots.health()).toBe('ok');
    },
  );

  it.each(['error', 'bad_request'] as const)(
    'keeps the earlier snapshot and says so on %s',
    async (status) => {
      const { snapshots, storage, answer } = setup();
      await snapshots.refresh(SESSION);
      const before = storage.value;
      answer({ status });

      expect(await snapshots.refresh(SESSION)).toBe('failed');

      expect(storage.value).toEqual(before);
      expect(snapshots.health()).toBe('failed');
    },
  );

  it('says so when the storage cannot write, without throwing', async () => {
    const { snapshots, storage } = setup();
    storage.failNext.write = true;

    expect(await snapshots.refresh(SESSION)).toBe('failed');

    expect(snapshots.health()).toBe('failed');
  });

  it('recovers with the next snapshot that could be written', async () => {
    const { snapshots, storage } = setup();
    storage.failNext.write = true;
    await snapshots.refresh(SESSION);

    await snapshots.refresh(SESSION);

    expect(snapshots.health()).toBe('ok');
  });

  it('does not throw when the read throws against its contract', async () => {
    const storage = fakeStorage();
    const snapshots = createOutageSnapshots({
      api: { getOutageOrders: () => Promise.reject(new Error('unerwartet')) },
      storage,
      marker: fakeMarker(),
      now: () => CAPTURED,
      binding: async () => BINDING,
    });

    expect(await snapshots.refresh(SESSION)).toBe('failed');
  });

  it('says so when the device has no code to bind to', async () => {
    const storage = fakeStorage();
    const snapshots = createOutageSnapshots({
      api: { getOutageOrders: async () => ({ status: 'ok', outage: RESPONSE }) },
      storage,
      marker: fakeMarker(),
      now: () => CAPTURED,
      binding: async () => null,
    });

    expect(await snapshots.refresh(SESSION)).toBe('failed');

    expect(storage.value).toBeUndefined();
  });

  it('deletes the snapshot when the session is gone and passes that on', async () => {
    const { snapshots, storage, answer } = setup();
    await snapshots.refresh(SESSION);
    answer({ status: 'session_expired' });

    expect(await snapshots.refresh(SESSION)).toBe('session_expired');

    expect(storage.value).toBeUndefined();
  });

  it('discard deletes the snapshot and forgets a past failure', async () => {
    const { snapshots, storage } = setup();
    storage.failNext.write = true;
    await snapshots.refresh(SESSION);
    storage.value = SNAPSHOT;

    await snapshots.discard();

    expect(storage.value).toBeUndefined();
    expect(snapshots.health()).toBe('unknown');
  });

  it('says so when deleting fails, and stops saying it once deleting worked', async () => {
    const { snapshots, storage } = setup();
    await snapshots.refresh(SESSION);
    storage.failNext.remove = true;

    await snapshots.discard();

    expect(snapshots.health()).toBe('not_deleted');
    expect(storage.value).toBeDefined();

    expect(await snapshots.load()).toEqual({ status: 'none' });
    expect(storage.value).toBeUndefined();
    expect(snapshots.health()).toBe('unknown');
  });

  it('stays at unknown when only lifting the mark fails: the data is gone', async () => {
    const marker = fakeMarker();
    marker.clearFails = true;
    const storage = fakeStorage(SNAPSHOT);
    const snapshots = createOutageSnapshots({
      api: { getOutageOrders: async () => ({ status: 'ok', outage: RESPONSE }) },
      storage,
      marker,
      now: () => CAPTURED,
      binding: async () => BINDING,
    });

    await snapshots.discard();

    expect(storage.value).toBeUndefined();
    expect(snapshots.health()).toBe('unknown');
  });

  it('refuses an answer for another tenant than the session and stores nothing', async () => {
    const { snapshots, storage, answer } = setup();
    answer({
      status: 'ok',
      outage: { ...RESPONSE, tenant_id: '0d0d0d0d-0000-4000-8000-0000000000b2' },
    });

    expect(await snapshots.refresh(SESSION)).toBe('failed');

    expect(storage.value).toBeUndefined();
  });

  it('a read still on its way cannot bring a discarded snapshot back', async () => {
    const { snapshots, storage, answer } = setup();
    const late = deferred();
    answer(late.promise);

    const refreshing = snapshots.refresh(SESSION);
    await snapshots.discard();
    late.resolve({ status: 'ok', outage: RESPONSE });

    expect(await refreshing).toBe('dropped');
    expect(storage.value).toBeUndefined();
  });

  it('runs one read at a time and then one more with the latest session', async () => {
    const { snapshots, storage, answer, calls } = setup();
    const first = deferred();
    answer(first.promise);
    const newer = { ...SESSION, signed_in_at: '2026-10-06T12:00:00.000Z' };

    const running = snapshots.refresh(SESSION);
    const again = snapshots.refresh(SESSION);
    const latest = snapshots.refresh(newer);
    expect(calls()).toBe(1);
    answer({ status: 'ok', outage: { ...RESPONSE, orders: [DELIVERY] } });
    first.resolve({ status: 'ok', outage: RESPONSE });
    await Promise.all([running, again, latest]);

    expect(calls()).toBe(2);
    expect(storage.value).toMatchObject({
      signed_in_at: newer.signed_in_at,
      orders: [{ id: DELIVERY.id }],
    });
  });

  it('notifies a listener only when the state changes', async () => {
    const { snapshots, storage } = setup();
    const heard: string[] = [];
    const stop = snapshots.subscribe(() => heard.push(snapshots.health()));

    await snapshots.refresh(SESSION);
    await snapshots.refresh(SESSION);
    storage.failNext.write = true;
    await snapshots.refresh(SESSION);
    stop();
    await snapshots.refresh(SESSION);

    expect(heard).toEqual(['ok', 'failed']);
  });

  it('load passes through to the store', async () => {
    const { snapshots, storage } = setup();
    storage.value = SNAPSHOT;

    const loaded = await snapshots.load({ businessDay: SNAPSHOT.business_date });

    expect(loaded.status).toBe('ok');
  });

  it('a stale business day from the session deletes the snapshot through load', async () => {
    const { snapshots, storage } = setup();
    storage.value = SNAPSHOT;

    await snapshots.load({ businessDay: '2026-10-07' });

    expect(storage.value).toBeUndefined();
  });
});
