import type { BenchCase, CaseKind, Feature } from './case-schema.js';
import { costsOf, UnknownPriceError, type RunCosts } from './cost.js';
import { differencesOf, quoteArgsOf, wantedOf } from './expected.js';
import { CALLER_MODEL } from './guest.js';
import { whyUnpassable } from './ideal-talk.js';
import { uncoveredTools } from './mocks.js';
import { judgeRelease, RELEASE_ROUNDS } from './release.js';
import { createBenchServer, worldOf } from './server.js';
import type { BenchTemplate, BenchTemplates } from './template.js';

// Was ein Lauf wäre: welche Fälle zählen, wie viele Simulationen, was sie kosten, und was dagegen spricht. Ohne Netz.

export interface PlanRow {
  readonly id: string;
  readonly title: string;
  readonly kind: CaseKind;
  readonly priority: 1 | 2 | 3;
  readonly counts: boolean;
  // Warum der Fall nicht läuft und nicht zählt.
  readonly waitsFor: string | undefined;
}

export interface Plan {
  readonly rows: readonly PlanRow[];
  // Mit auch nur einem Eintrag startet kein echter Lauf.
  readonly problems: readonly string[];
  // Zählende Fälle, die mit dieser Vorlage auch eine fehlerfreie KI nicht besteht, und woran es liegt.
  readonly unpassable: readonly { readonly id: string; readonly reasons: readonly string[] }[];
  // Ob die Freigabe trotzdem erreichbar ist, wenn alles andere immer besteht.
  readonly releasePossible: boolean;
  readonly filtered: boolean;
  readonly simulations: number;
  readonly costs: RunCosts;
  readonly maxMicroUsd: number;
  readonly usualMicroUsd: number;
  // Volle Dollar, mit denen ein ganzer Lauf üblicher Länge durchkommt.
  readonly suggestedMicroUsd: number;
}

const offers = ({ tools }: BenchTemplate, { tool, argument }: Feature): boolean => {
  const args = tools.get(tool);
  return args !== undefined && (argument === undefined || args.has(argument));
};
const nameOf = ({ tool, argument }: Feature): string =>
  argument === undefined ? tool : `${tool}.${argument}`;

function waitingFor(benchCase: BenchCase, template: BenchTemplate): string | undefined {
  const { waits_for, needs, until } = benchCase;
  if (waits_for !== undefined) {
    const { questions, reason } = waits_for;
    return questions.length === 0
      ? `wartet: ${reason}`
      : `wartet auf Entscheidung ${questions.join(', ')}: ${reason}`;
  }
  const missing = needs.filter((feature) => !offers(template, feature)).map(nameOf);
  if (missing.length > 0) return `die Vorlage bietet das noch nicht an: ${missing.join(', ')}`;
  const outdated = until.filter((feature) => offers(template, feature)).map(nameOf);
  return outdated.length === 0
    ? undefined
    : `Fall neu schreiben, die Vorlage bietet jetzt an: ${outdated.join(', ')}`;
}

// Was die heutige Vorlage nicht annimmt, ist kein Fehler im Fall: Er läuft und fällt durch.
const NOT_YET_IN_TEMPLATE: ReadonlySet<string> = new Set(['Notiz', 'Rufnummer']);

// Ob die erwartete Bestellung am Prüfstand überhaupt zustande kommt und kostet, was der Fall sagt.
async function caseProblems(benchCase: BenchCase, template: BenchTemplate): Promise<string[]> {
  const awaited = new Set(benchCase.needs.map(({ tool }) => tool));
  const uncallable = benchCase.expect.called.filter(
    (tool) => !template.tools.has(tool) && !awaited.has(tool),
  );
  if (uncallable.length > 0) {
    return [`${benchCase.id}: die Vorlage hat kein Werkzeug ${uncallable.join(', ')}`];
  }
  const wanted = wantedOf(benchCase);
  if (wanted === undefined) return [];
  const server = createBenchServer(worldOf(benchCase));
  // Auch ein Fall, der auf die Vorlage wartet, muss zur Rechnung passen, sonst fiele ein falscher erst mit ihr auf.
  const names = new Set([
    ...(template.tools.get('quote_order') ?? []),
    ...benchCase.needs.flatMap(({ tool, argument }) =>
      tool === 'quote_order' && argument !== undefined ? [argument] : [],
    ),
  ]);
  const args = quoteArgsOf(wanted, names);
  await server.answer({ name: 'quote_order', args });
  const quote = server.restaurant.quoted();
  if (quote === undefined) {
    // Scheitern darf nur, was auch laut Fall zu keiner Bestellung führt.
    return benchCase.expect.order === null
      ? []
      : [`${benchCase.id}: die erwartete Bestellung kommt am Prüfstand nicht zustande`];
  }
  const differences = differencesOf(wanted, quote, 0).filter((d) => !NOT_YET_IN_TEMPLATE.has(d));
  return differences.length === 0
    ? []
    : [`${benchCase.id}: ${differences.join(', ')} passt nicht zur Rechnung des Prüfstands`];
}

