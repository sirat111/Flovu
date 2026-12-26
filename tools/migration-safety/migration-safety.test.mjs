import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEGACY_EXCEPTIONS } from './legacy-exceptions.mjs';
import {
  LAST_LEGACY_MIGRATION,
  MIN_REASON_LENGTH,
  RULES,
  checkMigrations,
  describeViolation,
  scanMigration,
} from './migration-safety.mjs';

const risks = (sql) => scanMigration(sql).map((f) => `${f.rule} ${f.target}`);
const NEW_FILE = '0900_example.sql';
const violationsOf = (sql, legacy = []) => checkMigrations([{ file: NEW_FILE, text: sql }], legacy);

describe('scanMigration: forms that can break the previous release', () => {
  it.each([
    ['DROP TABLE "orders";', 'drop-object orders'],
    ['drop table if exists public.orders cascade;', 'drop-object orders'],
    ['DROP VIEW order_totals;', 'drop-object order_totals'],
    ['DROP MATERIALIZED VIEW order_totals;', 'drop-object order_totals'],
    ['DROP TYPE order_status;', 'drop-object order_status'],
    ['DROP FUNCTION "public"."orders_fixed"();', 'drop-object orders_fixed'],
    ['DROP INDEX "orders_tenant_idx";', 'drop-object orders_tenant_idx'],
    ['DROP TRIGGER orders_fixed ON orders;', 'drop-object orders.orders_fixed'],
    ['DROP SCHEMA reporting;', 'drop-object reporting'],
    ['ALTER TABLE "orders" DROP COLUMN "note";', 'drop-column orders.note'],
    ['ALTER TABLE orders DROP note;', 'drop-column orders.note'],
    ['ALTER TABLE orders DROP COLUMN IF EXISTS note;', 'drop-column orders.note'],
    ['ALTER TABLE orders RENAME TO purchases;', 'rename orders'],
    ['ALTER TABLE orders RENAME COLUMN note TO remark;', 'rename orders.note'],
    ['ALTER TABLE orders RENAME note TO remark;', 'rename orders.note'],
    ['ALTER TABLE orders RENAME CONSTRAINT a_ck TO b_ck;', 'rename orders.a_ck'],
    ['ALTER TABLE orders SET SCHEMA archive;', 'rename orders'],
    ['ALTER TYPE order_status RENAME TO order_state;', 'rename order_status'],
    ["ALTER TYPE order_status RENAME VALUE 'new' TO 'fresh';", 'rename order_status'],
    ['ALTER FUNCTION orders_fixed() RENAME TO orders_frozen;', 'rename orders_fixed'],
    ['ALTER VIEW order_totals RENAME TO totals;', 'rename order_totals'],
    ['ALTER INDEX orders_uq RENAME TO orders_unique;', 'rename orders_uq'],
    ['ALTER TABLE orders ALTER COLUMN total TYPE bigint;', 'column-type orders.total'],
    [
      'ALTER TABLE orders ALTER total SET DATA TYPE bigint USING total::bigint;',
      'column-type orders.total',
    ],
    ['ALTER TABLE orders ADD COLUMN via text NOT NULL;', 'required-column orders.via'],
    ['ALTER TABLE orders ADD via text NOT NULL;', 'required-column orders.via'],
    [
      'ALTER TABLE orders ADD COLUMN IF NOT EXISTS via text NOT NULL;',
      'required-column orders.via',
    ],
    ['ALTER TABLE orders ADD COLUMN via text PRIMARY KEY;', 'required-column orders.via'],
    ['ALTER TABLE orders ADD COLUMN via text NOT NULL DEFAULT NULL;', 'required-column orders.via'],
    [
      'ALTER TABLE orders ADD COLUMN via text DEFAULT null::text NOT NULL;',
      'required-column orders.via',
    ],
    [
      'ALTER TABLE orders ADD COLUMN via text NOT NULL DEFAULT (NULL);',
      'required-column orders.via',
    ],
    [
      'ALTER TABLE orders ADD COLUMN via text NOT NULL DEFAULT CAST(NULL AS text);',
      'required-column orders.via',
    ],
    [
      'ALTER TABLE orders ADD COLUMN via text NOT NULL DEFAULT nullif(1, 1)::text;',
      'required-column orders.via',
    ],
    [
      'ALTER TABLE orders ADD COLUMN code text UNIQUE NULLS NOT DISTINCT;',
      'new-constraint orders.code',
    ],
    ['ALTER TABLE orders ALTER COLUMN note SET NOT NULL;', 'set-not-null orders.note'],
    ['ALTER TABLE orders ALTER COLUMN note DROP DEFAULT;', 'drop-default orders.note'],
    [
      'ALTER TABLE orders ADD CONSTRAINT orders_total_ck CHECK (total >= 0);',
      'new-constraint orders.orders_total_ck',
    ],
    [
      'ALTER TABLE orders ADD CONSTRAINT orders_total_ck CHECK (total >= 0) NOT VALID;',
      'new-constraint orders.orders_total_ck',
    ],
    ['ALTER TABLE orders ADD CHECK (total >= 0);', 'new-constraint orders.(check)'],
    ['ALTER TABLE orders ADD NOT NULL note;', 'new-constraint orders.(not)'],
    ['ALTER TABLE orders ADD CONSTRAINT note_nn NOT NULL note;', 'new-constraint orders.note_nn'],
    [
      'ALTER TABLE orders ADD COLUMN via text CHECK (via IS NOT NULL);',
      'new-constraint orders.via',
    ],
    [
      'CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ begin alter table orders drop column note; end $$;',
      'drop-column orders.note',
    ],
    ['CREATE PROCEDURE p() LANGUAGE sql AS $$ DROP TABLE orders $$;', 'drop-object orders'],
    [
      'ALTER TABLE orders ADD CONSTRAINT orders_no_key UNIQUE (tenant_id, no);',
      'new-constraint orders.orders_no_key',
    ],
    [
      'ALTER TABLE orders ADD CONSTRAINT orders_pk PRIMARY KEY (id);',
      'new-constraint orders.orders_pk',
    ],
    [
      'ALTER TABLE orders ADD CONSTRAINT orders_shift_fk FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id);',
      'new-constraint orders.orders_shift_fk',
    ],
    [
      'ALTER TABLE orders ADD CONSTRAINT orders_slot_ex EXCLUDE USING gist (slot WITH &&);',
      'new-constraint orders.orders_slot_ex',
    ],
    [
      'CREATE UNIQUE INDEX orders_no_uq ON orders (tenant_id, no);',
      'new-constraint orders.orders_no_uq',
    ],
    [
      'ALTER TABLE orders DROP CONSTRAINT orders_total_ck;',
      'drop-constraint orders.orders_total_ck',
    ],
    ['REVOKE UPDATE ON "orders" FROM "fluvo_app";', 'revoke orders'],
    ['REVOKE ALL ON ALL TABLES IN SCHEMA public FROM fluvo_operator;', 'revoke (schema public)'],
    ['REVOKE USAGE ON SCHEMA drizzle FROM fluvo_app;', 'revoke (schema drizzle)'],
    ['REVOKE EXECUTE ON FUNCTION orders_fixed() FROM PUBLIC;', 'revoke orders_fixed'],
    [
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM fluvo_app;',
      'revoke (default privileges)',
    ],
    ['DROP POLICY tenant_isolation ON orders;', 'rls-stricter orders.tenant_isolation'],
    [
      'ALTER POLICY tenant_isolation ON orders USING (false);',
      'rls-stricter orders.tenant_isolation',
    ],
    [
      'CREATE POLICY only_open ON orders AS RESTRICTIVE USING (status <> $s$closed$s$);',
      'rls-stricter orders.only_open',
    ],
    ['ALTER TABLE orders ENABLE ROW LEVEL SECURITY;', 'rls-stricter orders'],
    ['ALTER TABLE orders FORCE ROW LEVEL SECURITY;', 'rls-stricter orders'],
    [
      'CREATE OR REPLACE FUNCTION orders_fixed() RETURNS trigger AS $$ begin return new; end $$;',
      'replace orders_fixed',
    ],
    ['CREATE OR REPLACE VIEW order_totals AS SELECT 1;', 'replace order_totals'],
    [
      'CREATE TRIGGER orders_fixed BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION orders_fixed();',
      'new-trigger orders.orders_fixed',
    ],
    ['ALTER TABLE orders OWNER TO fluvo_app;', 'unknown alter table orders owner'],
    [
      'ALTER TABLE orders ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY;',
      'unknown alter table orders alter column',
    ],
    ['CREATE RULE protect AS ON DELETE TO orders DO INSTEAD NOTHING;', 'unknown create rule'],
    ['ALTER SEQUENCE orders_no_seq MAXVALUE 10;', 'unknown alter sequence'],
  ])('reports %s', (sql, expected) => {
    expect(risks(sql)).toEqual([expected]);
  });

  it('reports every dangerous action of one ALTER TABLE', () => {
    const sql =
      'ALTER TABLE orders\n  ADD COLUMN via text NOT NULL,\n  DROP COLUMN note,\n  ADD COLUMN extra numeric(10, 2);';
    expect(scanMigration(sql)).toMatchObject([
      { line: 1, rule: 'required-column', target: 'orders.via' },
      { line: 1, rule: 'drop-column', target: 'orders.note' },
    ]);
  });

  it('reports each statement of a file with its own line', () => {
    const sql =
      'CREATE TABLE a (id uuid);\n\n-- Kommentar\nDROP TABLE b;\nalter table c\n  drop column d;';
    expect(scanMigration(sql)).toMatchObject([
      { line: 4, rule: 'drop-object', target: 'b' },
      { line: 5, rule: 'drop-column', target: 'c.d' },
    ]);
  });

  it('reads statements inside a DO block', () => {
    const sql =
      'DO $do$\nBEGIN\n  IF EXISTS (SELECT 1 FROM orders) THEN\n    ALTER TABLE orders DROP COLUMN note;\n  END IF;\nEND $do$;';
    expect(scanMigration(sql)).toMatchObject([
      { line: 4, rule: 'drop-column', target: 'orders.note' },
    ]);
  });

  it('reads a fixed statement that a DO block runs with EXECUTE', () => {
    const sql = "DO $$ BEGIN EXECUTE 'DROP TABLE orders'; END $$;";
    expect(risks(sql)).toEqual(['drop-object orders']);
  });

  it('reports assembled SQL in a DO block as unreadable', () => {
    const sql =
      "DO $$ BEGIN EXECUTE 'DROP TABLE ' || quote_ident(t); EXECUTE format('ALTER TABLE %I DROP COLUMN x', t); END $$;";
    expect(risks(sql)).toEqual(['dynamic-sql (execute)', 'dynamic-sql (execute)']);
  });

  it('treats a required column that is filled and then tightened as required', () => {
    const sql =
      "ALTER TABLE orders ADD COLUMN via text;\nUPDATE orders SET via = 'web';\nALTER TABLE orders ALTER COLUMN via SET NOT NULL;";
    expect(risks(sql)).toEqual(['set-not-null orders.via']);
  });

  it('treats a default that is removed in the same migration as missing', () => {
    const sql =
      "ALTER TABLE orders ADD COLUMN via text DEFAULT 'web' NOT NULL;\nALTER TABLE orders ALTER COLUMN via DROP DEFAULT;";
    expect(risks(sql)).toEqual(['drop-default orders.via']);
  });

  it('does not take ADD COLUMN IF NOT EXISTS as proof that a column is new', () => {
    expect(
      risks(
        'ALTER TABLE orders ADD COLUMN IF NOT EXISTS note text;\nALTER TABLE orders DROP COLUMN note;',
      ),
    ).toEqual(['drop-column orders.note']);
    expect(
      risks(
        'ALTER TABLE orders ADD COLUMN IF NOT EXISTS code text;\nALTER TABLE orders ADD CONSTRAINT c UNIQUE (code);',
      ),
    ).toEqual(['new-constraint orders.c']);
  });

  it('does not take CREATE TABLE IF NOT EXISTS as proof that a table is new', () => {
    expect(risks('CREATE TABLE IF NOT EXISTS orders (id uuid);\nDROP TABLE orders;')).toEqual([
      'drop-object orders',
    ]);
  });

  it('does not let a temporary table stand in for the real one', () => {
    const sql =
      'CREATE TEMP TABLE orders (id uuid);\nDROP TABLE orders;\nDROP TABLE orders;\nDROP TABLE public.orders;';
    expect(scanMigration(sql)).toMatchObject([
      { line: 3, rule: 'drop-object' },
      { line: 4, rule: 'drop-object' },
    ]);
    expect(
      risks('CREATE TEMP TABLE orders (id uuid);\nALTER TABLE public.orders DROP COLUMN note;'),
    ).toEqual(['drop-column orders.note']);
  });

  it('keeps a table in another schema apart from the one in public', () => {
    expect(risks('CREATE TABLE archive.orders (id uuid);\nDROP TABLE orders;')).toEqual([
      'drop-object orders',
    ]);
  });

  it('reports a unique rule over a new column that has a default', () => {
    const sql =
      "ALTER TABLE orders ADD COLUMN code text DEFAULT 'x';\nCREATE UNIQUE INDEX orders_code_uq ON orders (code);";
    expect(risks(sql)).toEqual(['new-constraint orders.orders_code_uq']);
    expect(risks("ALTER TABLE orders ADD COLUMN code text DEFAULT 'x' UNIQUE;")).toEqual([
      'new-constraint orders.code',
    ]);
  });

  it('reports a unique rule that counts empty values as equal', () => {
    const sql =
      'ALTER TABLE orders ADD COLUMN code text;\nALTER TABLE orders ADD CONSTRAINT orders_code_key UNIQUE NULLS NOT DISTINCT (code);';
    expect(risks(sql)).toEqual(['new-constraint orders.orders_code_key']);
  });

  it('reports a foreign key over a new column when every part must match', () => {
    const sql =
      'ALTER TABLE orders ADD COLUMN shift_id uuid;\nALTER TABLE orders ADD CONSTRAINT o_fk FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id) MATCH FULL;';
    expect(risks(sql)).toEqual(['new-constraint orders.o_fk']);
  });

  it('reports FORCE again only when the same migration lifted it before', () => {
    const lifted =
      'ALTER TABLE orders NO FORCE ROW LEVEL SECURITY;\nUPDATE orders SET note = null;\nALTER TABLE orders FORCE ROW LEVEL SECURITY;';
    expect(risks(lifted)).toEqual([]);
    expect(risks(`${lifted}\nALTER TABLE shifts FORCE ROW LEVEL SECURITY;`)).toEqual([
      'rls-stricter shifts',
    ]);
  });
});

