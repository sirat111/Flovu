import { randomInt, randomUUID } from 'node:crypto';
import { pgError } from '@fluvo/db';
import {
  appendPriceListVersion,
  findPriceListVersionOn,
  latestPriceListVersionId,
  listPriceListVersions,
  type NewPriceListVersion,
  type OperatorTx,
  sql,
  withOperator,
} from '@fluvo/db/operator';
import {
  PRICE_LIST_MAX_CENTS,
  PRICE_LIST_MAX_COMMISSION_BP,
  type PriceListTerms,
  StoredPriceListVersionSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import { untilBlockedBy } from './helpers/operator-customers.js';

// Preisliste des Betreiber-Bereichs (ADR 0069): nur anfügbare Fassungen mit „gültig ab“. Zu jedem Stichtag gilt das
// größte „gültig ab“ bis zu diesem Tag, bei gleichem Datum die zuletzt angelegte Fassung.
//
// Die Tabelle gilt für alle Tests zugleich, und niemand darf daraus löschen. Was hier Fassungen anlegt, rollt seine
// Transaktion deshalb zurück und benutzt Tage im ersten Jahrhundert: Davor liegt nie eine Fassung, auch nicht aus
// einer anderen Testdatei. Alle Beträge und Sätze sind erkennbar erfunden.

const TABLE = 'operator_price_list_versions';
const CENT_COLUMNS = [
  'setup_fee_cents',
  'base_price_cents',
  'kitchen_price_cents',
  'kitchen_station_price_cents',
  'driver_price_cents',
  'website_price_cents',
  'phone_ai_price_cents',
  'whatsapp_price_cents',
] as const;

function terms(validFrom: string, change: Partial<PriceListTerms> = {}): PriceListTerms {
  return {
    valid_from: validFrom,
    commission_rate_bp: 123,
    setup_fee_cents: 7777,
    module_prices_cents: {
      base: 1111,
      kitchen: 2222,
      kitchen_station: 0,
      driver: 3333,
      website: 4444,
      phone_ai: 5555,
      whatsapp: 6666,
    },
    ...change,
  };
}

// Ein Tag, den keine andere Testdatei benutzt, für Fälle, die am Ende wirklich festschreiben.
const farAwayDay = (): string =>
  new Date(Date.UTC(5000 + randomInt(4000), randomInt(12), 1 + randomInt(28)))
    .toISOString()
    .slice(0, 10);

async function newAccount(tx: OperatorTx): Promise<string> {
  const id = randomUUID();
  await tx.execute(
    sql`insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
        values (${id}, ${`op.${id.slice(0, 8)}`}, 'scrypt$probe', 'v1$probe', now())`,
  );
  return id;
}

class RolledBack extends Error {}

async function rolledBack(fn: (tx: OperatorTx) => Promise<void>): Promise<void> {
  try {
    await withOperator(async (tx) => {
      await fn(tx);
      throw new RolledBack();
    });
  } catch (error) {
    if (!(error instanceof RolledBack)) throw error;
  }
}

// Auf dem Stand, der in dieser Transaktion gerade gilt.
async function append(tx: OperatorTx, version: Omit<NewPriceListVersion, 'expectedVersionId'>) {
  const expectedVersionId = await latestPriceListVersionId(tx);
  const result = await appendPriceListVersion(tx, { ...version, expectedVersionId });
  if (!result.ok) throw new Error('unexpected conflict');
  return result.version;
}

async function versionsOn(validFrom: string): Promise<number> {
  const result = await withOperator((tx) =>
    tx.execute<{ n: number }>(
      sql`select count(*)::int as n from operator_price_list_versions where valid_from = ${validFrom}::date`,
    ),
  );
  return result.rows[0]?.n ?? -1;
}

async function codeOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
  } catch (error) {
    return pgError(error).code;
  }
  return 'no error';
}

// Eine Anweisung in einer eigenen, immer zurückgerollten Transaktion.
async function codeIn(client: DbClient, statement: string): Promise<string | undefined> {
  await client.query('begin');
  try {
    return await codeOf(() => client.query(statement));
  } finally {
    await client.query('rollback');
  }
}

// Feste Spalten und Werte aus dem Test, nie Eingaben.
function insertStatement(change: Readonly<Record<string, string>> = {}, tail = ''): string {
  const values: Record<string, string> = {
    valid_from: `'0050-01-01'`,
    commission_rate_bp: '123',
    ...Object.fromEntries(CENT_COLUMNS.map((column) => [column, '1111'])),
    ...change,
  };
  return `insert into ${TABLE} (${Object.keys(values).join(', ')}) ${tail} values (${Object.values(values).join(', ')})`;
}

