import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedOrderRevision, seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, sha256Hex } from './helpers/seed-auth.js';

// Druckauftraege `print_jobs` (ADR 0056 Punkt 6). Ein Auftrag traegt nur Kennungen und Zustand: welche
// Bestellung, welcher Drucker, welches Exemplar, welche Bon-Art und Fassung, welcher Schluessel, welcher Zustand. Keine
// Personendaten und kein gerenderter Bon — der Bon entsteht erst beim Abholen (bon-inhalte.md, Regel 8).
//
// Eindeutigkeit nach ADR 0056: `unique (tenant_id, idempotency_key)` macht einen Doppeltipp wirkungslos; ein partieller
// Unique-Index erlaubt hoechstens einen offenen Auftrag (`queued`/`fetched`) je Bestellung und Exemplar. Nachdrucke
// desselben Exemplars sind mit neuem Schluessel beliebig oft moeglich, sobald kein Auftrag mehr offen ist.
//
// Verhalten als Laufzeitrolle `fluvo_app` unter Tenant-Kontext; Rechte und RLS-Flags stehen zusaetzlich in
// grants-matrix.db.test.ts. 23505 = unique_violation, 23514 = check_violation, Klasse 23 = Integritaetsverletzung,
// 42501 = insufficient_privilege. Erfundene Testdaten.

type Copy = 'station' | 'fahrer_kunde' | 'single';
type Status = 'queued' | 'fetched' | 'printed' | 'failed' | 'withdrawn';

interface JobFields {
  readonly orderId: string;
  readonly deviceId: string;
  readonly copyLabel?: string;
  readonly bonType?: string;
  readonly revision?: number;
  readonly idempotencyKey?: string;
  readonly triggeredBy?: string;
  readonly status?: string;
}

// Spalten, die ein Auftrag tragen muss.
const REQUIRED_COLUMNS = [
  'id',
  'tenant_id',
  'order_id',
  'device_id',
  'copy_label',
  'bon_type',
  'revision',
  'idempotency_key',
  'status',
  'triggered_by',
  'created_at',
  'fetched_at',
  'confirmed_at',
] as const;

// Erlaubte Hilfsspalten: eine feste Geräteart, falls die Bindung an einen Drucker als zusammengesetzter
// Fremdschlüssel auf `devices (tenant_id, id, kind)` gebaut wird, und die beim Abholen gedruckte Fassung (Migration
// 0052, nur eine Zahl). Jede weitere Spalte wäre ein Ort für Personendaten oder Bon-Inhalt und muss bewusst hier
// eingetragen werden.
const OPTIONAL_COLUMNS = ['device_kind', 'rendered_revision', 'rendered_event_seq'] as const;

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string }).code;
}

