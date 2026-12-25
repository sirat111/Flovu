import type { Messages, RunCosts } from './cost.js';
import {
  judgeRelease,
  releaseStillPossible,
  type CountedCase,
  type Release,
  type RunVerdict,
} from './release.js';

// Der Lauf: welche Simulationen wann starten und wann Schluss ist. Kennt weder Netz noch Anbieter; der steckt hinter
// `SimulationProvider`. Vor jedem Schwung gilt: Auch wenn jede seiner Simulationen das Höchste kostet, bleibt der Lauf
// unter der Obergrenze.

export interface SimulationRequest {
  readonly caseId: string;
  readonly round: number;
}

export interface SimulatedRun extends RunVerdict {
  // Der Prüfstand selbst passte nicht (falsche vorbereitete Antwort, unlesbarer Verlauf), nicht die KI.
  readonly benchFault: boolean;
  // Gezählte Nachrichten; `undefined`, wenn der Verlauf fehlt oder die Simulation nicht zu Ende kam.
  readonly messages: Messages | undefined;
}

export type ProviderAnswer<T> =
  // `uploaded`: was trotz des Scheiterns schon beim Anbieter steht.
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly reason: string; readonly uploaded?: readonly string[] };

export type SimulationAnswer =
  | { readonly ok: true; readonly runs: readonly SimulatedRun[] }
  // `runs`: was vor dem Scheitern fertig wurde. Es ist bezahlt und zählt.
  // `unstarted`: Der Rest ist sicher nie gestartet und kostet nichts.
  | {
      readonly ok: false;
      readonly reason: string;
      readonly runs?: readonly SimulatedRun[];
      readonly unstarted?: true;
    };

export interface SimulationProvider {
  // Lädt die Vorlage hoch und liest sie zurück; erst wenn sie genau so dort steht, darf etwas laufen.
  // `uploaded`: was dabei angelegt wurde, für den Bericht.
  readonly prepare: () => Promise<ProviderAnswer<{ readonly uploaded: readonly string[] }>>;
  // Liest die Vorlage nach dem Lauf noch einmal zurück: Beim Anbieter lässt sie sich von Hand ändern.
  readonly confirm: () => Promise<ProviderAnswer<unknown>>;
  readonly simulate: (requests: readonly SimulationRequest[]) => Promise<SimulationAnswer>;
}

export interface BenchPlan {
  readonly cases: readonly CountedCase[];
  readonly rounds: number;
  readonly filtered: boolean;
  // Auch weiterlaufen, wenn die Freigabe schon nicht mehr erreichbar ist.
  readonly allRounds: boolean;
}

export type StopReason =
  | 'no_budget'
  | 'budget'
  | 'template_not_ready'
  | 'probe_failed'
  | 'provider_failed'
  | 'release_impossible'
  | 'template_changed'
  | 'cancelled'
  // Zwischenstand, kein Ende.
  | 'unfinished';

export interface BenchResult {
  // `undefined`: alles Geplante ist gelaufen.
  readonly stopped: StopReason | undefined;
  readonly detail: string | undefined;
  readonly spentMicroUsd: number;
  readonly uploaded: readonly string[];
  readonly runs: readonly SimulatedRun[];
  readonly release: Release;
}

export interface BenchOptions {
  readonly maxMicroUsd: number | undefined;
  // Ein Abbruch durch den Menschen wirkt vor dem nächsten Schwung; was läuft, läuft beim Anbieter zu Ende.
  readonly signal: { readonly aborted: boolean };
  // Der Stand nach jedem Schwung; so bleibt etwas übrig, wenn der Lauf hart endet.
  readonly onBatch?: (soFar: BenchResult) => void;
}

// Mehr auf einmal lohnt nicht: Fällt der Anbieter mitten im Schwung aus, ist höchstens das verloren.
const MAX_BATCH = 20;

const keyOf = (request: SimulationRequest): string => `${request.caseId}/${request.round}`;

interface BatchResult {
  readonly runs: readonly SimulatedRun[];
  // Angefordert, ohne Ergebnis und vielleicht berechnet.
  readonly missing: number;
  readonly failure: string | undefined;
}

async function simulated(
  provider: SimulationProvider,
  batch: readonly SimulationRequest[],
): Promise<BatchResult> {
  const answer = await provider.simulate(batch).catch((error: unknown): SimulationAnswer => {
    const name = error instanceof Error ? error.name : 'unbekannt';
    return { ok: false, reason: `unerwarteter Fehler (${name})` };
  });
  // Nur, was angefordert war. Kommt etwas doppelt, bleiben beide: Wer durchfällt, soll nicht am zweiten Ergebnis hängen.
  const wanted = new Set(batch.map(keyOf));
  const runs = (answer.runs ?? []).filter((run) => wanted.has(keyOf(run)));
  const unstarted = !answer.ok && answer.unstarted === true;
  const missing = unstarted ? 0 : wanted.size - new Set(runs.map(keyOf)).size;
  return { runs, missing, failure: answer.ok ? undefined : answer.reason };
}

// Was bisher lief und kostete.
interface Ledger {
  readonly runs: SimulatedRun[];
  spentMicroUsd: number;
  // Die teuerste Simulation, die es gab. Liegt sie über der Schätzung, zählt sie.
  highestMicroUsd: number;
  uploaded: readonly string[];
}
interface Stop {
  readonly reason: StopReason;
  readonly detail?: string | undefined;
}