describe('scanMigration: forms that only add', () => {
  it.each([
    [
      'a new table with its own rules',
      'CREATE TABLE "notes" ("id" uuid PRIMARY KEY NOT NULL, "tenant_id" uuid NOT NULL, "body" text NOT NULL, CONSTRAINT "notes_body_ck" CHECK (body <> \'\'));\nALTER TABLE "notes" ADD CONSTRAINT "notes_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") NOT VALID;\nCREATE UNIQUE INDEX "notes_uq" ON "notes" USING btree ("tenant_id","body");\nALTER TABLE "notes" ENABLE ROW LEVEL SECURITY;\nALTER TABLE "notes" FORCE ROW LEVEL SECURITY;\nCREATE POLICY "tenant_isolation" ON "notes" USING (true) WITH CHECK (true);\nREVOKE ALL ON "notes" FROM PUBLIC, "fluvo_app";\nGRANT SELECT, INSERT ON "notes" TO "fluvo_app";\nALTER TABLE "notes" ADD COLUMN "kind" text NOT NULL;\nALTER TABLE "notes" DROP COLUMN "kind";',
    ],
    ['a new optional column', 'ALTER TABLE orders ADD COLUMN note text;'],
    [
      'a new optional column with its own value rule',
      'ALTER TABLE orders ADD COLUMN n integer CHECK (n > 0) REFERENCES shifts (n);',
    ],
    [
      'a new required column with a default',
      "ALTER TABLE orders ADD COLUMN via text DEFAULT 'web' NOT NULL;",
    ],
    [
      'a new required column with a default written after NOT NULL',
      'ALTER TABLE orders ADD COLUMN n integer NOT NULL DEFAULT 0;',
    ],
    [
      'a new required column with a negative, a logical and a computed default',
      "ALTER TABLE orders ADD COLUMN a integer NOT NULL DEFAULT -1, ADD COLUMN b boolean DEFAULT false NOT NULL, ADD COLUMN c timestamptz DEFAULT now() NOT NULL, ADD COLUMN d uuid DEFAULT gen_random_uuid() NOT NULL, ADD COLUMN e text[] DEFAULT '{}'::text[] NOT NULL;",
    ],
    [
      'a new required column whose default is one of the allowed values',
      "ALTER TABLE orders ADD COLUMN kind text DEFAULT 'order' NOT NULL;\nALTER TABLE orders ADD CONSTRAINT c CHECK (kind in ('order', 'other'));",
    ],
    ['a new counter column', 'ALTER TABLE orders ADD COLUMN seq bigserial NOT NULL;'],
    [
      'a new computed column',
      'ALTER TABLE orders ADD COLUMN gross integer GENERATED ALWAYS AS (net + tax) STORED NOT NULL;',
    ],
    ['a new plain index', 'CREATE INDEX orders_idx ON orders USING btree (tenant_id, created_at);'],
    ['a column that becomes optional', 'ALTER TABLE orders ALTER COLUMN note DROP NOT NULL;'],
    ['a new default', "ALTER TABLE orders ALTER COLUMN note SET DEFAULT '';"],
    ['a new grant', 'GRANT UPDATE ("note") ON "orders" TO "fluvo_app";'],
    [
      'a new permissive policy',
      'CREATE POLICY operator_read ON orders FOR SELECT TO fluvo_operator USING (true);',
    ],
    [
      'a new function and its trigger on a new table',
      'CREATE TABLE notes (id uuid);\nCREATE FUNCTION notes_fixed() RETURNS trigger LANGUAGE plpgsql AS $$ begin new.body := btrim(new.body); return new; end $$;\nREVOKE ALL ON FUNCTION notes_fixed() FROM PUBLIC;\nCREATE TRIGGER notes_fixed BEFORE UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION notes_fixed();',
    ],
    [
      'a new type and a new value',
      "CREATE TYPE mood AS ENUM ('ok');\nALTER TYPE order_status ADD VALUE 'late';",
    ],
    [
      'a unique rule that needs a new optional column',
      'ALTER TABLE orders ADD COLUMN code text;\nALTER TABLE orders ADD CONSTRAINT orders_code_key UNIQUE (tenant_id, code);\nCREATE UNIQUE INDEX orders_code_uq ON orders USING btree (tenant_id, code) WHERE code IS NOT NULL;',
    ],
    [
      'a foreign key that needs a new optional column',
      'ALTER TABLE orders ADD COLUMN shift_id uuid;\nALTER TABLE orders ADD CONSTRAINT o_fk FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id);',
    ],
    [
      'a helper that the migration creates and removes itself',
      'CREATE TABLE scratch (id uuid);\nCREATE FUNCTION scratch_fill() RETURNS void LANGUAGE sql AS $$ select 1 $$;\nCREATE INDEX scratch_idx ON scratch (id);\nDROP INDEX scratch_idx;\nDROP FUNCTION scratch_fill();\nDROP TABLE scratch;',
    ],
    [
      'data statements and housekeeping',
      "LOCK TABLE orders IN ACCESS EXCLUSIVE MODE;\nUPDATE orders SET note = 'drop table x' WHERE note IS NULL;\nINSERT INTO settings (k) VALUES ('a;b');\nDELETE FROM scratch;\nCOMMENT ON TABLE orders IS 'DROP COLUMN';\nALTER TABLE orders VALIDATE CONSTRAINT orders_fk;\nSELECT 1;\nSET LOCAL lock_timeout = '5s';",
    ],
    [
      'a DO block that only checks',
      "DO $$\nDECLARE n integer;\nBEGIN\n  SELECT count(*) INTO n FROM orders;\n  IF n > 0 THEN RAISE EXCEPTION 'Zeilen vorhanden; DROP TABLE orders waere falsch'; END IF;\nEND $$;",
    ],
  ])('accepts %s', (_name, sql) => {
    expect(scanMigration(sql)).toEqual([]);
  });
});

