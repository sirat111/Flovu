import {
  hashPin,
  listStaffDevices,
  readOwnerLog,
  registerPrinter,
  revokeDevice,
  signIn,
} from '@fluvo/core';
import { resolveDeviceByToken, resolvePrinterByCredentials, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  seedUser,
  sha256Hex,
  type DbClient,
} from '@fluvo/db/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Kern-Befehl `registerPrinter(tx, input, deps)`: Der Inhaber ordnet seinem Restaurant einen Drucker zu.
// Der Drucker ist ein Geraet der Art `printer` in `devices`, aber kein Anmelde-Geraet (ADR 0025). Das Token ist Zufall
// mit mindestens 128 Bit, verlaesst das System genau einmal im Ergebnis und liegt danach nur als SHA-256-Hash vor; es
// ist an das Restaurant (Zeile) und den Zweck (Art `printer`) gebunden. Jeder Aufruf legt einen eigenen Drucker an
// (mehrere Drucker je Restaurant). Ereignis `device.registered`, personenfrei. Widerrufen geht ueber `revokeDevice`.
// Den Tenant setzt der Aufrufer per `withTenant`. Uhr und Zufall werden hereingereicht. Erfundene Testdaten.

const FIXED_NOW = new Date('2026-11-12T09:00:00.000Z');
const OWNER_ACTOR = `user:${randomUUID()}`;
const LABEL = 'Drucker Tresen (erfunden)';
const MIN_TOKEN_BYTES = 16;

// Echte Zufallsbytes (token_hash ist global eindeutig), dazu die Spur, welche Puffer der Befehl angefordert hat.
function recordingDeps(): {
  readonly now: () => Date;
  readonly randomBytes: (size: number) => Buffer;
  readonly issued: Buffer[];
} {
  const issued: Buffer[] = [];
  return {
    now: () => FIXED_NOW,
    randomBytes: (size: number) => {
      const buf = randomBytes(size);
      issued.push(buf);
      return buf;
    },
    issued,
  };
}

interface DeviceRow {
  readonly id: string;
  readonly kind: string;
  readonly label: string | null;
  readonly token_hash: string;
  readonly revoked_at: Date | null;
}

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: unknown;
  readonly order_id: string | null;
}