describe('price list rights and limits', () => {
  let operator: DbClient;
  let app: DbClient;

  beforeAll(async () => {
    operator = await connectOperator();
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(app);
  });

  it('fluvo_operator reads and appends', async () => {
    expect(await codeIn(operator, `select * from ${TABLE}`)).toBe('no error');
    expect(await codeIn(operator, insertStatement())).toBe('no error');
  });

  it.each([
    ['update', `update ${TABLE} set base_price_cents = 0`],
    ['update the date', `update ${TABLE} set valid_from = '0050-01-01'`],
    ['lock rows', `select 1 from ${TABLE} for update`],
    ['delete', `delete from ${TABLE}`],
    ['truncate', `truncate ${TABLE}`],
    ['set the id', insertStatement({ id: 'gen_random_uuid()' })],
    ['set the time', insertStatement({ created_at: 'now()' })],
    ['set the number', insertStatement({ seq: '1' }, 'overriding system value')],
  ])('fluvo_operator may not %s (SQLSTATE 42501)', async (_label, statement) => {
    expect(await codeIn(operator, statement)).toBe('42501');
  });

  it.each([
    ['read', `select 1 from ${TABLE}`],
    ['append', insertStatement()],
    ['update', `update ${TABLE} set base_price_cents = 0`],
    ['delete', `delete from ${TABLE}`],
    ['truncate', `truncate ${TABLE}`],
  ])('fluvo_app may not %s (SQLSTATE 42501)', async (_label, statement) => {
    expect(await codeIn(app, statement)).toBe('42501');
  });

  it.each([
    ...CENT_COLUMNS.flatMap((column): [string, string, string][] => [
      [column, '0', 'no error'],
      [column, String(PRICE_LIST_MAX_CENTS), 'no error'],
      [column, '-1', '23514'],
      [column, String(PRICE_LIST_MAX_CENTS + 1), '23514'],
      [column, 'null', '23502'],
    ]),
    ['commission_rate_bp', '0', 'no error'],
    ['commission_rate_bp', String(PRICE_LIST_MAX_COMMISSION_BP), 'no error'],
    ['commission_rate_bp', '-1', '23514'],
    ['commission_rate_bp', String(PRICE_LIST_MAX_COMMISSION_BP + 1), '23514'],
    ['commission_rate_bp', 'null', '23502'],
    // Nur Tage, die sich als YYYY-MM-DD lesen lassen: Eine andere Zeile machte die ganze Liste dauerhaft unlesbar.
    ['valid_from', `'0001-01-01'`, 'no error'],
    ['valid_from', `'9999-12-31'`, 'no error'],
    ['valid_from', `'0001-12-31 BC'`, '23514'],
    ['valid_from', `'10000-01-01'`, '23514'],
    ['valid_from', `'infinity'`, '23514'],
    ['valid_from', 'null', '23502'],
  ])('the database answers %s = %s with: %s', async (column, value, code) => {
    expect(await codeIn(operator, insertStatement({ [column]: value }))).toBe(code);
  });
});