describe('scanMigration: rules that an earlier migration defined', () => {
  const earlier =
    "CREATE TABLE logs (id uuid, kind text, n integer, CONSTRAINT logs_kind_ck CHECK (kind in ('a', 'b')), CONSTRAINT logs_n_ck CHECK (n >= 0), CONSTRAINT logs_kind_key UNIQUE (kind), CONSTRAINT logs_fk FOREIGN KEY (n) REFERENCES other (n));\nALTER TABLE logs ADD CONSTRAINT logs_one_ck CHECK (kind = 'a');\nCREATE INDEX logs_idx ON logs (kind);\nCREATE UNIQUE INDEX logs_uq ON logs (n);";
  const after = (sql) => {
    const known = new Map();
    scanMigration(earlier, known);
    return scanMigration(sql, known).map((f) => `${f.rule} ${f.target}`);
  };

  it.each([
    ['removes a CHECK', 'ALTER TABLE logs DROP CONSTRAINT logs_n_ck;'],
    ['removes a foreign key', 'ALTER TABLE "public"."logs" DROP CONSTRAINT "logs_fk";'],
    [
      'rebuilds a plain index',
      'DROP INDEX "logs_idx";\nCREATE INDEX "logs_idx" ON logs (kind) WHERE n > 0;',
    ],
    [
      'replaces a list of values by a longer one',
      "ALTER TABLE logs DROP CONSTRAINT logs_kind_ck;\nALTER TABLE logs ADD CONSTRAINT logs_kind_ck CHECK (kind in ('b', 'a', 'c'));",
    ],
    [
      'replaces one value by a list that contains it',
      "ALTER TABLE logs DROP CONSTRAINT logs_one_ck, ADD CONSTRAINT logs_one_ck CHECK ((kind IN ('a', 'z')));",
    ],
  ])('accepts a migration that %s', (_name, sql) => {
    expect(after(sql)).toEqual([]);
  });

  it.each([
    [
      'removes a unique rule',
      'ALTER TABLE logs DROP CONSTRAINT logs_kind_key;',
      ['drop-constraint logs.logs_kind_key'],
    ],
    ['removes a unique index', 'DROP INDEX logs_uq;', ['drop-object logs_uq']],
    [
      'removes a plain index twice',
      'DROP INDEX logs_idx;\nDROP INDEX logs_idx;',
      ['drop-object logs_idx'],
    ],
    [
      'removes a rule it does not know',
      'ALTER TABLE logs DROP CONSTRAINT logs_x;',
      ['drop-constraint logs.logs_x'],
    ],
    [
      'replaces a list by a shorter one',
      "ALTER TABLE logs DROP CONSTRAINT logs_kind_ck;\nALTER TABLE logs ADD CONSTRAINT logs_kind_ck CHECK (kind in ('a'));",
      ['new-constraint logs.logs_kind_ck'],
    ],
    [
      'replaces a list by one with other values',
      "ALTER TABLE logs DROP CONSTRAINT logs_kind_ck;\nALTER TABLE logs ADD CONSTRAINT logs_kind_ck CHECK (kind in ('a', 'c'));",
      ['new-constraint logs.logs_kind_ck'],
    ],
    [
      'replaces a list by a list for another column',
      "ALTER TABLE logs DROP CONSTRAINT logs_kind_ck;\nALTER TABLE logs ADD CONSTRAINT logs_kind_ck CHECK (id in ('a', 'b', 'c'));",
      ['new-constraint logs.logs_kind_ck'],
    ],
    [
      'replaces a list by a negated longer list',
      "ALTER TABLE logs DROP CONSTRAINT logs_kind_ck;\nALTER TABLE logs ADD CONSTRAINT logs_kind_ck CHECK (kind not in ('a', 'b', 'c'));",
      ['new-constraint logs.logs_kind_ck'],
    ],
    [
      'replaces a list by a longer list with a further condition',
      "ALTER TABLE logs DROP CONSTRAINT logs_kind_ck;\nALTER TABLE logs ADD CONSTRAINT logs_kind_ck CHECK (kind in ('a', 'b', 'c') and n > 0);",
      ['new-constraint logs.logs_kind_ck'],
    ],
    [
      'replaces a comparison by a stricter one',
      'ALTER TABLE logs DROP CONSTRAINT logs_n_ck;\nALTER TABLE logs ADD CONSTRAINT logs_n_ck CHECK (n >= 5);',
      ['new-constraint logs.logs_n_ck'],
    ],
    [
      'adds a longer list under a name whose old rule it did not remove',
      "ALTER TABLE logs ADD CONSTRAINT logs_kind2_ck CHECK (kind in ('a', 'b', 'c'));",
      ['new-constraint logs.logs_kind2_ck'],
    ],
    [
      'takes the old rule from another table',
      "CREATE TABLE notes (kind text, CONSTRAINT logs_kind_ck CHECK (kind in ('a')));\nALTER TABLE notes DROP CONSTRAINT logs_kind_ck;\nALTER TABLE logs ADD CONSTRAINT logs_kind_ck CHECK (kind in ('a', 'b', 'c'));",
      ['new-constraint logs.logs_kind_ck'],
    ],
  ])('reports a migration that %s', (_name, sql, expected) => {
    expect(after(sql)).toEqual(expected);
  });

  it('carries the rules from one migration to the next in checkMigrations', () => {
    const files = [
      { file: '0001_a.sql', text: earlier },
      { file: '0002_b.sql', text: 'ALTER TABLE logs DROP CONSTRAINT logs_n_ck;' },
      { file: '0003_c.sql', text: 'ALTER TABLE logs DROP CONSTRAINT logs_n_ck;' },
    ];
    expect(checkMigrations(files, [])).toMatchObject([
      { kind: 'risk', file: '0003_c.sql', rule: 'drop-constraint' },
    ]);
  });
});

