import { redeemInvitation, signIn } from '@fluvo/core';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  type SeededTenant,
  freshToken,
  seedInvitation,
  seedUser,
} from '@fluvo/db/testing';
import { searchableFor } from './helpers/control-values.js';

// Kern-Befehl `redeemInvitation(input, deps)` (ADR 0026 Teilentscheidung 4). Loest den
// Token tenant-agnostisch auf und fuehrt ATOMAR in einer `withTenant`-Transaktion aus: `used_at` setzen
// (einmalig), Gerät `annahme_tablet` registrieren (ADR 0050), `pin_hash` setzen; Ereignisse `invitation.redeemed` +
// `device.registered`; KEINE Sitzung. Jeder Ablehnungsgrund ist derselbe (`invitation_invalid`, keine
// Existenz-Auskunft). End-to-End: nach dem Einlösen meldet `signIn` am neuen Gerät an.

const FIXED_NOW = new Date('2026-10-13T08:00:00.000Z');
const WEEK_MS = 7 * 24 * 3600 * 1000;
const FUTURE = new Date(FIXED_NOW.getTime() + WEEK_MS);
const PAST = new Date(FIXED_NOW.getTime() - 1000);
const PIN = '4242';

// Eine je Aufruf VERSCHIEDENE Zufallsquelle (Geraete-Token/Salt sollen sich unterscheiden; Geraete-Token
// ist global eindeutig). Uhr fest auf FIXED_NOW — Ablauf wird ueber das geseedete `expires_at` gesteuert.
let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x7a);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

// Eigene Zufallsquelle fuer das End-to-End-`signIn` (eigener Zaehler-Startwert → eigene Sitzungs-Token).
let signInCounter = 1000;
const signInDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x5b);
    if (size >= 4) buf.writeUInt32BE(signInCounter >>> 0, 0);
    signInCounter += 1;
    return buf;
  },
};