describe('appendPriceListVersion', () => {
  it('returns the version with the id and time of the database', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      const wanted = terms('0050-02-28');
      const version = await append(tx, { terms: wanted, accountId });
      expect(StoredPriceListVersionSchema.parse(version)).toEqual(version);
      expect(version).toEqual({ ...wanted, id: version.id, created_at: version.created_at });
      const now = await tx.execute<{ at: string }>(
        sql`select to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at`,
      );
      expect(version.created_at).toBe(now.rows[0]?.at);
    });
  });

  // Jeder Wert in seine eigene Spalte: Ein Vertauschen zweier Module beim Schreiben und Lesen fiele sonst nicht auf.
  it('writes every module into its own column', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      const { id } = await append(tx, { terms: terms('0050-02-28'), accountId });
      const row = await tx.execute(
        sql`select setup_fee_cents, base_price_cents, kitchen_price_cents, kitchen_station_price_cents,
                   driver_price_cents, website_price_cents, phone_ai_price_cents, whatsapp_price_cents
              from operator_price_list_versions where id = ${id}`,
      );
      expect(row.rows).toEqual([
        {
          setup_fee_cents: 7777,
          base_price_cents: 1111,
          kitchen_price_cents: 2222,
          kitchen_station_price_cents: 0,
          driver_price_cents: 3333,
          website_price_cents: 4444,
          phone_ai_price_cents: 5555,
          whatsapp_price_cents: 6666,
        },
      ]);
    });
  });

  it('writes exactly one audit entry per version, with the acting account', async () => {
    await rolledBack(async (tx) => {
      const first = await newAccount(tx);
      const second = await newAccount(tx);
      await append(tx, { terms: terms('0050-01-01'), accountId: first });
      await append(tx, { terms: terms('0050-01-01'), accountId: second });
      await append(tx, { terms: terms('0050-01-02'), accountId: second });
      const entry = {
        action: 'operator.price_list_versioned',
        via: 'web',
        customer_tenant_id: null,
      };
      const audit = await tx.execute(
        sql`select account_id, action, via, customer_tenant_id from operator_audit_log
             where account_id in (${first}, ${second}) order by seq`,
      );
      expect(audit.rows).toEqual([
        { account_id: first, ...entry },
        { account_id: second, ...entry },
        { account_id: second, ...entry },
      ]);
    });
  });

  it('leaves no version when the audit entry fails on an unknown account (SQLSTATE 23503)', async () => {
    const day = farAwayDay();
    const before = await versionsOn(day);
    expect(
      await codeOf(() =>
        withOperator((tx) => append(tx, { terms: terms(day), accountId: randomUUID() })),
      ),
    ).toBe('23503');
    expect(await versionsOn(day)).toBe(before);
  });

  // Ein Aufrufer, der den Fehler schluckt und festschreibt, bekommt trotzdem nicht das eine ohne das andere.
  it('leaves no version when the caller swallows a refused audit entry and commits', async () => {
    const day = farAwayDay();
    const before = await versionsOn(day);
    const failures: unknown[] = [];
    await withOperator(async (tx) => {
      await append(tx, { terms: terms(day), accountId: 'kein-konto' }).catch((error: unknown) =>
        failures.push(error),
      );
    });
    expect(failures).toHaveLength(1);
    expect(await versionsOn(day)).toBe(before);
  });

  it('leaves no audit entry when the caller swallows refused terms and commits', async () => {
    const failures: unknown[] = [];
    const accountId = await withOperator(async (tx) => {
      const id = await newAccount(tx);
      const broken = terms(farAwayDay(), { setup_fee_cents: -1 });
      await append(tx, { terms: broken, accountId: id }).catch((error: unknown) =>
        failures.push(error),
      );
      return id;
    });
    expect(failures).toHaveLength(1);
    const audit = await withOperator((tx) =>
      tx.execute(sql`select 1 from operator_audit_log where account_id = ${accountId}`),
    );
    expect(audit.rows).toEqual([]);
  });
});

// Zwei offene Fenster: Das zweite, auf altem Stand gefüllt, nähme die Änderung des ersten sonst ohne ein Wort zurück.
describe('a version that is not the one seen last', () => {
  const audited = async (tx: OperatorTx, accountId: string) =>
    (await tx.execute(sql`select 1 from operator_audit_log where account_id = ${accountId}`)).rows
      .length;

  it('is a conflict and leaves neither a version nor an audit entry', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      const second = await newAccount(tx);
      const seen = await append(tx, { terms: terms('0050-01-01'), accountId });
      const between = await append(tx, { terms: terms('0050-02-01'), accountId });
      const before = await listPriceListVersions(tx);
      for (const expectedVersionId of [seen.id, null, randomUUID()]) {
        expect(
          await appendPriceListVersion(tx, {
            terms: terms('0050-01-01'),
            accountId: second,
            expectedVersionId,
          }),
        ).toEqual({ ok: false, error: 'conflict' });
      }
      expect(await listPriceListVersions(tx)).toEqual(before);
      expect(await audited(tx, second)).toBe(0);
      expect(await latestPriceListVersionId(tx)).toBe(between.id);
    });
  });

  // Dieselbe Transaktion, also derselbe Zeitpunkt; und die zuletzt angelegte hat nicht das späteste Datum.
  it('is decided by the order of creation, not by the day or the time', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      await append(tx, { terms: terms('0050-06-01'), accountId });
      const last = await append(tx, { terms: terms('0050-01-01'), accountId });
      expect(await latestPriceListVersionId(tx)).toBe(last.id);
    });
  });

  it('lets one of two windows win and answers the other with a conflict', async () => {
    const [first, second] = await withOperator(async (tx) => [
      await newAccount(tx),
      await newAccount(tx),
    ]);
    const expectedVersionId = await withOperator(latestPriceListVersionId);
    const day = farAwayDay();
    const results = await Promise.all(
      [first, second].map((accountId) =>
        withOperator((tx) =>
          appendPriceListVersion(tx, { terms: terms(day), accountId, expectedVersionId }),
        ),
      ),
    );
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, error: 'conflict' }]);
    expect(
      await withOperator(async (tx) => (await audited(tx, first)) + (await audited(tx, second))),
    ).toBe(1);
  });

  // Der unglücklichste Ablauf, erzwungen: Das erste hat geschrieben, aber noch nicht festgeschrieben.
  it('waits for a version that is being created and then says conflict', async () => {
    const migrator = await connectMigrator();
    try {
      const accountId = await withOperator(newAccount);
      const day = farAwayDay();
      const waiting = await withOperator(async (tx) => {
        const expectedVersionId = await latestPriceListVersionId(tx);
        await append(tx, { terms: terms(day), accountId });
        const pid = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        const other = withOperator((second) =>
          appendPriceListVersion(second, { terms: terms(day), accountId, expectedVersionId }),
        );
        // Scheitert das Warten unten, darf dieses Versprechen nicht unbehandelt bleiben.
        other.catch(() => undefined);
        await untilBlockedBy(migrator, pid.rows[0]?.pid ?? 0);
        return { other };
      });
      expect(await waiting.other).toEqual({ ok: false, error: 'conflict' });
      expect(await versionsOn(day)).toBe(1);
    } finally {
      await closeQuietly(migrator);
    }
  });
});