describe('registerPrinter — owner assigns a printer, token shown once, only its hash stored', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function devices(tenantId: string): Promise<readonly DeviceRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<DeviceRow>(
        `select id, kind, label, token_hash, revoked_at from devices order by created_at, id`,
      );
      return res.rows;
    });
  }

  async function rawDevices(tenantId: string): Promise<readonly Record<string, unknown>[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<Record<string, unknown>>(`select * from devices`);
      return res.rows;
    });
  }

  async function events(tenantId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, actor, payload, order_id from order_events order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  type Input = Parameters<typeof registerPrinter>[1];

  function register(
    tenantId: string,
    deps: ReturnType<typeof recordingDeps>,
    overrides: Partial<Input> = {},
  ): ReturnType<typeof registerPrinter> {
    return withTenant(tenantId, (tx) =>
      registerPrinter(
        tx,
        { role_of_caller: 'owner', actor: OWNER_ACTOR, label: LABEL, ...overrides },
        deps,
      ),
    );
  }

  // Eine Eingabe, wie sie ungeprueft an der Grenze ankommen kann; der Befehl prueft sie selbst mit Zod.
  function registerUnchecked(
    tenantId: string,
    raw: Readonly<Record<string, unknown>>,
  ): ReturnType<typeof registerPrinter> {
    const input = { role_of_caller: 'owner', actor: OWNER_ACTOR, label: LABEL, ...raw };
    return withTenant(tenantId, (tx) =>
      // Bewusst ohne Typpruefung uebergeben: genau das ungepruefte Objekt soll den Befehl erreichen.
      registerPrinter(tx, input as unknown as Input, recordingDeps()),
    );
  }

  it('an owner registers a printer: kind printer, label kept, token returned once', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token.length).toBeGreaterThan(0);

    const rows = await devices(tenant.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(result.device_id);
    expect(rows[0]?.kind).toBe('printer');
    expect(rows[0]?.label).toBe(LABEL);
    expect(rows[0]?.revoked_at).toBeNull();
  });

  it('the token is the base64url form of at least 128 bits drawn from the random source', async () => {
    const tenant = await seedTenant(migrator);
    const deps = recordingDeps();
    const result = await register(tenant.id, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const source = deps.issued.find((buf) => buf.toString('base64url') === result.token);
    expect(source, 'token comes from one random buffer').toBeDefined();
    expect(source?.length ?? 0).toBeGreaterThanOrEqual(MIN_TOKEN_BYTES);
  });

  it('stores only the SHA-256 hash of the token, never the plaintext', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((await devices(tenant.id))[0]?.token_hash).toBe(sha256Hex(result.token));
    expect(JSON.stringify(await rawDevices(tenant.id)).includes(result.token)).toBe(false);
  });

  it('writes exactly one device.registered event with only id and kind', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const written = await events(tenant.id);
    expect(written).toEqual([
      {
        type: 'device.registered',
        actor: OWNER_ACTOR,
        payload: { device_id: result.device_id, kind: 'printer' },
        order_id: null,
      },
    ]);
    // Weder Token noch Hash noch Etikett im Protokoll (Regel 8).
    const serialised = JSON.stringify(written);
    expect(serialised.includes(result.token)).toBe(false);
    expect(serialised.includes(sha256Hex(result.token))).toBe(false);
    expect(serialised.includes(LABEL)).toBe(false);
  });

  it('a second call registers a second printer with its own token', async () => {
    const tenant = await seedTenant(migrator);
    const first = await register(tenant.id, recordingDeps());
    const second = await register(tenant.id, recordingDeps());
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.device_id).not.toBe(first.device_id);
    expect(second.token).not.toBe(first.token);
    expect(await devices(tenant.id)).toHaveLength(2);
    expect(await events(tenant.id)).toHaveLength(2);
  });

  it('works without a label', async () => {
    const tenant = await seedTenant(migrator);
    const result = await withTenant(tenant.id, (tx) =>
      registerPrinter(tx, { role_of_caller: 'owner', actor: OWNER_ACTOR }, recordingDeps()),
    );
    expect(result.ok).toBe(true);
    expect((await devices(tenant.id))[0]?.label).toBeNull();
  });

  it('a non-owner is forbidden and nothing is written', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps(), { role_of_caller: 'annahme' });
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await devices(tenant.id)).toHaveLength(0);
    expect(await events(tenant.id)).toHaveLength(0);
  });

  it.each([
    ['an empty label', { label: '' }],
    ['a label over 100 characters', { label: 'D'.repeat(101) }],
    ['an unknown field', { kind: 'annahme_tablet' }],
    ['an actor that is no id', { actor: 'Inhaber' }],
  ])('rejects %s as invalid_input and writes nothing', async (_label, input) => {
    const tenant = await seedTenant(migrator);
    const result = await registerUnchecked(tenant.id, input);
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await devices(tenant.id)).toHaveLength(0);
    expect(await events(tenant.id)).toHaveLength(0);
  });

  it('the printer can identify itself with its id and token', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await resolvePrinterByCredentials(result.device_id, result.token)).toEqual({
      tenant_id: tenant.id,
      device_id: result.device_id,
    });
  });

  it('the printer token cannot sign in: no sign-in device, signIn says device_unknown', async () => {
    const tenant = await seedTenant(migrator);
    const deps = recordingDeps();
    const pin = '2468';
    const userId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: await hashPin(pin, deps),
    });
    const result = await register(tenant.id, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await resolveDeviceByToken(result.token)).toBeNull();
    expect(await signIn({ deviceToken: result.token, userId, pin }, deps)).toEqual({
      ok: false,
      reason: 'device_unknown',
    });
  });

  it('the printer does not appear among the sign-in devices of the restaurant', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps());
    expect(result.ok).toBe(true);
    const listed = await withTenant(tenant.id, (tx) => listStaffDevices(tx, randomUUID()));
    expect(listed.devices).toEqual([]);
  });

  it('revoking the printer through revokeDevice stops its identification', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const revoked = await withTenant(tenant.id, (tx) =>
      revokeDevice(
        tx,
        {
          deviceId: result.device_id,
          role_of_caller: 'owner',
          actor: OWNER_ACTOR,
          session_device_id: randomUUID(),
        },
        { now: () => FIXED_NOW, newId: () => randomUUID() },
      ),
    );
    expect(revoked).toEqual({ ok: true, device_id: result.device_id, changed: true });
    expect(await resolvePrinterByCredentials(result.device_id, result.token)).toBeNull();
  });

  it('the owner log shows the registration and reads it without a broken entry', async () => {
    const tenant = await seedTenant(migrator);
    const result = await register(tenant.id, recordingDeps());
    expect(result.ok).toBe(true);
    const read = await withTenant(tenant.id, (tx) => readOwnerLog(tx, { limit: 50 }));
    expect(read.brokenEventIds).toEqual([]);
    const entry = read.page.entries.find((e) => e.change.type === 'device.registered');
    expect(entry).toBeDefined();
    expect(entry?.change).toMatchObject({ type: 'device.registered', device: LABEL });
  });

  it('two-tenant: a printer of A is invisible to B and B cannot revoke it', async () => {
    const tenantA = await seedTenant(migrator);
    const tenantB = await seedTenant(migrator);
    const result = await register(tenantA.id, recordingDeps());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await devices(tenantB.id)).toHaveLength(0);
    const revoked = await withTenant(tenantB.id, (tx) =>
      revokeDevice(
        tx,
        {
          deviceId: result.device_id,
          role_of_caller: 'owner',
          actor: OWNER_ACTOR,
          session_device_id: randomUUID(),
        },
        { now: () => FIXED_NOW, newId: () => randomUUID() },
      ),
    );
    expect(revoked).toEqual({ ok: false, error: 'not_found' });
    expect(await resolvePrinterByCredentials(result.device_id, result.token)).toEqual({
      tenant_id: tenantA.id,
      device_id: result.device_id,
    });
  });
});