describe('print_jobs', () => {
  let migrator: Client;
  let app: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let printer: string;
  let secondPrinter: string;
  let tablet: string;
  let otherPrinter: string;
  let otherOrder: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Druck (erfunden)' });
    other = await seedTenant(migrator, { name: 'Pizzeria Fremd (erfunden)' });
    printer = await seedDevice(migrator, tenant.id, {
      kind: 'printer',
      tokenHash: sha256Hex(freshToken()),
      label: 'Drucker Tresen (erfunden)',
    });
    secondPrinter = await seedDevice(migrator, tenant.id, {
      kind: 'printer',
      tokenHash: sha256Hex(freshToken()),
    });
    tablet = await seedDevice(migrator, tenant.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
    otherPrinter = await seedDevice(migrator, other.id, {
      kind: 'printer',
      tokenHash: sha256Hex(freshToken()),
    });
    otherOrder = await seedOrder(migrator, other.id, randomUUID());
    await seedOrderRevision(migrator, other.id, otherOrder, 1);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  // Eine Bestellung mit ihren Fassungen 1 bis `revisions`; ein Auftrag druckt immer eine bestehende Fassung.
  async function newOrder(revisions = 1): Promise<string> {
    const orderId = await seedOrder(migrator, tenant.id, randomUUID());
    for (let revision = 1; revision <= revisions; revision += 1) {
      await seedOrderRevision(migrator, tenant.id, orderId, revision);
    }
    return orderId;
  }

  // Legt einen Auftrag als `fluvo_app` unter dem Tenant an und liefert seine id.
  async function insertJob(fields: JobFields, tenantId: string = tenant.id): Promise<string> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ id: string }>(
        `insert into print_jobs
           (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, triggered_by,
            status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9, 'queued'))
         returning id`,
        [
          tenantId,
          fields.orderId,
          fields.deviceId,
          fields.copyLabel ?? 'single',
          fields.bonType ?? 'initial',
          fields.revision ?? 1,
          fields.idempotencyKey ?? `print:${randomUUID()}`,
          fields.triggeredBy ?? 'ack',
          fields.status ?? null,
        ],
      );
      const id = res.rows[0]?.id;
      if (id === undefined) throw new Error('insertJob: no id returned');
      return id;
    });
  }

  async function insertErrorCode(
    fields: JobFields,
    tenantId?: string,
  ): Promise<string | undefined> {
    return insertJob(fields, tenantId).then(
      () => undefined,
      (e: unknown) => codeOf(e),
    );
  }

  async function setStatus(id: string, status: Status): Promise<void> {
    await runAsTenant(app, tenant.id, () =>
      app.query(`update print_jobs set status = $1 where id = $2`, [status, id]),
    );
  }

  async function jobCount(orderId: string): Promise<number> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from print_jobs where order_id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  describe('shape', () => {
    async function columns(): Promise<Map<string, { nullable: boolean }>> {
      const res = await migrator.query<{ column_name: string; is_nullable: 'YES' | 'NO' }>(
        `select column_name, is_nullable from information_schema.columns
          where table_schema = 'public' and table_name = 'print_jobs'`,
      );
      return new Map(res.rows.map((r) => [r.column_name, { nullable: r.is_nullable === 'YES' }]));
    }

    it('has every column a job needs', async () => {
      const cols = await columns();
      for (const name of REQUIRED_COLUMNS) expect(cols.has(name), `column ${name}`).toBe(true);
    });

    it('has no column beyond them: no personal data and no rendered bon in a job', async () => {
      const allowed = new Set<string>([...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS]);
      const cols = await columns();
      expect(cols.size, 'table exists').toBeGreaterThan(0);
      const extra = [...cols.keys()].filter((name) => !allowed.has(name)).sort();
      expect(extra).toEqual([]);
    });

    it('requires every identifier and the state; only the fetch and confirm times may be empty', async () => {
      const cols = await columns();
      for (const name of REQUIRED_COLUMNS) {
        const nullable = name === 'fetched_at' || name === 'confirmed_at';
        expect(cols.get(name)?.nullable, `${name} nullable`).toBe(nullable);
      }
    });
  });

  describe('a new job', () => {
    it('starts queued with a creation time and without fetch or confirm time', async () => {
      const orderId = await newOrder();
      const row = await runAsTenant(app, tenant.id, async () => {
        // Ohne Zustand, Id und Zeiten: Das sind die Vorgaben der Tabelle.
        const inserted = await app.query<{ id: string }>(
          `insert into print_jobs
             (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, triggered_by)
           values ($1, $2, $3, 'single', 'initial', 1, $4, 'ack')
           returning id`,
          [tenant.id, orderId, printer, `print:${orderId}:single`],
        );
        const id = inserted.rows[0]?.id;
        const res = await app.query<{
          status: string;
          created_at: Date | null;
          fetched_at: Date | null;
          confirmed_at: Date | null;
        }>(`select status, created_at, fetched_at, confirmed_at from print_jobs where id = $1`, [
          id,
        ]);
        return res.rows[0];
      });
      expect(row?.status).toBe('queued');
      expect(row?.created_at).toBeInstanceOf(Date);
      expect(row?.fetched_at).toBeNull();
      expect(row?.confirmed_at).toBeNull();
    });
  });

  describe('literal checks', () => {
    it.each(['station', 'fahrer_kunde', 'single'])('accepts copy label %s', async (copyLabel) => {
      expect(
        await insertErrorCode({ orderId: await newOrder(), deviceId: printer, copyLabel }),
      ).toBeUndefined();
    });

    it.each(['initial', 'changed', 'reprint'])('accepts bon type %s', async (bonType) => {
      expect(
        await insertErrorCode({ orderId: await newOrder(), deviceId: printer, bonType }),
      ).toBeUndefined();
    });

    it.each(['ack', 'timeout', 'manual'])('accepts trigger %s', async (triggeredBy) => {
      expect(
        await insertErrorCode({ orderId: await newOrder(), deviceId: printer, triggeredBy }),
      ).toBeUndefined();
    });

    it.each(['queued', 'fetched', 'printed', 'failed', 'withdrawn'])(
      'accepts status %s',
      async (status) => {
        expect(
          await insertErrorCode({ orderId: await newOrder(), deviceId: printer, status }),
        ).toBeUndefined();
      },
    );

    it.each([
      ['copy label', { copyLabel: 'kueche' }],
      ['bon type', { bonType: 'original' }],
      ['trigger', { triggeredBy: 'auto' }],
      // Der fruehere Mischwert aus Zustand und Merkmal ist kein Zustand.
      ['status', { status: 'unacked_print' }],
      ['status', { status: 'pending' }],
    ])('rejects an unknown %s', async (_label, field) => {
      expect(
        await insertErrorCode({ orderId: await newOrder(), deviceId: printer, ...field }),
      ).toBe('23514');
    });

    it('rejects a revision below 1', async () => {
      expect(
        await insertErrorCode({ orderId: await newOrder(), deviceId: printer, revision: 0 }),
      ).toBe('23514');
    });

    it('rejects a revision the order does not have', async () => {
      expect(
        await insertErrorCode({ orderId: await newOrder(2), deviceId: printer, revision: 3 }),
      ).toBe('23503');
    });

    // Zweites Netz hinter dem Schema: Der Schluessel ist eine technische Kennung (IdempotencyKeySchema), nie eine
    // Rufnummer oder ein Freitext.
    it.each([
      ['empty', ''],
      ['a phone number', '+49 30 23125 001'],
      ['free text with blanks', 'Nachdruck bitte'],
      ['longer than 200 characters', 'k'.repeat(201)],
    ])('rejects an idempotency key that is %s', async (_label, idempotencyKey) => {
      expect(
        await insertErrorCode({ orderId: await newOrder(), deviceId: printer, idempotencyKey }),
      ).toBe('23514');
    });

    it('accepts an idempotency key of exactly 200 technical characters', async () => {
      expect(
        await insertErrorCode({
          orderId: await newOrder(),
          deviceId: printer,
          idempotencyKey: `print:${'a'.repeat(194)}`,
        }),
      ).toBeUndefined();
    });
  });

  describe('target printer', () => {
    it('accepts any printer of the own restaurant', async () => {
      expect(
        await insertErrorCode({ orderId: await newOrder(), deviceId: secondPrinter }),
      ).toBeUndefined();
    });

    it('rejects a device of the own restaurant that is not a printer', async () => {
      const code = await insertErrorCode({ orderId: await newOrder(), deviceId: tablet });
      expect(code?.startsWith('23'), `code ${String(code)}`).toBe(true);
    });

    it('rejects a printer of another restaurant', async () => {
      const code = await insertErrorCode({ orderId: await newOrder(), deviceId: otherPrinter });
      expect(code?.startsWith('23'), `code ${String(code)}`).toBe(true);
    });

    it('rejects an unknown device', async () => {
      const code = await insertErrorCode({ orderId: await newOrder(), deviceId: randomUUID() });
      expect(code?.startsWith('23'), `code ${String(code)}`).toBe(true);
    });
  });

  describe('target order', () => {
    it('rejects an order of another restaurant', async () => {
      expect(await insertErrorCode({ orderId: otherOrder, deviceId: printer })).toBe('23503');
    });

    it('rejects an unknown order', async () => {
      expect(await insertErrorCode({ orderId: randomUUID(), deviceId: printer })).toBe('23503');
    });
  });

  describe('idempotency key', () => {
    it('the same key again creates no second job, even after the first one was printed', async () => {
      const orderId = await newOrder();
      const key = `print:${orderId}:single`;
      const first = await insertJob({ orderId, deviceId: printer, idempotencyKey: key });
      await setStatus(first, 'printed');
      expect(await insertErrorCode({ orderId, deviceId: printer, idempotencyKey: key })).toBe(
        '23505',
      );
      expect(await jobCount(orderId)).toBe(1);
    });

    it('serves as conflict target, so a repeated insert is a silent no-op', async () => {
      const orderId = await newOrder();
      const key = `print:${orderId}:station`;
      await insertJob({ orderId, deviceId: printer, copyLabel: 'station', idempotencyKey: key });
      const again = await runAsTenant(app, tenant.id, () =>
        app.query(
          `insert into print_jobs
             (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, triggered_by)
           values ($1, $2, $3, 'station', 'initial', 1, $4, 'ack')
           on conflict (tenant_id, idempotency_key) do nothing`,
          [tenant.id, orderId, printer, key],
        ),
      );
      expect(again.rowCount).toBe(0);
      expect(await jobCount(orderId)).toBe(1);
    });

    it('two-tenant: the same key in another restaurant is its own job', async () => {
      const key = `print:${randomUUID()}:single`;
      await insertJob({ orderId: await newOrder(), deviceId: printer, idempotencyKey: key });
      expect(
        await insertErrorCode(
          { orderId: otherOrder, deviceId: otherPrinter, idempotencyKey: key },
          other.id,
        ),
      ).toBeUndefined();
    });
  });

  describe('at most one open job per order and copy', () => {
    it('the two copies of a delivery are queued side by side', async () => {
      const orderId = await newOrder();
      await insertJob({ orderId, deviceId: printer, copyLabel: 'station' });
      expect(
        await insertErrorCode({ orderId, deviceId: printer, copyLabel: 'fahrer_kunde' }),
      ).toBeUndefined();
    });

    it.each<Status>(['queued', 'fetched'])(
      'a second job of the same copy is rejected while one is %s',
      async (open) => {
        const orderId = await newOrder();
        const first = await insertJob({ orderId, deviceId: printer, copyLabel: 'station' });
        if (open !== 'queued') await setStatus(first, open);
        expect(
          await insertErrorCode({
            orderId,
            deviceId: printer,
            copyLabel: 'station',
            bonType: 'reprint',
            triggeredBy: 'manual',
          }),
        ).toBe('23505');
      },
    );

    it('the rule holds across printers: another printer gets no second open job of the copy', async () => {
      const orderId = await newOrder();
      await insertJob({ orderId, deviceId: printer, copyLabel: 'single' });
      expect(await insertErrorCode({ orderId, deviceId: secondPrinter, copyLabel: 'single' })).toBe(
        '23505',
      );
    });

    it.each<Status>(['printed', 'failed', 'withdrawn'])(
      'a reprint with a new key is allowed once the earlier job is %s',
      async (closed) => {
        const orderId = await newOrder();
        const first = await insertJob({ orderId, deviceId: printer, copyLabel: 'station' });
        await setStatus(first, closed);
        expect(
          await insertErrorCode({
            orderId,
            deviceId: printer,
            copyLabel: 'station',
            bonType: 'reprint',
            triggeredBy: 'manual',
          }),
        ).toBeUndefined();
      },
    );

    it('the same copy can be reprinted again and again, one tap at a time', async () => {
      const orderId = await newOrder();
      for (let tap = 0; tap < 3; tap += 1) {
        const id = await insertJob({
          orderId,
          deviceId: printer,
          copyLabel: 'fahrer_kunde',
          bonType: tap === 0 ? 'initial' : 'reprint',
          triggeredBy: tap === 0 ? 'ack' : 'manual',
        });
        await setStatus(id, 'printed');
      }
      expect(await jobCount(orderId)).toBe(3);
    });

    it('a changed bon per revision gets its own job once the earlier one is printed', async () => {
      const orderId = await newOrder(3);
      const first = await insertJob({
        orderId,
        deviceId: printer,
        copyLabel: 'single',
        idempotencyKey: `print:${orderId}:single`,
      });
      await setStatus(first, 'printed');
      for (const revision of [2, 3]) {
        const id = await insertJob({
          orderId,
          deviceId: printer,
          copyLabel: 'single',
          bonType: 'changed',
          revision,
          triggeredBy: 'manual',
          idempotencyKey: `print:${orderId}:single:${revision}`,
        });
        await setStatus(id, 'printed');
      }
      expect(await jobCount(orderId)).toBe(3);
    });

    it('two-tenant: an open job in another restaurant does not block the own copy', async () => {
      await insertJob(
        { orderId: otherOrder, deviceId: otherPrinter, copyLabel: 'station' },
        other.id,
      );
      const orderId = await newOrder();
      expect(
        await insertErrorCode({ orderId, deviceId: printer, copyLabel: 'station' }),
      ).toBeUndefined();
    });
  });

  describe('runtime role writes only the state', () => {
    it('moves a job through its states and sets fetch and confirm time', async () => {
      const id = await insertJob({ orderId: await newOrder(), deviceId: printer });
      const res = await runAsTenant(app, tenant.id, async () => {
        await app.query(
          `update print_jobs set status = 'fetched', fetched_at = now() where id = $1`,
          [id],
        );
        return app.query(
          `update print_jobs set status = 'printed', confirmed_at = now() where id = $1`,
          [id],
        );
      });
      expect(res.rowCount).toBe(1);
    });

    it.each([
      ['device_id', `update print_jobs set device_id = device_id where id = $1`],
      ['order_id', `update print_jobs set order_id = order_id where id = $1`],
      ['copy_label', `update print_jobs set copy_label = copy_label where id = $1`],
      ['bon_type', `update print_jobs set bon_type = bon_type where id = $1`],
      ['revision', `update print_jobs set revision = revision where id = $1`],
      ['idempotency_key', `update print_jobs set idempotency_key = idempotency_key where id = $1`],
      ['triggered_by', `update print_jobs set triggered_by = triggered_by where id = $1`],
    ])('cannot change %s of a job', async (_column, statement) => {
      const id = await insertJob({ orderId: await newOrder(), deviceId: printer });
      const code = await runAsTenant(app, tenant.id, () => app.query(statement, [id])).then(
        () => undefined,
        (e: unknown) => codeOf(e),
      );
      expect(code).toBe('42501');
    });

    it('cannot delete a job', async () => {
      const id = await insertJob({ orderId: await newOrder(), deviceId: printer });
      const code = await runAsTenant(app, tenant.id, () =>
        app.query(`delete from print_jobs where id = $1`, [id]),
      ).then(
        () => undefined,
        (e: unknown) => codeOf(e),
      );
      expect(code).toBe('42501');
    });
  });
});