describe('findPriceListVersionOn', () => {
  it('finds nothing before the first version', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      await append(tx, { terms: terms('0001-01-02'), accountId });
      expect(await findPriceListVersionOn(tx, '0001-01-01')).toBeNull();
    });
  });

  it('changes exactly on the day a version becomes valid', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      // Bewusst nicht in der Reihenfolge der Tage angelegt: Es zählt „gültig ab“, nicht das Anlegen.
      const later = await append(tx, { terms: terms('0050-03-01'), accountId });
      const earlier = await append(tx, { terms: terms('0050-01-01'), accountId });
      expect(await findPriceListVersionOn(tx, '0050-01-01')).toEqual(earlier);
      expect(await findPriceListVersionOn(tx, '0050-02-28')).toEqual(earlier);
      expect(await findPriceListVersionOn(tx, '0050-03-01')).toEqual(later);
      expect(await findPriceListVersionOn(tx, '0050-03-02')).toEqual(later);
    });
  });

  it('takes the version created last when several start on the same day', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      await append(tx, { terms: terms('0050-01-01'), accountId });
      await append(tx, { terms: terms('0050-01-01'), accountId });
      const last = await append(tx, {
        terms: terms('0050-01-01', { setup_fee_cents: 8888 }),
        accountId,
      });
      // Dieselbe Transaktion, also derselbe Zeitpunkt: Nur die laufende Nummer entscheidet.
      expect(await findPriceListVersionOn(tx, '0050-01-01')).toEqual(last);
      expect(await findPriceListVersionOn(tx, '0050-06-01')).toEqual(last);
    });
  });

  it('refuses a date that is none', async () => {
    await expect(withOperator((tx) => findPriceListVersionOn(tx, '2026-02-30'))).rejects.toThrow();
  });
});

describe('listPriceListVersions', () => {
  it('lists the latest date first and, on the same day, the one created last first', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      const a = await append(tx, { terms: terms('0050-01-01'), accountId });
      const c = await append(tx, { terms: terms('0050-03-01'), accountId });
      const b = await append(tx, { terms: terms('0050-01-01'), accountId });
      const own = [a.id, b.id, c.id];
      const listed = await listPriceListVersions(tx);
      expect(listed.filter((version) => own.includes(version.id))).toEqual([c, b, a]);
    });
  });

  // Der Tag bleibt Text; über ein `Date` der Ortszeit verschöbe er sich je nach Zeitzone von Sitzung oder Rechner.
  it('reads the date unchanged in any time zone and date style of the session', async () => {
    await rolledBack(async (tx) => {
      const accountId = await newAccount(tx);
      const { id } = await append(tx, { terms: terms('0050-01-01'), accountId });
      for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
        await tx.execute(sql`select set_config('timezone', ${zone}, true),
                                    set_config('datestyle', 'German, DMY', true)`);
        const version = (await listPriceListVersions(tx)).find((v) => v.id === id);
        expect(version?.valid_from).toBe('0050-01-01');
        expect((await findPriceListVersionOn(tx, '0050-01-01'))?.id).toBe(id);
      }
    });
  });
});
