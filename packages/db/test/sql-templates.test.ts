import { describe, expect, it } from 'vitest';
import { sqlTemplatesOf } from './helpers/sql-templates.js';

// Der Leser der SQL-Vorlagen muss jede Vorlage vollstaendig finden, sonst prueft die Formpruefung zu wenig.

const SESSION = "current_setting('app.tenant_id')::uuid";

describe('sqlTemplatesOf', () => {
  it('replaces TENANT by the session tenant and every other interpolation by a placeholder', () => {
    const source = [
      'const res = await tx.execute(sql`',
      '  select id from orders where tenant_id = ${TENANT} and id = ${data.order_id}',
      '`);',
    ].join('\n');
    expect(sqlTemplatesOf(source)).toEqual([
      {
        line: 1,
        text: `\n  select id from orders where tenant_id = ${SESSION} and id = $2\n`,
      },
    ]);
  });

  it('reads nested templates on their own and keeps the outer one whole', () => {
    const source =
      "const q = sql`select 1 from menu_items where id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) and name = ${'a}b'}`;";
    expect(sqlTemplatesOf(source).map((template) => template.text)).toEqual([
      'select 1 from menu_items where id in ($1) and name = $2',
      '$1',
      ', ',
    ]);
  });

  it('counts lines from the start of the source', () => {
    const source = 'a\nb\nconst x = sql`select 1`;\nconst y = sql`select 2`;';
    expect(sqlTemplatesOf(source).map((template) => template.line)).toEqual([3, 4]);
  });

  it('does not take a member call or an identifier ending in sql for a template', () => {
    expect(sqlTemplatesOf('const a = db.sql`x`; const b = mysql`y`;')).toEqual([]);
  });
});