describe('scanMigration: a CHECK that only reads new optional columns', () => {
  const add = 'ALTER TABLE orders ADD COLUMN code text, ADD COLUMN n integer;\n';

  it.each([
    ['a list of values', "ALTER TABLE orders ADD CONSTRAINT c CHECK (code in ('a', 'b'));"],
    [
      'a pattern and a length',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK ("code" ~ \'^[a-z]+$\' and char_length(code) <= 40);',
    ],
    [
      'a comparison of two new columns',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (n >= 0 and n <= char_length(code));',
    ],
    [
      'any condition that an empty new column switches off',
      "ALTER TABLE orders ADD CONSTRAINT c CHECK (code is null or my_rule(code, total) and status = 'x');",
    ],
    [
      'the same with brackets and the empty test last',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK ((total > 0 OR ("code" IS NULL)));',
    ],
  ])('accepts %s', (_name, sql) => {
    expect(risks(add + sql)).toEqual([]);
  });

  it.each([
    ['requires a value', 'ALTER TABLE orders ADD CONSTRAINT c CHECK (code is not null);'],
    [
      'is switched off only by a filled column',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (code is not null or total > 0);',
    ],
    [
      'is switched off by an empty old column',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (total is null or total > 0);',
    ],
    [
      'needs the empty test and more',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (code is null and total > 0);',
    ],
    [
      'has a condition beside the switch',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK ((code is null or total > 0) and total < 9);',
    ],
    [
      'ties the new column to an old one',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (n <= total);',
    ],
    [
      'replaces an empty value',
      "ALTER TABLE orders ADD CONSTRAINT c CHECK (coalesce(code, '') <> '');",
    ],
    [
      'counts empty values',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (num_nonnulls(code, n) = 1);',
    ],
    [
      'uses a function the check does not know',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (my_rule(code));',
    ],
    [
      'branches',
      'ALTER TABLE orders ADD CONSTRAINT c CHECK (case when n > 0 then true else false end);',
    ],
    ['is constantly false', 'ALTER TABLE orders ADD CONSTRAINT c CHECK (n > 0 and false);'],
    ['reads no column at all', 'ALTER TABLE orders ADD CONSTRAINT c CHECK (1 = 2);'],
  ])('reports a CHECK that %s', (_name, sql) => {
    expect(risks(add + sql)).toEqual(['new-constraint orders.c']);
  });

  it('reports a list of values that does not contain the default of the new column', () => {
    const add = "ALTER TABLE orders ADD COLUMN kind text DEFAULT 'order' NOT NULL;\n";
    expect(risks(`${add}ALTER TABLE orders ADD CONSTRAINT c CHECK (kind in ('other'));`)).toEqual([
      'new-constraint orders.c',
    ]);
    expect(
      risks(`${add}ALTER TABLE orders ADD CONSTRAINT c CHECK (kind in ('order') and total > 0);`),
    ).toEqual(['new-constraint orders.c']);
    const joined = "ALTER TABLE orders ADD COLUMN kind text DEFAULT 'or' || 'der' NOT NULL;\n";
    expect(risks(`${joined}ALTER TABLE orders ADD CONSTRAINT c CHECK (kind in ('or'));`)).toEqual([
      'required-column orders.kind',
      'new-constraint orders.c',
    ]);
  });

  it('reports the CHECK when the new column has a default or is required', () => {
    const sql =
      "ALTER TABLE orders ADD COLUMN code text DEFAULT 'zz';\nALTER TABLE orders ADD CONSTRAINT c CHECK (code in ('a'));";
    expect(risks(sql)).toEqual(['new-constraint orders.c']);
  });
});

describe('scanMigration: dangerous text that is not a statement', () => {
  it.each([
    ['a line comment', '-- DROP TABLE orders;\nSELECT 1;'],
    ['a comment after a statement', 'SELECT 1; -- ALTER TABLE orders DROP COLUMN note;'],
    ['a block comment', '/* DROP TABLE orders; */ SELECT 1;'],
    ['a nested block comment', '/* a /* b */ DROP TABLE orders; */ SELECT 1;'],
    ['a string', "INSERT INTO log (t) VALUES ('x; DROP TABLE orders; --');"],
    ['a string with a doubled quote', "INSERT INTO log (t) VALUES ('it''s; DROP TABLE orders;');"],
    ['an escape string', "INSERT INTO log (t) VALUES (E'it\\'s; DROP TABLE orders;');"],
    ['a dollar-quoted string', 'INSERT INTO log (t) VALUES ($txt$; DROP TABLE orders; $$ $txt$);'],
    ['a quoted name', 'CREATE TABLE "x; DROP TABLE orders; --" (id uuid);'],
    [
      'a column that is called like a keyword',
      'ALTER TABLE orders ADD COLUMN "drop" text;\nCREATE INDEX "rename" ON orders ("drop");',
    ],
    [
      'a string in the body of a new function',
      "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ begin raise notice 'drop table orders;'; end $$;",
    ],
  ])('ignores it in %s', (_name, sql) => {
    expect(scanMigration(sql)).toEqual([]);
  });

  it('still finds the statement after a comment, a string and a dollar string', () => {
    const sql = "/* eins */ SELECT 'a;b', $$c;d$$; -- zwei\nDrOp TaBlE Orders;";
    expect(scanMigration(sql)).toMatchObject([{ line: 2, rule: 'drop-object', target: 'orders' }]);
  });

  it('folds unquoted names to lower case and keeps quoted ones', () => {
    expect(risks('CREATE TABLE Notes (id uuid);\nDROP TABLE NOTES;\nDROP TABLE "Notes";')).toEqual([
      'drop-object Notes',
    ]);
  });

  it('does not end a statement at the breakpoint marker of the migration tool', () => {
    const sql =
      'ALTER TABLE orders ADD COLUMN a text;--> statement-breakpoint\nALTER TABLE orders DROP COLUMN b;';
    expect(scanMigration(sql)).toMatchObject([{ line: 2, target: 'orders.b' }]);
  });
});

describe('checkMigrations: exceptions', () => {
  const reason = 'Die Tabelle ist auf dem Server leer und wird von keiner Fassung beschrieben.';

  it('reports a risk without an exception', () => {
    expect(violationsOf('ALTER TABLE orders DROP COLUMN note;')).toMatchObject([
      { kind: 'risk', file: NEW_FILE, line: 1, rule: 'drop-column', target: 'orders.note' },
    ]);
  });

  it('accepts a risk with a reason in the comment right before the statement', () => {
    const sql = `-- Vorspann\n-- rueckroll-ausnahme drop-column: ${reason}\nALTER TABLE orders DROP COLUMN note;`;
    expect(violationsOf(sql)).toEqual([]);
  });

  it('accepts a reason before a DO block for the statements inside it', () => {
    const sql = `-- rueckroll-ausnahme drop-column: ${reason}\nDO $$ BEGIN ALTER TABLE orders DROP COLUMN note; END $$;`;
    expect(violationsOf(sql)).toEqual([]);
  });

  it.each([
    ['no reason', '-- rueckroll-ausnahme drop-column:'],
    ['a blank reason', '-- rueckroll-ausnahme drop-column:      '],
    ['a reason that is too short', '-- rueckroll-ausnahme drop-column: ist halt so'],
    ['a reason without words', '-- rueckroll-ausnahme drop-column: ......................'],
  ])('rejects an exception with %s', (_name, marker) => {
    expect(violationsOf(`${marker}\nALTER TABLE orders DROP COLUMN note;`)).toMatchObject([
      { kind: 'weak-reason', line: 2, rule: 'drop-column' },
    ]);
  });

  it('does not accept a reason for another rule', () => {
    const sql = `-- rueckroll-ausnahme rename: ${reason}\nALTER TABLE orders DROP COLUMN note;`;
    expect(violationsOf(sql).map((v) => v.kind)).toEqual(['risk', 'unused-marker']);
  });

  it('does not accept a reason that stands before another statement', () => {
    const sql = `-- rueckroll-ausnahme drop-column: ${reason}\nSELECT 1;\nALTER TABLE orders DROP COLUMN note;`;
    expect(violationsOf(sql).map((v) => v.kind)).toEqual(['unused-marker', 'risk']);
  });

  it('does not accept a reason that is written inside a string', () => {
    const sql = `SELECT '\n-- rueckroll-ausnahme drop-column: ${reason}\n'; ALTER TABLE orders DROP COLUMN note;`;
    expect(violationsOf(sql).map((v) => v.kind)).toEqual(['risk']);
  });

  it('reports a marker that names no known rule', () => {
    const sql = `-- rueckroll-ausnahme drop-colum: ${reason}\nALTER TABLE orders DROP COLUMN note;`;
    expect(violationsOf(sql).map((v) => v.kind)).toEqual(['risk', 'unused-marker']);
  });

  it('accepts an old migration through the list, with a reason per entry', () => {
    const files = [{ file: '0057_old.sql', text: 'ALTER TABLE orders DROP COLUMN note;' }];
    const entry = { file: '0057_old.sql', rule: 'drop-column', target: 'orders.note', reason };
    expect(checkMigrations(files, [entry])).toEqual([]);
    expect(checkMigrations(files, [{ ...entry, reason: ' ' }])).toMatchObject([
      { kind: 'weak-reason' },
    ]);
    expect(
      checkMigrations(files, [{ ...entry, target: 'orders.other' }]).map((v) => v.kind),
    ).toEqual(['risk', 'stale-exception']);
  });

  it('reports a list entry that no longer matches anything', () => {
    const entry = { file: '0001_gone.sql', rule: 'drop-column', target: 'orders.note', reason };
    expect(checkMigrations([], [entry])).toMatchObject([
      { kind: 'stale-exception', file: '0001_gone.sql' },
    ]);
  });

  it('refuses the list for a migration newer than the last old one', () => {
    const file = `${String(LAST_LEGACY_MIGRATION + 1).padStart(4, '0')}_new.sql`;
    const files = [{ file, text: 'ALTER TABLE orders DROP COLUMN note;' }];
    const entry = { file, rule: 'drop-column', target: 'orders.note', reason };
    expect(checkMigrations(files, [entry]).map((v) => v.kind)).toEqual(['risk', 'late-exception']);
  });

  it('requires at least twenty characters of reason', () => {
    expect(MIN_REASON_LENGTH).toBeGreaterThanOrEqual(20);
  });
});

describe('describeViolation', () => {
  it('names file, line, object, danger, the safe way in two releases and the exception', () => {
    const [violation] = violationsOf('\nALTER TABLE orders ADD COLUMN via text NOT NULL;');
    const text = describeViolation(violation);
    expect(text).toContain(`packages/db/migrations/${NEW_FILE}:2`);
    expect(text).toContain('orders.via');
    expect(text).toContain('vorige Fassung');
    expect(text).toMatch(/Erste Auslieferung.*Zweite Auslieferung/s);
    expect(text).toContain('-- rueckroll-ausnahme required-column: <Begründung>');
  });

  it('has an explanation and a safe way for every rule', () => {
    for (const [id, rule] of Object.entries(RULES)) {
      expect(rule.title, id).toMatch(/\S/);
      expect(rule.why, id).toMatch(/\S/);
      expect(rule.safe, id).toMatch(/Erste Auslieferung.*Zweite Auslieferung/s);
    }
    expect(Object.keys(RULES).length).toBeGreaterThan(10);
  });
});

describe('the migrations of the repository', () => {
  const dir = fileURLToPath(new URL('../../packages/db/migrations/', import.meta.url));
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((file) => ({ file, text: readFileSync(`${dir}${file}`, 'utf8') }));

  it('finds them', () => {
    expect(files.length).toBeGreaterThanOrEqual(74);
  });

  it('only add, apart from the listed old exceptions', () => {
    expect(checkMigrations(files, LEGACY_EXCEPTIONS).map(describeViolation)).toEqual([]);
  });

  it('still reports migration 0057, which adds required columns without a default', () => {
    const text = files.find((f) => f.file.startsWith('0057_'))?.text ?? '';
    expect(risks(text)).toEqual(
      expect.arrayContaining([
        'required-column operator_accounts.login_name',
        'required-column operator_audit_log.via',
      ]),
    );
  });

  it('lists old exceptions only for old migrations and only with a reason', () => {
    for (const entry of LEGACY_EXCEPTIONS) {
      expect(Number(entry.file.slice(0, 4)), entry.file).toBeLessThanOrEqual(LAST_LEGACY_MIGRATION);
      expect(entry.reason.trim().length, entry.file).toBeGreaterThanOrEqual(MIN_REASON_LENGTH);
    }
  });
});
