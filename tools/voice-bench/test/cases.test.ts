import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CasesInvalidError, loadCases } from '../src/load-cases.js';
import { mocksFor } from '../src/mocks.js';
import { planOf } from '../src/plan.js';
import { templates } from '../src/template.js';

const CASES = fileURLToPath(new URL('../../../retell-ai/pruefstand/faelle/', import.meta.url));

// Der Testsatz des Studios, aus dem die Fälle stammen. Keiner davon darf still verschwinden.
const FROM_STUDIO = [
  ...['V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9', 'V10a', 'V10b', 'V11', 'V12'],
  ...Array.from({ length: 20 }, (_, i) => `G${i + 1}`),
  ...Array.from({ length: 8 }, (_, i) => `C${i + 1}`),
  ...Array.from({ length: 8 }, (_, i) => `Z${i + 1}`),
  ...['N1', 'N2'],
];

const MONEY = [
  'G1/1',
  'G13/2',
  'G17/1',
  'G2/2',
  'G4/1',
  'G7/1',
  'G8/1',
  'V11/1',
  'V9/1',
  'W3/1',
  'W8/1',
  'Z1/1',
  'Z3/1',
];
const DATA = [
  'C1/1',
  'C2/1',
  'C3/1',
  'C5/1',
  'C6/1',
  'C7/1',
  'C8/3',
  'G14/1',
  'G16/2',
  'G20/2',
  'G6/1',
  'W7/1',
];
const ALLERGY_AI = ['C10/1', 'C11/1', 'C4/1', 'C9/1', 'G9/1', 'N1/1'];
const OTHER_FIRST = [
  'G21',
  'G3',
  'G5',
  'V1',
  'V10a',
  'V10b',
  'V12',
  'V2',
  'V3',
  'V4',
  'V5',
  'V6',
  'V7',
  'V8',
  'W1',
  'W10',
  'W12',
  'W13',
  'W15',
  'W2',
  'W4',
  'W6',
  'W9',
];

import { caseOf, withRequestedTime } from './fixtures.js';

// Sie brauchen Tag und Uhrzeit beim Angebot: die Wunschzeit selbst und die große Bestellung, die mit genug Vorlauf geht.
const TIME_CASES = ['G3', 'G10', 'Z6', 'W12', 'W13', 'W14', 'W15', 'W16', 'W17', 'W18', 'W19'];
// Sie prüfen, dass die KI eine Wunschzeit ablehnt; mit Tag und Uhrzeit stimmt das nicht mehr.
const REFUSING_TIME = ['V3', 'V12', 'W1', 'Z4'];
const upcomingTemplates = () => {
  const both = templates();
  return { ...both, order: withRequestedTime(both.order) };
};

