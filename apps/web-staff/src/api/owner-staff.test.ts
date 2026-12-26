import { describe, expect, it, vi } from 'vitest';
import { createOwnerStaffApi } from './owner-staff';

// Mitarbeiter und Geräte des Inhabers an der Grenze: nie ein Wurf, jede Antwort gegen das Schema geprüft, Ausgang
// typisiert. Eine PIN steht nur im Body, nie in der Adresse. Erfundene Testdaten.

const USER = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const DEVICE = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const KEY = '0f0f0f0f-0f0f-4f0f-8f0f-000000000001';

const PEOPLE = {
  people: [
    { id: USER, display_name: 'Jana (erfunden)', role: 'annahme', active: true, has_pin: false },
  ],
};
const DEVICES = {
  devices: [
    {
      id: DEVICE,
      kind: 'annahme_tablet',
      label: 'Tablet Tresen (erfunden)',
      registered_at: '2026-10-02T08:00:00.000Z',
      revoked_at: null,
      current: false,
    },
  ],
};

function reply(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

function sent(fetchImpl: ReturnType<typeof reply>) {
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  return { url, init, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined };
}

describe('owner staff reads', () => {
  it('reads the people with a same-origin GET', async () => {
    const fetchImpl = reply(200, PEOPLE);
    const result = await createOwnerStaffApi(fetchImpl, 1000).listPeople();
    expect(result).toEqual({ status: 'ok', people: PEOPLE.people });
    const { url, init } = sent(fetchImpl);
    expect(url).toBe('/api/users');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.redirect).toBe('error');
  });

  it('reads the devices', async () => {
    const fetchImpl = reply(200, DEVICES);
    const result = await createOwnerStaffApi(fetchImpl, 1000).listDevices();
    expect(result).toEqual({ status: 'ok', devices: DEVICES.devices });
    expect(sent(fetchImpl).url).toBe('/api/devices');
  });

  it('calls 401 an expired session', async () => {
    const api = createOwnerStaffApi(reply(401, { error: 'unauthorized' }), 1000);
    expect(await api.listPeople()).toEqual({ status: 'session_expired' });
  });

  it.each([403, 500])('calls %i a failure', async (status) => {
    const api = createOwnerStaffApi(reply(status, {}), 1000);
    expect(await api.listDevices()).toEqual({ status: 'failed' });
  });

  it('never takes PIN material into the list, should a person carry it', async () => {
    const leaking = { people: [{ ...PEOPLE.people[0], pin_hash: 'scrypt$x' }] };
    const api = createOwnerStaffApi(reply(200, leaking), 1000);
    expect(await api.listPeople()).toEqual({ status: 'ok', people: [PEOPLE.people[0]] });
  });

  it('calls a network error a failure without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    expect(await createOwnerStaffApi(fetchImpl, 1000).listPeople()).toEqual({ status: 'failed' });
  });
});

