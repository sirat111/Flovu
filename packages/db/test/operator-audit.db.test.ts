import { randomUUID } from 'node:crypto';
import { pgError, sql } from '@fluvo/db';
import { appendOperatorAudit, withOperator } from '@fluvo/db/operator';
import {
  OPERATOR_AUDIT_ACTION_PATTERN,
  OperatorAuditActionSchema,
  type OperatorAuditAction,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { operatorAuditLog } from '../src/schema/index.js';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Das Protokoll des Betreiber-Bereichs ist nur anfügbar (ADR 0069 A). `fluvo_operator` darf darin nur die Spalte
// `action` einfügen; laufende Nummer und Zeitpunkt setzt die Datenbank (Migration 0053). `action` ist ein fester
// Name der Handlung, kein Freitext: Der Helfer und die Datenbank prüfen dasselbe Muster.

// Erfundener, gültiger Name je Fall: die UUID ohne Bindestriche, die das Muster nicht zulässt.
const probeAction = (): OperatorAuditAction =>
  OperatorAuditActionSchema.parse(`probe.${randomUUID().replaceAll('-', '')}`);

const INVALID_ACTIONS: ReadonlyArray<readonly [string, string]> = [
  ['a space', 'operator sign in'],
  ['an at sign', 'betreiber@example.invalid'],
  ['upper case letters', 'Operator.SignIn'],
  ['more than 64 characters', `probe.${'a'.repeat(59)}`],
];

async function auditRows(action: string): Promise<number> {
  const result = await withOperator((tx) =>
    tx.execute(sql`select count(*)::int as n from operator_audit_log where action = ${action}`),
  );
  return Number(result.rows[0]?.['n']);
}

describe('appendOperatorAudit', () => {
  it('appends one entry whose number and time come from the database', async () => {
    const action = probeAction();
    const before = await withOperator((tx) => tx.execute(sql`select now() as at`));
    await withOperator((tx) => appendOperatorAudit(tx, action));
    const result = await withOperator((tx) =>
      tx.execute(
        sql`select seq > 0 as numbered, occurred_at >= ${before.rows[0]?.['at']} as timed
              from operator_audit_log where action = ${action}`,
      ),
    );
    expect(result.rows).toEqual([{ numbered: true, timed: true }]);
  });

  // Der Typ lässt nur geprüfte Namen zu; hier wird er absichtlich umgangen, wie es ein Aufrufer mit einem Cast
  // könnte. Der Helfer prüft an der Grenze trotzdem und schreibt nichts.
  it.each(INVALID_ACTIONS)('refuses a name with %s and writes nothing', async (_label, value) => {
    // Absichtlich am Typ vorbei: belegt die Prüfung zur Laufzeit.
    const forged = value as OperatorAuditAction;
    await expect(withOperator((tx) => appendOperatorAudit(tx, forged))).rejects.toThrow();
    expect(await auditRows(value)).toBe(0);
  });

  // Gegenprobe: Der Insert des Query-Builders schreibt jede Spalte in die Zielliste (mit `default` für die nicht
  // gesetzten) und braucht dafür INSERT auf allen. Deshalb gibt es den Helfer.
  it('is needed because the query builder insert is refused (SQLSTATE 42501)', async () => {
    let code: string | undefined;
    try {
      await withOperator((tx) => tx.insert(operatorAuditLog).values({ action: probeAction() }));
    } catch (error) {
      code = pgError(error).code;
    }
    expect(code).toBe('42501');
  });
});

// Auch ohne den Helfer: Die Datenbank lehnt einen Namen außerhalb des Musters ab (CHECK, SQLSTATE 23514), selbst
// bei direktem SQL als `fluvo_operator`.
describe('operator_audit_log.action in the database', () => {
  let operator: DbClient;
  let migrator: DbClient;

  beforeAll(async () => {
    operator = await connectOperator();
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  it.each(INVALID_ACTIONS)('refuses a name with %s (SQLSTATE 23514)', async (_label, value) => {
    await expect(
      operator.query(`insert into operator_audit_log (action) values ($1)`, [value]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('accepts a name that matches the pattern', async () => {
    const action = probeAction();
    await operator.query(`insert into operator_audit_log (action) values ($1)`, [action]);
    expect(await auditRows(action)).toBe(1);
  });

  // Eine Definition des Musters: Der CHECK der Datenbank enthält genau das Muster des Schemas.
  it('checks the same pattern as the schema', async () => {
    const result = await migrator.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def
         from pg_constraint c
        where c.conrelid = 'public.operator_audit_log'::regclass and c.contype = 'c'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.def).toContain(`'${OPERATOR_AUDIT_ACTION_PATTERN.source}'`);
  });
});
