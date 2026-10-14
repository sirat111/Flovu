import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newAppClient, newMigratorClient } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import {
  freshToken,
  seedDevice,
  seedInvitation,
  seedSession,
  seedUser,
  sha256Hex,
} from './helpers/seed-auth.js';

// Lookup-Modus der Policy auf `devices`, `auth_sessions` (Migration 0008) und `invitations` (0009)
// schaltet die Tenant-Bedingung ab, sobald `app.auth_token_hash` gesetzt ist — unabhaengig davon, ob
// zugleich `app.tenant_id` gesetzt ist. Dieser Test legt fest, dass der Lookup-Zweig NUR gilt, wenn
// KEIN Tenant gesetzt ist: mit gesetztem Tenant zaehlt immer `tenant_id = current_setting('app.tenant_id')`,
// damit kein Fremd-Tenant ueber einen bekannten Hash sichtbar wird.
//
// Rolle `fluvo_app` (RLS greift), Session-Variablen transaktionslokal per `set_config(..., true)` auf
// einer frischen Verbindung (kein Rest aus einer wiederverwendeten Pool-Verbindung).

type TableLabel = 'devices' | 'auth_sessions' | 'invitations';

const TABLES: readonly { readonly label: TableLabel; readonly table: string }[] = [
  { label: 'devices', table: 'devices' },
  { label: 'auth_sessions', table: 'auth_sessions' },
  { label: 'invitations', table: 'invitations' },
];

const WEEK_MS = 7 * 24 * 3600 * 1000;
const NOW = new Date('2026-10-13T09:00:00.000Z');

