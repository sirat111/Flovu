import { beforeEach, describe, expect, it } from 'vitest';
import type { BenchCase } from '../src/case-schema.js';
import { runCli, type CliIo } from '../src/run-cli.js';
import { orderTemplate } from '../src/template.js';
import { FakeRetell } from './fake-retell.js';
import { agent, caseOf, node, transcriptOf, user } from './fixtures.js';

const KEY = 'erfundener-schluessel';
let out: string[];
let written: { name: string; text: string }[];
let keyReads: number;
let retell: FakeRetell;
let aborted: boolean;

function ioWith(cases: readonly BenchCase[], over: Partial<CliIo> = {}): CliIo {
  let clock = Date.parse('2026-01-02T03:04:05Z');
  return {
    print: (line) => out.push(line),
    readCases: () => cases,
    readKey: () => {
      keyReads += 1;
      return KEY;
    },
    fetch: retell.fetch,
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    signal: {
      get aborted() {
        return aborted;
      },
    },
    writeReport: (name, text) => {
      written.push({ name, text });
      return `laeufe/${name}`;
    },
    ...over,
  };
}
const quiet = (id: string, over: Record<string, unknown> = {}): BenchCase =>
  caseOf({ id, kind: 'money', expect: { order: null }, ...over });
const text = (): string => out.join('\n');

async function allPass(): Promise<void> {
  const template = orderTemplate();
  const talk = [agent(template.greeting), user('Tschüss.'), node('end_cancel')];
  const snapshot = await transcriptOf(quiet('G1'), template, talk);
  retell.outcome = () => ({ status: 'pass', transcript_snapshot: snapshot });
}

beforeEach(() => {
  out = [];
  written = [];
  keyReads = 0;
  aborted = false;
  retell = new FakeRetell();
});

// Ohne beide Arten gibt es keine Freigabe.
const BOTH = [quiet('G1'), quiet('D1', { kind: 'data' })];