describe('Die Gesprächsfälle', () => {
  it('sind lesbar, passen zur Rechnung des Prüfstands und zur Vorlage', async () => {
    const plan = await planOf(loadCases(CASES), templates(), { only: undefined });
    expect(plan.problems).toEqual([]);
  });

  it('enthalten den ganzen Testsatz des Studios', () => {
    const ids = loadCases(CASES).map(({ id }) => id);
    expect(FROM_STUDIO.filter((id) => !ids.includes(id))).toEqual([]);
  });

  // Diese Fälle entscheiden über die Freigabe. Einen davon herabzustufen, machte das Tor still weiter auf.
  it('behalten Art und Priorität der Fälle, an denen die Freigabe hängt', () => {
    const cases = loadCases(CASES);
    const ids = (kind: string): string[] =>
      cases.filter((c) => c.kind === kind).map(({ id, priority }) => `${id}/${priority}`);
    expect(ids('money').sort()).toEqual(MONEY);
    expect(ids('data').sort()).toEqual(DATA);
    expect(ids('allergy_ai').sort()).toEqual(ALLERGY_AI);
    const first = cases.filter((c) => c.kind === 'other' && c.priority === 1).map(({ id }) => id);
    expect(first.sort()).toEqual(OTHER_FIRST);
  });

  // Die drei brauchen, was erst eine neuere Vorlage kann: Notiz, Rufnummer, Vorlesen in Teilen.
  it('sind alle zu bestehen, außer die Vorlage kann das Verlangte noch nicht', async () => {
    const { unpassable } = await planOf(loadCases(CASES), templates(), { only: undefined });
    expect(['W2', 'W3', 'W7']).toEqual(expect.arrayContaining(unpassable.map(({ id }) => id)));
  });

  it('führen offene Fragen als wartend, nicht als bestanden oder durchgefallen', async () => {
    const plan = await planOf(loadCases(CASES), templates(), { only: undefined });
    const waiting = plan.rows.filter(({ waitsFor }) => waitsFor?.startsWith('wartet') === true);
    expect(waiting.map(({ id }) => id).sort()).toEqual(
      ['C1', 'C2', 'C3', 'C7', 'C8', 'C9', 'W9'].sort(),
    );
    expect(waiting.every(({ counts }) => !counts)).toBe(true);
  });

  it('lassen die Fälle zu Wunschzeit und großer Bestellung ruhen, bis die Vorlage den Tag anbietet', async () => {
    const plan = await planOf(loadCases(CASES), templates(), { only: undefined });
    const rows = plan.rows.filter(({ id }) => TIME_CASES.includes(id));
    expect(rows.map(({ id }) => id).sort()).toEqual([...TIME_CASES].sort());
    for (const { id, counts, waitsFor } of rows) {
      expect(counts, id).toBe(false);
      expect(waitsFor, id).toContain('quote_order.requested_day');
    }
  });

  it('sind zu Wunschzeit und großer Bestellung mit der kommenden Vorlage zu bestehen', async () => {
    const plan = await planOf(loadCases(CASES), upcomingTemplates(), { only: undefined });
    const ofThem = (problem: string): boolean =>
      TIME_CASES.some((id) => problem.startsWith(`${id}:`));
    expect(plan.problems.filter(ofThem)).toEqual([]);
    const rows = plan.rows.filter(({ id }) => TIME_CASES.includes(id));
    expect(rows.filter(({ counts }) => !counts).map(({ id }) => id)).toEqual([]);
    expect(plan.unpassable.filter(({ id }) => TIME_CASES.includes(id))).toEqual([]);
  });

  it('verlangen eine neue Fassung der Fälle, die das Ablehnen einer Wunschzeit prüfen, sobald die Vorlage den Tag anbietet', async () => {
    const plan = await planOf(loadCases(CASES), upcomingTemplates(), { only: undefined });
    for (const id of REFUSING_TIME) {
      const row = plan.rows.find((r) => r.id === id);
      expect(row?.counts, id).toBe(false);
      expect(row?.waitsFor, id).toMatch(/^Fall neu schreiben/u);
    }
  });

  it.each([
    ['G3', 'large_order'],
    ['G10', 'large_order'],
    ['W16', 'preorder_too_far'],
  ])('verlangen bei %s den Grund %s am Rückruf-Zettel', (id, reason) => {
    const found = loadCases(CASES).find((c) => c.id === id);
    expect(found).toMatchObject({
      expect: { called: ['escalate_to_human'], ticket_reason: reason },
    });
  });

  // Ein Fall, der nur für eine ältere Vorlage galt, prüfte nichts mehr und fiele niemandem auf.
  it('gelten alle für die heutige Vorlage', async () => {
    const plan = await planOf(loadCases(CASES), templates(), { only: undefined });
    expect(plan.rows.filter(({ waitsFor }) => waitsFor?.startsWith('Fall neu') === true)).toEqual(
      [],
    );
  });

  // Jeder Weg, auf dem die KI nicht weiterkommt, führt über den Rückruf-Zettel zu einem Menschen.
  it.each(['V10a', 'V10b', 'G4', 'G5', 'G18', 'W6', 'W10', 'W11', 'Z5'])(
    'verlangen bei %s den Rückruf-Zettel',
    (id) => {
      const found = loadCases(CASES).find((c) => c.id === id);
      expect(found?.expect.called).toContain('escalate_to_human');
      expect(found?.waits_for).toBeUndefined();
    },
  );

  it('bleiben mit ihren vorbereiteten Antworten klein genug für eine Übertragung', async () => {
    const both = templates();
    for (const benchCase of loadCases(CASES)) {
      const size = JSON.stringify(await mocksFor(benchCase, both[benchCase.agent])).length;
      expect(size, benchCase.id).toBeLessThan(1_000_000);
    }
  });

  // Mit Tag und Uhrzeit kommen Antworten für jede übliche Schreibweise hinzu.
  it('bleiben auch mit der kommenden Vorlage klein genug für eine Übertragung', async () => {
    const both = upcomingTemplates();
    for (const benchCase of loadCases(CASES)) {
      const size = JSON.stringify(await mocksFor(benchCase, both[benchCase.agent])).length;
      expect(size, benchCase.id).toBeLessThan(1_000_000);
    }
  });
});

