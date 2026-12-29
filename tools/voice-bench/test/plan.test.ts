import { describe, expect, it } from 'vitest';
import { planOf } from '../src/plan.js';
import { templates } from '../src/template.js';
import { caseOf } from './fixtures.js';

const TEMPLATES = templates();
const waits = { waits_for: { questions: ['Q4'], reason: 'Rückruf ist nicht entschieden' } };

describe('Plan eines Laufs', () => {
  it('zählt Fälle nicht mit, die auf eine Entscheidung oder auf die Vorlage warten', async () => {
    const plan = await planOf(
      [
        caseOf(),
        caseOf({ id: 'V2', ...waits }),
        caseOf({ id: 'C7', needs: [{ tool: 'get_customer_by_phone' }] }),
        caseOf({ id: 'C1', needs: [{ tool: 'create_order', argument: 'remember_customer' }] }),
        caseOf({ id: 'C2', needs: [{ tool: 'create_order', argument: 'quote_id' }] }),
      ],
      TEMPLATES,
      { only: undefined },
    );
    expect(plan.rows.map((row) => [row.id, row.counts])).toEqual([
      ['V1', true],
      ['V2', false],
      ['C7', false],
      ['C1', false],
      ['C2', true],
    ]);
    expect(plan.rows[1]?.waitsFor).toContain('Q4');
    expect(plan.rows[2]?.waitsFor).toContain('get_customer_by_phone');
    expect(plan.simulations).toBe(6);
    expect(plan.problems).toEqual([]);
  });

  it('rechnet Höchst- und übliche Kosten für alle Läufe', async () => {
    const plan = await planOf([caseOf(), caseOf({ id: 'V2' })], TEMPLATES, { only: undefined });
    expect(plan.simulations).toBe(6);
    expect(plan.maxMicroUsd).toBe(6 * plan.costs.maxMicroUsd);
    expect(plan.usualMicroUsd).toBe(6 * plan.costs.usualMicroUsd);
    // So viel braucht es, damit auch die letzte Simulation noch starten darf.
    expect(plan.suggestedMicroUsd).toBeGreaterThanOrEqual(
      plan.usualMicroUsd + plan.costs.maxMicroUsd,
    );
    expect(plan.suggestedMicroUsd % 1_000_000).toBe(0);
  });

  it('nimmt nur ausgewählte Fälle, sagt es dazu und kennt unbekannte nicht', async () => {
    const cases = [caseOf(), caseOf({ id: 'V2' })];
    const plan = await planOf(cases, TEMPLATES, { only: ['V2'] });
    expect(plan.rows.map((row) => row.id)).toEqual(['V2']);
    expect(plan.filtered).toBe(true);
    const wrong = await planOf(cases, TEMPLATES, { only: ['V2', 'X9'] });
    expect(wrong.problems.join(' ')).toContain('X9');
  });

  it('meldet einen Fall, dessen Summe nicht zur Rechnung des Prüfstands passt', async () => {
    const order = { order_type: 'pickup', lines: [{ dish: 'salami', size: 'groß' }] };
    const wrong = caseOf({ expect: { order: { ...order, total_cents: 999 } } });
    const plan = await planOf([wrong], TEMPLATES, { only: undefined });
    expect(plan.problems).toEqual([expect.stringMatching(/V1.*Summe/)]);
  });

  it('sagt vorher, welcher Fall mit dieser Vorlage nicht zu bestehen ist und ob er die Freigabe kostet', async () => {
    const note = { text: 'Bitte klopfen', words: ['klopf'] };
    const order = { order_type: 'pickup', lines: [{ dish: 'salami', size: 'groß' }] };
    const noted = { expect: { order: { ...order, total_cents: 1000, note } } };
    const tools = new Map([...TEMPLATES.order.tools, ['quote_order', new Set(['items'])]]);
    const both = { ...TEMPLATES, order: { ...TEMPLATES.order, tools } };
    const strict = [caseOf({ id: 'M1', kind: 'money' }), caseOf({ id: 'D1', kind: 'data' })];
    const others = Array.from({ length: 10 }, (_v, i) => caseOf({ id: `V${i + 1}` }));
    const ask = (kind: string) =>
      planOf([...strict, ...others, caseOf({ id: 'W2', kind, ...noted })], both, {
        only: undefined,
      });
    const small = await ask('other');
    expect(small.problems).toEqual([]);
    expect(small.unpassable.map(({ id }) => id)).toEqual(['W2']);
    expect(small.unpassable[0]?.reasons.join(' ')).toContain('Notiz');
    expect(small.releasePossible).toBe(true);
    expect((await ask('money')).releasePossible).toBe(false);
  });

  it('stört sich nicht an einem Pflichtaufruf, den der Fall selbst als noch fehlend führt', async () => {
    const later = caseOf({
      id: 'C9',
      needs: [{ tool: 'bestellen' }],
      expect: { order: null, called: ['bestellen'] },
    });
    const plan = await planOf([later, caseOf()], TEMPLATES, { only: undefined });
    expect(plan.problems).toEqual([]);
    expect(plan.rows.map(({ counts }) => counts)).toEqual([false, true]);
  });

  it('meldet einen Fall, der ein Werkzeug verlangt, das die Vorlage nicht hat', async () => {
    const wrong = caseOf({ expect: { order: null, called: ['bestellen'] } });
    const plan = await planOf([wrong], TEMPLATES, { only: undefined });
    expect(plan.problems).toEqual([expect.stringMatching(/V1.*bestellen/)]);
  });

  it('lässt einen Fall ruhen, sobald die Vorlage bietet, was er ausschließt', async () => {
    const cases = [
      caseOf({ until: [{ tool: 'create_order' }] }),
      caseOf({ id: 'V2', until: [{ tool: 'get_customer_by_phone' }] }),
    ];
    const plan = await planOf(cases, TEMPLATES, { only: undefined });
    expect(plan.rows.map(({ counts }) => counts)).toEqual([false, true]);
    expect(plan.rows[0]?.waitsFor).toContain('create_order');
  });

  it('meldet einen Verstoß gegen die Prüfliste und ein Werkzeug ohne Antwort', async () => {
    const order = {
      ...TEMPLATES.order,
      violations: ['greeting'],
      tools: new Map([...TEMPLATES.order.tools, ['neues_werkzeug', new Set<string>()]]),
    };
    const plan = await planOf([caseOf()], { ...TEMPLATES, order }, { only: undefined });
    expect(plan.problems.join(' ')).toMatch(/greeting.*neues_werkzeug/s);
  });

  it('meldet ein Modell ohne belegten Preis, statt eine Zahl zu erfinden', async () => {
    const order = { ...TEMPLATES.order, agentModel: 'neues-modell' };
    const plan = await planOf([caseOf()], { ...TEMPLATES, order }, { only: undefined });
    expect(plan.problems.join(' ')).toContain('neues-modell');
  });
});
