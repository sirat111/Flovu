// Mehrere Verbindungen ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt: Anmeldung und
// PIN-Wechsel muessen gleichzeitig je eine eigene Transaktion offen halten koennen.
process.env['FLUVO_PG_POOL_MAX'] = '3';

import { hashPin, redeemInvitation, setStaffPin, signIn } from '@fluvo/core';
import { resolveSession, sql, withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  freshToken,
  seedDevice,
  seedInvitation,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';

// Anmeldung und PIN-Wechsel treffen wirklich aufeinander (ADR 0025). Wer ein registriertes Geraet und den
// alten PIN hat, darf aus dem Wettlauf keine Sitzung behalten, die den Wechsel ueberlebt: entweder scheitert
// die Anmeldung, oder ihre Sitzung ist danach beendet.
//
// Die Verschraenkung entsteht ohne Wartezeiten ueber Zeilensperren: Eine Hilfsverbindung haelt die
// Zaehlerzeile der Person in `auth_attempts`. Die Anmeldung liest den PIN-Stand, prueft den PIN und bleibt
// erst beim Zuruecksetzen des Zaehlers haengen — also nach dem Lesen und vor dem Anlegen der Sitzung. Wer auf
// wen wartet, zeigt `pg_blocking_pids`.

const FIXED_NOW = new Date('2026-10-13T12:00:00.000Z');
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const OLD_PIN = '1357';
const NEW_PIN = '2468';
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000a1';
const BLOCK_DEADLINE_MS = 4000;
const POLL_MS = 5;

// Eigenes Fuellbyte: Sitzungs- und Geraete-Token sind global eindeutig, die Test-Datenbank teilen sich alle
// Dateien.
let randomCounter = 1;
const deps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number): Buffer => {
    const buf = Buffer.alloc(size, 0x1f);
    if (size >= 4) buf.writeUInt32BE(randomCounter >>> 0, 0);
    randomCounter += 1;
    return buf;
  },
};

interface Person {
  readonly tenantId: string;
  readonly userId: string;
  readonly deviceToken: string;
}