describe('owner staff commands', () => {
  it('creates a person with only the name and the idempotency key in the body', async () => {
    const fetchImpl = reply(201, { ok: true, user_id: USER });
    const result = await createOwnerStaffApi(fetchImpl, 1000).createPerson('Jana (erfunden)', KEY);
    expect(result).toEqual({ status: 'ok', userId: USER });
    const { url, init, body } = sent(fetchImpl);
    expect(url).toBe('/api/users');
    expect(init?.method).toBe('POST');
    expect(body).toEqual({ displayName: 'Jana (erfunden)', idempotency_key: KEY });
  });

  it('names a reused key as its own conflict', async () => {
    const api = createOwnerStaffApi(
      reply(409, { ok: false, error: 'idempotency_key_reused' }),
      1000,
    );
    expect(await api.createPerson('Jana (erfunden)', KEY)).toEqual({
      status: 'idempotency_key_reused',
    });
  });

  it('sets a PIN in the body, never in the address', async () => {
    const fetchImpl = reply(200, { ok: true, user_id: USER });
    const result = await createOwnerStaffApi(fetchImpl, 1000).setPin(USER, '4711');
    expect(result).toEqual({ status: 'ok' });
    const { url, body } = sent(fetchImpl);
    expect(url).toBe(`/api/users/${USER}/pin`);
    expect(String(url)).not.toContain('4711');
    expect(body).toEqual({ pin: '4711' });
  });

  it('deactivates and reports whether anything changed', async () => {
    const fetchImpl = reply(200, { ok: true, user_id: USER, changed: false });
    const result = await createOwnerStaffApi(fetchImpl, 1000).deactivate(USER);
    expect(result).toEqual({ status: 'ok', changed: false });
    expect(sent(fetchImpl).url).toBe(`/api/users/${USER}/deactivate`);
    expect(sent(fetchImpl).body).toEqual({});
  });

  it('names the refusal to deactivate the owner', async () => {
    const api = createOwnerStaffApi(reply(409, { ok: false, error: 'last_owner' }), 1000);
    expect(await api.deactivate(USER)).toEqual({ status: 'last_owner' });
  });

  it('names the refusal to revoke the own device', async () => {
    const api = createOwnerStaffApi(reply(409, { ok: false, error: 'own_device' }), 1000);
    expect(await api.revokeDevice(DEVICE)).toEqual({ status: 'own_device' });
  });

  it('revokes a device', async () => {
    const fetchImpl = reply(200, { ok: true, device_id: DEVICE, changed: true });
    const result = await createOwnerStaffApi(fetchImpl, 1000).revokeDevice(DEVICE);
    expect(result).toEqual({ status: 'ok', changed: true });
    expect(sent(fetchImpl).url).toBe(`/api/devices/${DEVICE}/revoke`);
  });

  it('registers a device and hands the one-time code back', async () => {
    const fetchImpl = reply(201, { ok: true, device_id: DEVICE, token: 'erfundener-code' });
    const result = await createOwnerStaffApi(fetchImpl, 1000).registerDevice(
      'annahme_tablet',
      'Tablet Tresen (erfunden)',
      KEY,
    );
    expect(result).toEqual({ status: 'ok', deviceId: DEVICE, code: 'erfundener-code' });
    const { url, body } = sent(fetchImpl);
    expect(url).toBe('/api/devices');
    expect(body).toEqual({
      kind: 'annahme_tablet',
      label: 'Tablet Tresen (erfunden)',
      idempotency_key: KEY,
    });
  });

  it('says when a repeated set-up no longer hands out the code', async () => {
    const api = createOwnerStaffApi(reply(409, { ok: false, error: 'code_already_issued' }), 1000);
    expect(await api.registerDevice('annahme_tablet', undefined, KEY)).toEqual({
      status: 'code_already_issued',
    });
  });

  it('reads a brake with its waiting time', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: 'rate_limited' }), {
          status: 429,
          headers: { 'retry-after': '30' },
        }),
      ),
    );
    expect(await createOwnerStaffApi(fetchImpl, 1000).setPin(USER, '4711')).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 30,
    });
  });

  it('leaves the label out when there is none', async () => {
    const fetchImpl = reply(201, { ok: true, device_id: DEVICE, token: 'erfundener-code' });
    await createOwnerStaffApi(fetchImpl, 1000).registerDevice('owner_phone', undefined, KEY);
    expect(sent(fetchImpl).body).toEqual({ kind: 'owner_phone', idempotency_key: KEY });
  });

  it.each([
    [400, 'invalid'],
    [401, 'session_expired'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [500, 'unclear'],
  ])('calls %i %s', async (status, expected) => {
    const api = createOwnerStaffApi(reply(status, { error: 'x' }), 1000);
    expect(await api.setPin(USER, '4711')).toEqual({ status: expected });
  });

  it('calls a 2xx with an unknown form unclear', async () => {
    const api = createOwnerStaffApi(reply(201, { ok: true }), 1000);
    expect(await api.createPerson('Jana (erfunden)', KEY)).toEqual({ status: 'unclear' });
  });

  it('calls a network error unclear without throwing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline')));
    expect(await createOwnerStaffApi(fetchImpl, 1000).revokeDevice(DEVICE)).toEqual({
      status: 'unclear',
    });
  });
});