function templateProblems(template: BenchTemplate): string[] {
  const { role, violations } = template;
  const uncovered = uncoveredTools(template);
  return [
    ...(violations.length === 0
      ? []
      : [`Vorlage ${role} verstößt gegen die Prüfliste: ${violations.join(', ')}`]),
    ...(uncovered.length === 0
      ? []
      : [`Vorlage ${role} hat Werkzeuge ohne vorbereitete Antwort: ${uncovered.join(', ')}`]),
  ];
}

const NO_COSTS: RunCosts = { maxMicroUsd: 0, usualMicroUsd: 0, ofRun: () => 0 };

// Beide Agenten rechnen mit dem teureren: Zu hoch geschätzt ist harmlos.
function dearest(templates: readonly BenchTemplate[]): RunCosts | string {
  try {
    const costs = templates.map(({ agentModel, promptChars }) =>
      costsOf({ agentModel, callerModel: CALLER_MODEL, promptChars }),
    );
    return costs.reduce((a, b) => (b.maxMicroUsd > a.maxMicroUsd ? b : a), NO_COSTS);
  } catch (error: unknown) {
    if (error instanceof UnknownPriceError) return error.message;
    throw error;
  }
}

const DOLLAR = 1_000_000;

// Die Freigabe-Rechnung mit einem Lauf, in dem nur das Unmögliche durchfällt.
function releasable(
  cases: readonly PlanRow[],
  failing: ReadonlySet<string>,
  filtered: boolean,
): boolean {
  const verdicts = Array.from({ length: RELEASE_ROUNDS }, (_value, index) =>
    cases.map(({ id }) => ({
      caseId: id,
      round: index + 1,
      passed: !failing.has(id),
      reasons: [],
      disclosed: true,
    })),
  ).flat();
  return judgeRelease({ cases, verdicts, filtered }).released;
}

export async function planOf(
  cases: readonly BenchCase[],
  templates: BenchTemplates,
  { only }: { readonly only: readonly string[] | undefined },
): Promise<Plan> {
  const chosen = only === undefined ? cases : cases.filter(({ id }) => only.includes(id));
  const unknown = (only ?? []).filter((id) => !cases.some((benchCase) => benchCase.id === id));
  const rows = chosen.map((benchCase): PlanRow => {
    const { id, title, kind, priority, agent } = benchCase;
    const waitsFor = waitingFor(benchCase, templates[agent]);
    return { id, title, kind, priority, counts: waitsFor === undefined, waitsFor };
  });
  const counting = new Set(rows.filter((row) => row.counts).map(({ id }) => id));
  const checked = await Promise.all(
    chosen
      .filter(({ id }) => counting.has(id))
      .map(async (benchCase) => ({
        id: benchCase.id,
        reasons: await whyUnpassable(benchCase, templates[benchCase.agent]),
      })),
  );
  const unpassable = checked.filter(({ reasons }) => reasons.length > 0);
  const own = [templates.order, templates.fallback];
  const costs = dearest(own);
  const known = typeof costs === 'string' ? NO_COSTS : costs;
  const simulations = counting.size * RELEASE_ROUNDS;
  const usualMicroUsd = simulations * known.usualMicroUsd;
  const wrong = await Promise.all(
    chosen.map((benchCase) => caseProblems(benchCase, templates[benchCase.agent])),
  );
  return {
    rows,
    problems: [
      ...unknown.map((id) => `Fall ${id} gibt es nicht`),
      ...(simulations === 0 ? ['kein Fall, der zählt'] : []),
      ...own.flatMap(templateProblems),
      ...(typeof costs === 'string' ? [costs] : []),
      ...wrong.flat(),
    ],
    unpassable,
    releasePossible: releasable(rows, new Set(unpassable.map(({ id }) => id)), only !== undefined),
    filtered: only !== undefined,
    simulations,
    costs: known,
    maxMicroUsd: simulations * known.maxMicroUsd,
    usualMicroUsd,
    // Ein Viertel Luft für längere Gespräche und Platz für die letzte Simulation, falls sie das Höchste kostet.
    suggestedMicroUsd: Math.ceil((usualMicroUsd * 1.25 + known.maxMicroUsd) / DOLLAR) * DOLLAR,
  };
}