describe('token lookup mode is disabled once a tenant is set (RLS)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  // Je Tabelle: der Token-Hash einer Zeile von Tenant A und einer Zeile von Tenant B.
  const hashes: Partial<Record<TableLabel, { readonly a: string; readonly b: string }>> = {};

  function hashesOf(label: TableLabel): { readonly a: string; readonly b: string } {
    const entry = hashes[label];
    if (entry === undefined) throw new Error(`no seeded hashes for ${label}`);
    return entry;
  }

  // Fuehrt `fn` auf einer frischen Verbindung mit den angegebenen, transaktionslokalen Variablen aus.
  async function inContext<T>(
    opts: { readonly tenantId?: string; readonly hash?: string },
    fn: (c: Client) => Promise<T>,
  ): Promise<T> {
    const fresh = await connectOrFail(newAppClient());
    try {
      await fresh.query('begin');
      try {
        if (opts.tenantId !== undefined) {
          await fresh.query(`select set_config('app.tenant_id', $1, true)`, [opts.tenantId]);
        }
        if (opts.hash !== undefined) {
          await fresh.query(`select set_config('app.auth_token_hash', $1, true)`, [opts.hash]);
        }
        return await fn(fresh);
      } finally {
        await fresh.query('rollback').catch(() => {});
      }
    } finally {
      await fresh.end().catch(() => {});
    }
  }

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });

    // devices: je eine Zeile pro Tenant mit eigenem Token-Hash.
    const deviceHashA = sha256Hex(freshToken());
    const deviceHashB = sha256Hex(freshToken());
    const deviceA = await seedDevice(migrator, tenantA.id, {
      kind: 'annahme_tablet',
      tokenHash: deviceHashA,
    });
    const deviceB = await seedDevice(migrator, tenantB.id, {
      kind: 'annahme_tablet',
      tokenHash: deviceHashB,
    });
    hashes.devices = { a: deviceHashA, b: deviceHashB };

    // auth_sessions: aktive Sitzung je Geraet (partieller Unique: eine aktive Sitzung je Geraet).
    const userA = await seedUser(migrator, tenantA.id, { role: 'annahme', pinHash: 'scrypt$x$a' });
    const userB = await seedUser(migrator, tenantB.id, { role: 'annahme', pinHash: 'scrypt$x$b' });
    const sessionHashA = sha256Hex(freshToken());
    const sessionHashB = sha256Hex(freshToken());
    const in24h = new Date(NOW.getTime() + 24 * 3600 * 1000);
    await seedSession(migrator, tenantA.id, {
      userId: userA,
      deviceId: deviceA,
      tokenHash: sessionHashA,
      createdAt: NOW,
      expiresAt: in24h,
    });
    await seedSession(migrator, tenantB.id, {
      userId: userB,
      deviceId: deviceB,
      tokenHash: sessionHashB,
      createdAt: NOW,
      expiresAt: in24h,
    });
    hashes.auth_sessions = { a: sessionHashA, b: sessionHashB };

    // invitations: je eine Zeile pro Tenant (eigene owner-Nutzer, partieller Single-owner-Unique).
    const ownerA = await seedUser(migrator, tenantA.id, { role: 'owner', pinHash: null });
    const ownerB = await seedUser(migrator, tenantB.id, { role: 'owner', pinHash: null });
    const invitationHashA = sha256Hex(freshToken());
    const invitationHashB = sha256Hex(freshToken());
    const expires = new Date(NOW.getTime() + WEEK_MS);
    await seedInvitation(migrator, tenantA.id, {
      purpose: 'owner_setup',
      userId: ownerA,
      tokenHash: invitationHashA,
      expiresAt: expires,
    });
    await seedInvitation(migrator, tenantB.id, {
      purpose: 'owner_setup',
      userId: ownerB,
      tokenHash: invitationHashB,
      expiresAt: expires,
    });
    hashes.invitations = { a: invitationHashA, b: invitationHashB };
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  // Fall 1: Tenant A gesetzt UND Hash einer B-Zeile gesetzt → die B-Zeile bleibt unsichtbar.
  it.each(TABLES)(
    'with tenant A set, a B-row hash does NOT reveal the B row ($label)',
    async ({ label, table }) => {
      const { b } = hashesOf(label);
      const rows = await inContext({ tenantId: tenantA.id, hash: b }, async (c) => {
        const res = await c.query<{ tenant_id: string }>(
          `select tenant_id from ${table} where token_hash = $1`,
          [b],
        );
        return res.rows;
      });
      expect(rows).toHaveLength(0);
    },
  );

  // Fall 2: Tenant A gesetzt UND Hash einer A-Zeile gesetzt → nur A-Zeilen, B bleibt unsichtbar.
  it.each(TABLES)(
    'with tenant A set, an A-row hash still shows only A ($label)',
    async ({ label, table }) => {
      const { a, b } = hashesOf(label);
      const seen = await inContext({ tenantId: tenantA.id, hash: a }, async (c) => {
        const own = await c.query<{ tenant_id: string }>(
          `select tenant_id from ${table} where token_hash = $1`,
          [a],
        );
        const foreign = await c.query<{ tenant_id: string }>(
          `select tenant_id from ${table} where token_hash = $1`,
          [b],
        );
        return { own: own.rows, foreign: foreign.rows };
      });
      expect(seen.own).toHaveLength(1);
      expect(seen.own[0]?.tenant_id).toBe(tenantA.id);
      expect(seen.foreign).toHaveLength(0);
    },
  );

  // Fall 3: kein Tenant, nur Hash → genau die eine Zeile mit diesem Hash (Lookup-Modus wirkt weiter).
  it.each(TABLES)(
    'without a tenant, a hash reveals exactly its one row ($label)',
    async ({ label, table }) => {
      const { b } = hashesOf(label);
      const rows = await inContext({ hash: b }, async (c) => {
        const res = await c.query<{ tenant_id: string }>(`select tenant_id from ${table}`);
        return res.rows;
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.tenant_id).toBe(tenantB.id);
    },
  );

  // Fall 4: weder Tenant noch Hash → laut scheitern (42704: unbekannter Konfigurationsparameter).
  it.each(TABLES)(
    'without tenant and without hash, access fails loudly (42704, $label)',
    async ({ table }) => {
      await expect(
        inContext({}, async (c) => {
          await c.query(`select count(*) from ${table}`);
        }),
      ).rejects.toMatchObject({ code: '42704' });
    },
  );
});