describe('signIn against a PIN change in flight', () => {
  let migrator: DbClient;
  let blocker: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    blocker = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(blocker);
    await closeQuietly(migrator);
  });

  // Person mit altem PIN, ein registriertes Geraet und eine Zaehlerzeile, die sich sperren laesst.
  async function seedPerson(role: 'owner' | 'annahme'): Promise<Person> {
    const tenant = await seedTenant(migrator);
    const deviceToken = freshToken();
    await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    const userId = await seedUser(migrator, tenant.id, {
      role,
      pinHash: await hashPin(OLD_PIN, deps),
    });
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into auth_attempts (tenant_id, subject_kind, subject_id, failed_count, updated_at)
         values ($1, 'user', $2, 0, now())`,
        [tenant.id, userId],
      );
    });
    return { tenantId: tenant.id, userId, deviceToken };
  }

  async function backendPid(client: DbClient): Promise<number> {
    const res = await client.query<{ pid: number }>(`select pg_backend_pid() as pid`);
    return Number(res.rows[0]?.pid);
  }

  async function blockedBy(pid: number): Promise<number | undefined> {
    const res = await migrator.query<{ pid: number }>(
      `select pid from pg_stat_activity where $1::int = any(pg_blocking_pids(pid)) limit 1`,
      [pid],
    );
    const row = res.rows[0];
    return row === undefined ? undefined : Number(row.pid);
  }

  async function until<T>(what: string, probe: () => Promise<T | undefined>): Promise<T> {
    const deadline = Date.now() + BLOCK_DEADLINE_MS;
    for (;;) {
      const value = await probe();
      if (value !== undefined) return value;
      if (Date.now() > deadline) throw new Error(`Nie eingetreten: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  function settledFlag(promise: Promise<unknown>): () => boolean {
    let settled = false;
    const mark = (): void => {
      settled = true;
    };
    promise.then(mark, mark);
    return () => settled;
  }

  async function openSessions(person: Person): Promise<number> {
    return runAsTenant(migrator, person.tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from auth_sessions where user_id = $1 and ended_at is null`,
        [person.userId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  // Die Anmeldung mit dem alten PIN steht nach dem Lesen des PIN-Stands und vor dem Anlegen der Sitzung;
  // dann startet der PIN-Wechsel. Er laeuft durch oder wartet auf die Anmeldung — erst danach gibt die
  // Hilfsverbindung die Zaehlerzeile frei.
  async function signInMeetsPinChange(
    person: Person,
    pinChange: () => Promise<{ readonly ok: boolean }>,
  ): Promise<void> {
    const blockerPid = await backendPid(blocker);
    await blocker.query('begin');
    let signing: ReturnType<typeof signIn> | undefined;
    let changing: Promise<{ readonly ok: boolean }> | undefined;
    try {
      await blocker.query(`select set_config('app.tenant_id', $1, true)`, [person.tenantId]);
      await blocker.query(
        `select 1 from auth_attempts where subject_kind = 'user' and subject_id = $1 for update`,
        [person.userId],
      );

      signing = signIn(
        { deviceToken: person.deviceToken, userId: person.userId, pin: OLD_PIN },
        deps,
      );
      signing.catch(() => {});
      const signInPid = await until('die Anmeldung wartet auf die Zaehlerzeile', () =>
        blockedBy(blockerPid),
      );

      changing = pinChange();
      changing.catch(() => {});
      const changeSettled = settledFlag(changing);
      await until('der PIN-Wechsel ist durch oder wartet auf die Anmeldung', async () =>
        changeSettled() || (await blockedBy(signInPid)) !== undefined ? true : undefined,
      );
    } finally {
      await blocker.query('commit');
    }

    const signed = await signing;
    const changed = await changing;
    expect(changed.ok).toBe(true);

    if (signed.ok) {
      expect(await resolveSession(signed.session_token, FIXED_NOW)).toBeNull();
    }
    expect(await openSessions(person)).toBe(0);
    const again = await signIn(
      { deviceToken: person.deviceToken, userId: person.userId, pin: OLD_PIN },
      deps,
    );
    expect(again).toEqual({ ok: false, reason: 'invalid_credentials' });
  }

  it('setStaffPin while a sign-in stands before its session insert: no valid session survives', async () => {
    const person = await seedPerson('annahme');
    await signInMeetsPinChange(person, () =>
      withTenant(person.tenantId, (tx) =>
        setStaffPin(
          tx,
          { userId: person.userId, pin: NEW_PIN, role_of_caller: 'owner', actor: OWNER_ACTOR },
          deps,
        ),
      ),
    );
  });

  it('redeemInvitation (reset) while a sign-in stands before its session insert: no valid session survives', async () => {
    const person = await seedPerson('owner');
    const token = freshToken();
    await seedInvitation(migrator, person.tenantId, {
      purpose: 'owner_reset',
      userId: person.userId,
      tokenHash: sha256Hex(token),
      expiresAt: new Date(FIXED_NOW.getTime() + WEEK_MS),
    });
    await signInMeetsPinChange(person, () => redeemInvitation({ token, pin: NEW_PIN }, deps));
  });

  // Umgekehrte Reihenfolge: der PIN-Wechsel haelt die Personenzeile, die Anmeldung kommt dazu. Sie muss
  // warten und danach den neuen Stand sehen — der alte PIN gilt dann nicht mehr.
  it('a sign-in arriving during an uncommitted setStaffPin waits and then fails with the old PIN', async () => {
    const person = await seedPerson('annahme');
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let markPid = (_pid: number): void => {};
    const pidKnown = new Promise<number>((resolve) => {
      markPid = resolve;
    });
    const changing = withTenant(person.tenantId, async (tx) => {
      const result = await setStaffPin(
        tx,
        { userId: person.userId, pin: NEW_PIN, role_of_caller: 'owner', actor: OWNER_ACTOR },
        deps,
      );
      const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      markPid(Number(res.rows[0]?.pid));
      await gate;
      return result;
    });
    changing.catch(() => {});
    let signing: ReturnType<typeof signIn> | undefined;
    try {
      const changePid = await pidKnown;
      signing = signIn(
        { deviceToken: person.deviceToken, userId: person.userId, pin: OLD_PIN },
        deps,
      );
      signing.catch(() => {});
      const signInSettled = settledFlag(signing);
      await until('die Anmeldung ist durch oder wartet auf den PIN-Wechsel', async () =>
        signInSettled() || (await blockedBy(changePid)) !== undefined ? true : undefined,
      );
    } finally {
      release();
    }

    expect((await changing).ok).toBe(true);
    const signed = await signing;
    expect(signed).toEqual({ ok: false, reason: 'invalid_credentials' });
    expect(await openSessions(person)).toBe(0);

    const withNewPin = await signIn(
      { deviceToken: person.deviceToken, userId: person.userId, pin: NEW_PIN },
      deps,
    );
    expect(withNewPin.ok).toBe(true);
  });
});