function sha256Hex(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Eine sonst zufaellige UUID, deren letzte Stellen die gegebene Ziffernfolge tragen.
function uuidEndingWith(digits: string): string {
  return `${randomUUID().slice(0, -digits.length)}${digits}`;
}

interface Setup {
  readonly tenant: SeededTenant;
  readonly userId: string;
  readonly invitationId: string;
  readonly token: string;
}

describe('redeemInvitation — one-time redemption, device + code, no session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Eine offene owner_setup-Einladung fuer einen aktiven Inhaber ohne PIN.
  async function setup(opts?: {
    readonly role?: 'owner' | 'annahme';
    readonly active?: boolean;
    readonly expiresAt?: Date;
    readonly invitationId?: string;
  }): Promise<Setup> {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, {
      role: opts?.role ?? 'owner',
      pinHash: null,
      active: opts?.active ?? true,
      email: 'inhaber@example.invalid',
    });
    const token = freshToken();
    const invitationId = await seedInvitation(migrator, tenant.id, {
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(token),
      expiresAt: opts?.expiresAt ?? FUTURE,
      ...(opts?.invitationId === undefined ? {} : { id: opts.invitationId }),
    });
    return { tenant, userId, invitationId, token };
  }

  async function invitationUsedAt(
    tenantId: string,
    token: string,
  ): Promise<Date | null | 'missing'> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ used_at: Date | null }>(
        `select used_at from invitations where token_hash = $1`,
        [sha256Hex(token)],
      );
      if (res.rows[0] === undefined) return 'missing';
      return res.rows[0].used_at;
    });
  }

  async function deviceByTokenHash(
    tenantId: string,
    deviceToken: string,
  ): Promise<{ id: string; kind: string } | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ id: string; kind: string }>(
        `select id, kind from devices where token_hash = $1`,
        [sha256Hex(deviceToken)],
      );
      return res.rows[0];
    });
  }

  async function pinHashOf(tenantId: string, userId: string): Promise<string | null> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ pin_hash: string | null }>(
        `select pin_hash from users where id = $1`,
        [userId],
      );
      return res.rows[0]?.pin_hash ?? null;
    });
  }

  async function redeemEvents(
    tenantId: string,
  ): Promise<readonly { type: string; order_id: string | null; payload: unknown }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ type: string; order_id: string | null; payload: unknown }>(
        `select type, order_id, payload from order_events
          where type in ('invitation.redeemed', 'device.registered')`,
      );
      return res.rows;
    });
  }

  async function deviceCount(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from devices`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('redeems once: sets used_at, registers an annahme_tablet device and sets the code', async () => {
    const s = await setup();
    const result = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user_id).toBe(s.userId);
    expect(typeof result.device_id).toBe('string');
    expect(typeof result.device_token).toBe('string');

    expect(await invitationUsedAt(s.tenant.id, s.token)).not.toBeNull();

    const device = await deviceByTokenHash(s.tenant.id, result.device_token);
    expect(device?.id).toBe(result.device_id);
    expect(device?.kind).toBe('annahme_tablet');

    // Der Code wurde gesetzt (pin_hash nicht mehr null).
    expect(await pinHashOf(s.tenant.id, s.userId)).not.toBeNull();
  });

  it('writes invitation.redeemed and device.registered without an order', async () => {
    const s = await setup();
    const result = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    const events = await redeemEvents(s.tenant.id);
    const types = events.map((e) => e.type);
    expect(types).toContain('invitation.redeemed');
    expect(types).toContain('device.registered');
    for (const e of events) expect(e.order_id).toBeNull();
  });

  it('rejects a second redemption of the same token (used once)', async () => {
    const s = await setup();
    const first = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(first.ok).toBe(true);
    const second = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(second).toEqual({ ok: false, reason: 'invitation_invalid' });
  });

  it('rejects an expired invitation (injected clock), without existence disclosure', async () => {
    const s = await setup({ expiresAt: PAST });
    const result = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'invitation_invalid' });
  });

  it('rejects an invitation for a non-owner person', async () => {
    const s = await setup({ role: 'annahme' });
    const result = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'invitation_invalid' });
  });

  it('rejects an invitation whose user is inactive', async () => {
    const s = await setup({ active: false });
    const result = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'invitation_invalid' });
  });

  it('rejects an older invitation once a newer one exists for the same person (superseded)', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const olderToken = freshToken();
    await seedInvitation(migrator, tenant.id, {
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(olderToken),
      expiresAt: FUTURE,
    });
    // Zweite (juengere) offene Einladung derselben Person — spaeteres created_at (now() beim Seed).
    const newerToken = freshToken();
    await seedInvitation(migrator, tenant.id, {
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(newerToken),
      expiresAt: FUTURE,
    });

    // Die alte Einladung ist durch die neuere entwertet → abgelehnt.
    const older = await redeemInvitation({ token: olderToken, pin: PIN }, deps);
    expect(older).toEqual({ ok: false, reason: 'invitation_invalid' });
    // Die juengste offene Einladung loest ein.
    const newer = await redeemInvitation({ token: newerToken, pin: PIN }, deps);
    expect(newer.ok).toBe(true);
  });

  // Tiebreaker bei IDENTISCHEM created_at — die Zeilenordnung
  // (created_at, id) macht genau eine Einladung zur juengsten; nie sind beide einloesbar.
  it('tiebreaker: two open invitations with the SAME created_at → only the one with the greater id redeems', async () => {
    const tenant = await seedTenant(migrator);
    const userId = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    const sameCreatedAt = new Date(FIXED_NOW.getTime() - 60_000);
    // Zwei feste ids mit bekannter Ordnung (uuid-Vergleich in PostgreSQL ist bytewise = Hex-Reihenfolge).
    const lowerId = '00000000-0000-4000-8000-00000000a0a1';
    const higherId = '00000000-0000-4000-8000-00000000a0a2';
    const lowerToken = freshToken();
    const higherToken = freshToken();
    await seedInvitation(migrator, tenant.id, {
      id: lowerId,
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(lowerToken),
      expiresAt: FUTURE,
      createdAt: sameCreatedAt,
    });
    await seedInvitation(migrator, tenant.id, {
      id: higherId,
      purpose: 'owner_setup',
      userId,
      tokenHash: sha256Hex(higherToken),
      expiresAt: FUTURE,
      createdAt: sameCreatedAt,
    });

    const lower = await redeemInvitation({ token: lowerToken, pin: PIN }, deps);
    expect(lower).toEqual({ ok: false, reason: 'invitation_invalid' });
    expect(await invitationUsedAt(tenant.id, lowerToken)).toBeNull();

    const higher = await redeemInvitation({ token: higherToken, pin: PIN }, deps);
    expect(higher.ok).toBe(true);
    expect(await deviceCount(tenant.id)).toBe(1);
  });

  // Fehler NACH dem `used_at`-UPDATE (hier: die Zufallsquelle wirft beim
  // Geraete-Token) → die ganze Transaktion rollt zurueck: `used_at` bleibt NULL, kein Geraet, kein Code.
  it('fault injection: a throw after the used_at UPDATE rolls everything back (used_at NULL, no device, no code)', async () => {
    const s = await setup();
    const throwing = {
      ...deps,
      randomBytes: (): Buffer => {
        throw new Error('randomBytes: injizierter Testfehler');
      },
    };
    await expect(redeemInvitation({ token: s.token, pin: PIN }, throwing)).rejects.toThrow(
      'injizierter Testfehler',
    );
    expect(await invitationUsedAt(s.tenant.id, s.token)).toBeNull();
    expect(await deviceCount(s.tenant.id)).toBe(0);
    expect(await pinHashOf(s.tenant.id, s.userId)).toBeNull();
    expect(await redeemEvents(s.tenant.id)).toHaveLength(0);

    // Die Einladung ist weiterhin einloesbar — nichts wurde verbraucht.
    const retry = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(retry.ok).toBe(true);
  });

  it('end-to-end: after redeem, signIn works at the new device with the chosen code', async () => {
    const s = await setup();
    const result = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const signed = await signIn(
      { deviceToken: result.device_token, userId: result.user_id, pin: PIN },
      signInDeps,
    );
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    expect(signed.role).toBe('owner');
    expect(signed.user_id).toBe(s.userId);
  });

  it('never leaks the invitation token or the PIN into events or results', async () => {
    // Die Kennung der Einladung traegt hier bewusst die Ziffern der PIN: Eine Kennung, in der die Ziffernfolge
    // zufaellig steht, ist kein Leck, und die Suche muss das in jedem Lauf unterscheiden.
    const s = await setup({ invitationId: uuidEndingWith(PIN) });
    const result = await redeemInvitation({ token: s.token, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    const events = await redeemEvents(s.tenant.id);
    const eventsJson = JSON.stringify(events);
    const resultJson = JSON.stringify(result);
    // Die Kennung steht wirklich im durchsuchten Text, sonst bewiese die Suche darunter nichts.
    expect(eventsJson).toContain(s.invitationId);
    // Einladungs-Token und PIN tauchen NIRGENDS auf; das (einmalig zurueckgegebene) Geraete-Token darf im
    // Ergebnis stehen, aber NICHT in einem Ereignis-Payload.
    for (const hay of [eventsJson, resultJson]) {
      expect(hay.includes(s.token)).toBe(false);
      expect(searchableFor(hay, PIN)).not.toContain(PIN);
    }
    if (result.ok) {
      expect(eventsJson.includes(result.device_token)).toBe(false);
    }
  });

  it('two-tenant: a token of B redeems only B and touches nothing in A', async () => {
    const a = await setup();
    const b = await setup();
    const beforeA = await deviceCount(a.tenant.id);
    const result = await redeemInvitation({ token: b.token, pin: PIN }, deps);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user_id).toBe(b.userId);
    // In A ist kein Gerät entstanden.
    expect(await deviceCount(a.tenant.id)).toBe(beforeA);
  });

  it('rejects an unknown token (generic)', async () => {
    const result = await redeemInvitation({ token: freshToken(), pin: PIN }, deps);
    expect(result).toEqual({ ok: false, reason: 'invitation_invalid' });
  });
});
