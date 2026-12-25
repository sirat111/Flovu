import { parseArgs } from 'node:util';
import type { BenchCase } from './case-schema.js';
import { formatUsd, parseUsd } from './cost.js';
import { planOf, type Plan } from './plan.js';
import { RELEASE_ROUNDS } from './release.js';
import { planLines, reportText, resultLines, suggestedLimit } from './report.js';
import { createRetellSimulations } from './retell-simulations.js';
import { runBench, type BenchResult } from './run-bench.js';
import { templates, type BenchTemplates } from './template.js';

// Der Befehl `pnpm voice:bench`. Alles, was nach außen wirkt, kommt herein; so ist auch prüfbar, was er nicht tut.

export interface CliIo {
  readonly print: (line: string) => void;
  readonly readCases: () => readonly BenchCase[];
  // Wird erst gefragt, wenn alles andere stimmt.
  readonly readKey: () => string | undefined;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly signal: { readonly aborted: boolean };
  // Legt den Bericht ab und gibt zurück, wo er liegt.
  readonly writeReport: (name: string, text: string) => string;
}

const EXIT = { ok: 0, notReleased: 1, usage: 2 } as const;

const USAGE = [
  'pnpm voice:bench                          Trockenlauf: alle Fälle, Zahl der Simulationen, Kosten',
  'pnpm voice:bench --run --max-usd <Betrag>  echter Lauf, kostet Geld; ohne Obergrenze startet er nicht',
  '  --cases V1,G2     nur diese Fälle; ergibt nie eine Freigabe',
  '  --all-rounds      alle Läufe fahren, auch wenn die Freigabe schon nicht mehr erreichbar ist',
] as const;

interface Wish {
  readonly run: boolean;
  readonly maxUsd: string | undefined;
  readonly only: readonly string[] | undefined;
  readonly allRounds: boolean;
}

function readWish(argv: readonly string[]): Wish | undefined {
  try {
    const { values } = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        run: { type: 'boolean', default: false },
        'max-usd': { type: 'string' },
        cases: { type: 'string' },
        'all-rounds': { type: 'boolean', default: false },
      },
    });
    return {
      run: values.run,
      maxUsd: values['max-usd'],
      only: values.cases?.split(',').map((id) => id.trim()),
      allRounds: values['all-rounds'],
    };
  } catch (error: unknown) {
    // `parseArgs` wirft bei unbekannten Angaben einen `TypeError`; alles andere ist ein Fehler im Code.
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const wish = readWish(argv);
  if (wish === undefined) {
    USAGE.forEach(io.print);
    return EXIT.usage;
  }
  const own = templates();
  const cases = io.readCases();
  const plan = await planOf(cases, own, { only: wish.only });
  planLines(plan, own).forEach(io.print);
  io.print('');
  if (!wish.run) {
    io.print('Trockenlauf: nichts gestartet, nichts bezahlt.');
    io.print(`Echter Lauf: pnpm voice:bench --run --max-usd ${suggestedLimit(plan)}`);
    io.print(
      'Eine höhere Obergrenze macht den Lauf nicht teurer, nur schneller: Es laufen mehr Simulationen nebeneinander.',
    );
    return plan.problems.length === 0 ? EXIT.ok : EXIT.notReleased;
  }
  const maxMicroUsd = wish.maxUsd === undefined ? undefined : parseUsd(wish.maxUsd);
  if (maxMicroUsd === undefined) {
    io.print(
      'Nicht gestartet: Ein echter Lauf braucht eine Obergrenze in Dollar, etwa --max-usd 30.',
    );
    return EXIT.usage;
  }
  if (plan.problems.length > 0) {
    io.print('Nicht gestartet: Erst die genannten Punkte beheben.');
    return EXIT.notReleased;
  }
  return realRun({ io, wish, own, cases, plan, maxMicroUsd });
}

interface RealRun {
  readonly io: CliIo;
  readonly wish: Wish;
  readonly own: BenchTemplates;
  readonly cases: readonly BenchCase[];
  readonly plan: Plan;
  readonly maxMicroUsd: number;
}

async function realRun({ io, wish, own, cases, plan, maxMicroUsd }: RealRun): Promise<number> {
  const apiKey = io.readKey();
  if (apiKey === undefined || apiKey === '') {
    io.print('Nicht gestartet: Die Umgebungsvariable RETELL_API_KEY fehlt.');
    return EXIT.notReleased;
  }
  const startedAt = new Date(io.now()).toISOString().replace(/\.\d+/u, '');
  const counting = new Set(plan.rows.filter((row) => row.counts).map((row) => row.id));
  const name = `${startedAt.replaceAll(':', '-')}-vorlage-${own.order.version}.md`;
  // Eine gesperrte Datei darf keinen bezahlten Lauf umwerfen; das Ergebnis steht auch auf dem Schirm.
  const report = (soFar: BenchResult): string => {
    try {
      return `Bericht: ${io.writeReport(name, reportText(startedAt, own, soFar))}`;
    } catch (error: unknown) {
      return `Bericht nicht geschrieben (${error instanceof Error ? error.message : 'unbekannt'}).`;
    }
  };
  io.print(`Echter Lauf, Obergrenze ${formatUsd(maxMicroUsd)}.`);
  const provider = createRetellSimulations({
    apiKey,
    fetch: io.fetch,
    now: io.now,
    sleep: io.sleep,
    cases: cases.filter(({ id }) => counting.has(id)),
    templates: own,
  });
  const result = await runBench(
    {
      cases: plan.rows,
      rounds: RELEASE_ROUNDS,
      filtered: plan.filtered,
      allRounds: wish.allRounds,
    },
    provider,
    plan.costs,
    {
      maxMicroUsd,
      signal: io.signal,
      onBatch: (soFar) => {
        const spent = formatUsd(soFar.spentMicroUsd);
        io.print(`${soFar.runs.length} von ${plan.simulations} Simulationen, geschätzt ${spent}`);
        report(soFar);
      },
    },
  );
  io.print('');
  resultLines(result).forEach(io.print);
  io.print(report(result));
  return result.release.released ? EXIT.ok : EXIT.notReleased;
}