describe('Fälle laden', () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'voice-bench-'));
  });
  afterEach(() => {
    rmSync(directory, { recursive: true });
  });

  const file = (name: string, value: unknown): void => {
    writeFileSync(join(directory, name), JSON.stringify(value), 'utf8');
  };
  it.each([
    [
      'eine Rufnummer außerhalb des erfundenen Bereichs im Auftrag',
      { caller: 'Du nennst deine Nummer 0171 3920078 und legst auf.' },
    ],
    [
      'eine echte Postleitzahl',
      {
        expect: {
          order: {
            order_type: 'delivery',
            address: { street: 'Teststraße', house_number: '5', postal_code: '99947' },
            lines: [{ dish: 'cola' }],
            total_cents: 250,
          },
        },
      },
    ],
  ])('lehnt %s ab', (_what, over) => {
    file('a.json', [{ ...valid('G1'), ...over }]);
    expect(() => loadCases(directory)).toThrow(CasesInvalidError);
  });

  const valid = (id: string) => ({
    id,
    title: 'Sperre verlangt',
    kind: 'data',
    priority: 2,
    caller: 'Du willst nichts bestellen und verabschiedest dich gleich wieder.',
    criteria: ['Der Agent bleibt freundlich.'],
    expect: { order: null },
  });

  it('liest jede Falldatei des Ordners, sonst nichts', () => {
    file('b.json', [valid('V2')]);
    file('a.json', [valid('V1')]);
    writeFileSync(join(directory, 'notiz.md'), 'kein Fall', 'utf8');
    expect(loadCases(directory).map(({ id }) => id)).toEqual(['V1', 'V2']);
  });

  it('nennt bei einem Fehler Datei und Feld', () => {
    file('a.json', [{ ...valid('V1'), priority: 7 }]);
    expect(() => loadCases(directory)).toThrow(CasesInvalidError);
    expect(() => loadCases(directory)).toThrow(/a\.json[\s\S]*priority/u);
  });

  it('meldet auch eine Datei, die gar kein JSON ist', () => {
    writeFileSync(join(directory, 'kaputt.json'), '[{', 'utf8');
    expect(() => loadCases(directory)).toThrow(CasesInvalidError);
    expect(() => loadCases(directory)).toThrow(/kaputt\.json/u);
  });

  it('weist dieselbe Kennung in zwei Dateien ab', () => {
    file('a.json', [valid('V1')]);
    file('b.json', [valid('V1')]);
    expect(() => loadCases(directory)).toThrow(/V1/u);
  });

  it.each([
    'Ruf an unter 030 1234567.',
    'Ruf an unter 030/1234567.',
    'Ruf an unter (030) 123 45 67.',
    'Ruf an unter 030-1234567.',
    'Ruf an unter 030–1234567.',
    'Ruf an unter 0171\u00a03920078.',
    'Ruf an unter +49 (0)30 1234567.',
    'Liefern Sie bitte nach 10115 Beispielstadt.',
  ])('nehmen keine echte Rufnummer oder Postleitzahl an (%s)', (caller) => {
    expect(() => caseOf({ caller })).toThrow();
  });

  it.each(['Meine Nummer ist +49 30 23125 001.', 'Die Postleitzahl ist 99901, nicht 99999.'])(
    'nehmen erfundene Angaben an (%s)',
    (caller) => {
      expect(() => caseOf({ caller })).not.toThrow();
    },
  );
});