describe('pnpm voice:bench', () => {
  it('ist ohne Angaben ein Trockenlauf: ohne Schlüssel, ohne Netz, mit allen Fällen und Kosten', async () => {
    const waiting = quiet('Z5', { waits_for: { questions: ['Q4'], reason: 'nicht entschieden' } });
    const cases = [quiet('G1'), quiet('C4', { kind: 'allergy_ai', priority: 2 }), waiting];
    expect(await runCli([], ioWith(cases))).toBe(0);
    expect(keyReads).toBe(0);
    expect(retell.requests).toEqual([]);
    expect(written).toEqual([]);
    for (const id of ['G1', 'C4', 'Z5']) expect(text()).toContain(id);
    expect(text()).toContain('Trockenlauf');
    expect(text()).toMatch(/6 Simulationen/);
    expect(text()).toMatch(/geschätzte Obergrenze \d+,\d\d \$/);
    expect(text()).toContain('Q4');
    expect(text()).toContain('retellai.com/pricing');
    expect(text()).toContain(`Fassung ${orderTemplate().version}`);
  });

  it.each([[['--run']], [['--run', '--max-usd', '0']], [['--run', '--max-usd', 'viel']]])(
    'startet ohne brauchbare Obergrenze nicht (%j)',
    async (argv) => {
      expect(await runCli(argv, ioWith([quiet('G1')]))).toBe(2);
      expect(keyReads).toBe(0);
      expect(retell.requests).toEqual([]);
      expect(text()).toContain('--max-usd');
    },
  );

  it.each([
    ['nur eine Obergrenze ist ein Trockenlauf', ['--max-usd', '30'], 0],
    ['ein unbekannter Schalter', ['--los'], 2],
    ['ein Wort ohne Schalter', ['--run', '--max-usd', '30', 'G1'], 2],
  ])('versteht eine unklare Eingabe nie als Lauf: %s', async (_what, argv, code) => {
    expect(await runCli(argv, ioWith([quiet('G1')]))).toBe(code);
    expect(keyReads).toBe(0);
    expect(retell.requests).toEqual([]);
  });

  it('startet nicht mit einem Problem im Plan, auch nicht mit Obergrenze', async () => {
    const wrong = caseOf({
      expect: {
        order: { order_type: 'pickup', lines: [{ dish: 'cola' }], total_cents: 1 },
      },
    });
    expect(await runCli(['--run', '--max-usd', '30'], ioWith([wrong]))).toBe(1);
    expect(keyReads).toBe(0);
    expect(retell.requests).toEqual([]);
  });

  it('sagt im Trockenlauf, welcher Fall mit dieser Vorlage nicht zu bestehen ist', async () => {
    const lines = [{ dish: 'salami', size: 'groß' }];
    // Eine Notiz gibt es am Telefon höchstens als Text; diese hier verlangt mehr, als irgendeine Vorlage annimmt.
    const note = { text: 'x'.repeat(5000), words: ['x'.repeat(5000)] };
    const order = { order_type: 'pickup', lines, total_cents: 1000, note };
    await runCli([], ioWith([...BOTH, caseOf({ id: 'W2', kind: 'money', expect: { order } })]));
    expect(text()).toMatch(/nicht zu bestehen:\n- W2: /u);
    expect(text()).toContain('damit NICHT zu bestehen');
  });

  it('startet nicht ohne Schlüssel', async () => {
    const io = ioWith([quiet('G1')], { readKey: () => undefined });
    expect(await runCli(['--run', '--max-usd', '30'], io)).toBe(1);
    expect(retell.requests).toEqual([]);
  });

  it('gibt nach drei grünen Läufen frei und legt den Bericht ab', async () => {
    await allPass();
    const waiting = quiet('Z5', { waits_for: { questions: [], reason: 'noch nicht gebaut' } });
    expect(await runCli(['--run', '--max-usd', '30'], ioWith([...BOTH, waiting]))).toBe(0);
    expect(text()).toContain('PRÜFSTAND BESTANDEN: ja');
    expect(text()).toContain('100 %');
    expect(text()).toContain('Zählt nicht mit: Z5');
    // Der Bericht wächst mit jedem Schwung, immer unter demselben Namen.
    expect(new Set(written.map(({ name }) => name)).size).toBe(1);
    expect(written[0]?.name).toMatch(/^2026-01-02T03-04-05Z-vorlage-\d+\.md$/);
    expect(written[0]?.text).toContain('PRÜFSTAND BESTANDEN: nein');
    const last = written.at(-1)?.text;
    expect(last).toContain('PRÜFSTAND BESTANDEN: ja');
    // Das Ergebnis darf niemand für die Erlaubnis halten, mit echten Gästen zu sprechen.
    expect(last).toMatch(
      /Keine Erlaubnis für echte Gäste.*Testanrufe.*Anwalt.*Verarbeitungsverzeichnis/u,
    );
    expect(last).toContain(orderTemplate().fingerprint);
    expect(last).toMatch(/Bestell-Agent agent_\d+/u);
    expect(`${text()}${last}`).not.toContain(KEY);
  });

  it('gibt nicht frei, wenn ein Geldfall in einem Lauf durchfällt, und nennt den Grund', async () => {
    await allPass();
    const good = retell.outcome;
    let runs = 0;
    retell.outcome = (definition) => {
      runs += 1;
      const run = good(definition);
      return runs === 5 && run !== undefined
        ? { ...run, status: 'fail', result_explanation: 'Summe fehlte' }
        : run;
    };
    expect(await runCli(['--run', '--max-usd', '30'], ioWith(BOTH))).toBe(1);
    expect(text()).toContain('PRÜFSTAND BESTANDEN: nein');
    expect(text()).toContain('Summe fehlte');
  });

  it('zeigt das Ergebnis auch, wenn sich der Bericht nicht schreiben lässt', async () => {
    await allPass();
    const io = ioWith(BOTH, {
      writeReport: () => {
        throw new Error('EBUSY');
      },
    });
    expect(await runCli(['--run', '--max-usd', '30'], io)).toBe(0);
    expect(text()).toContain('PRÜFSTAND BESTANDEN: ja');
    expect(text()).toContain('Bericht nicht geschrieben');
  });

  it('gibt eine Auswahl von Fällen nie frei', async () => {
    await allPass();
    const argv = ['--run', '--max-usd', '30', '--cases', 'G1'];
    expect(await runCli(argv, ioWith(BOTH))).toBe(1);
    expect(text()).toContain('PRÜFSTAND BESTANDEN: nein');
  });

  it('hört vor der Obergrenze auf und sagt, was es gekostet hat', async () => {
    await allPass();
    const cases = Array.from({ length: 60 }, (_v, i) => quiet(`G${i + 1}`));
    expect(await runCli(['--run', '--max-usd', '27'], ioWith(cases))).toBe(1);
    expect(text()).toContain('Obergrenze');
    expect(text()).toContain('PRÜFSTAND BESTANDEN: nein');
    expect(retell.to('/create-batch-test').length).toBeGreaterThan(0);
  });

  it('hört auf, wenn der Mensch abbricht', async () => {
    await allPass();
    const good = retell.outcome;
    retell.outcome = (definition) => {
      aborted = true;
      return good(definition);
    };
    expect(await runCli(['--run', '--max-usd', '30'], ioWith(BOTH))).toBe(1);
    expect(retell.to('/create-batch-test')).toHaveLength(1);
    expect(text()).toContain('abgebrochen');
    expect(written.at(-1)?.text).toContain('abgebrochen');
  });
});