// Ein Durchgang über alle zählenden Fälle, in Schwüngen. Gibt zurück, warum er vorzeitig endete.
async function runRound(
  requests: readonly SimulationRequest[],
  { provider, costs, options, ledger, affordable, resultOf }: RunContext,
): Promise<Stop | undefined> {
  let open = requests;
  while (open.length > 0) {
    if (options.signal.aborted) return { reason: 'cancelled' };
    if (affordable() < 1) return { reason: 'budget' };
    // Die allererste Simulation läuft allein: Passt etwas Grundsätzliches nicht, ist es für wenige Cent entdeckt.
    const probe = ledger.runs.length === 0;
    const batch = open.slice(0, probe ? 1 : Math.min(affordable(), MAX_BATCH));
    open = open.slice(batch.length);
    const { runs, missing, failure } = await simulated(provider, batch);
    ledger.runs.push(...runs);
    const known = runs.filter((run) => run.messages !== undefined);
    for (const run of known) book(ledger, costs.ofRun(run.messages));
    // Ob der Anbieter eine Simulation ohne Ergebnis berechnet und wie lang sie war, ist offen: das Höchste buchen.
    const unknown = runs.length - known.length + missing;
    for (let i = 0; i < unknown; i += 1) book(ledger, ledger.highestMicroUsd);
    if (failure !== undefined) return { reason: 'provider_failed', detail: failure };
    options.onBatch?.(resultOf({ reason: 'unfinished' }));
    if (probe && (runs.length === 0 || runs.some((run) => run.benchFault))) {
      return { reason: 'probe_failed', detail: runs[0]?.reasons[0] };
    }
  }
  return undefined;
}

interface RunContext {
  readonly provider: SimulationProvider;
  readonly costs: RunCosts;
  readonly options: BenchOptions;
  readonly ledger: Ledger;
  // Wie viele Simulationen der Rest sicher trägt.
  readonly affordable: () => number;
  readonly resultOf: (stop: Stop | undefined) => BenchResult;
}

function book(ledger: Ledger, microUsd: number): void {
  ledger.spentMicroUsd += microUsd;
  ledger.highestMicroUsd = Math.max(ledger.highestMicroUsd, microUsd);
}

async function runRounds(plan: BenchPlan, context: RunContext): Promise<Stop | undefined> {
  const { provider, options, ledger, affordable } = context;
  if (affordable() < 1) return { reason: 'budget' };
  if (options.signal.aborted) return { reason: 'cancelled' };
  const ready = await provider.prepare();
  ledger.uploaded = ready.uploaded ?? [];
  if (!ready.ok) return { reason: 'template_not_ready', detail: ready.reason };
  const counted = plan.cases.filter((c) => c.counts);
  for (let round = 1; round <= plan.rounds; round += 1) {
    const stop = await runRound(
      counted.map((c) => ({ caseId: c.id, round })),
      context,
    );
    if (stop !== undefined) return stop;
    // Eine Auswahl führt nie zur Freigabe; bei ihr gibt es nichts zu sparen.
    const saving = round < plan.rounds && !plan.allRounds && !plan.filtered;
    if (saving && !releaseStillPossible(plan.cases, ledger.runs)) {
      return { reason: 'release_impossible' };
    }
  }
  return undefined;
}

// Was nicht zu Ende lief, ist nie bestanden, auch wenn nur unwichtige Fälle fehlen.
const unconfirmedBy = ({ reason }: Stop): string =>
  reason === 'template_changed'
    ? 'nicht bestätigt, dass die Vorlage beim Anbieter bis zum Schluss dieselbe war'
    : 'der Lauf ist nicht zu Ende gelaufen';

async function confirmed(provider: SimulationProvider): Promise<Stop | undefined> {
  const answer = await provider.confirm().catch((error: unknown) => {
    const name = error instanceof Error ? error.name : 'unbekannt';
    return { ok: false, reason: `unerwarteter Fehler (${name})` } as const;
  });
  return answer.ok ? undefined : { reason: 'template_changed', detail: answer.reason };
}

export async function runBench(
  plan: BenchPlan,
  provider: SimulationProvider,
  costs: RunCosts,
  options: BenchOptions,
): Promise<BenchResult> {
  const { maxMicroUsd: limit } = options;
  const ledger: Ledger = {
    runs: [],
    spentMicroUsd: 0,
    highestMicroUsd: costs.maxMicroUsd,
    uploaded: [],
  };
  const resultOf = (stop: Stop | undefined): BenchResult => ({
    stopped: stop?.reason,
    detail: stop?.detail,
    spentMicroUsd: ledger.spentMicroUsd,
    uploaded: ledger.uploaded,
    runs: [...ledger.runs],
    release: judgeRelease({
      cases: plan.cases,
      verdicts: ledger.runs,
      filtered: plan.filtered,
      unconfirmed: stop === undefined ? undefined : unconfirmedBy(stop),
    }),
  });
  if (limit === undefined || !Number.isSafeInteger(limit) || limit <= 0) {
    return resultOf({ reason: 'no_budget' });
  }
  const affordable = (): number =>
    Math.floor((limit - ledger.spentMicroUsd) / ledger.highestMicroUsd);
  const stop = await runRounds(plan, { provider, costs, options, ledger, affordable, resultOf });
  const result = resultOf(stop);
  return result.release.released ? resultOf(await confirmed(provider)) : result;
}
