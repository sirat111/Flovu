import {
  createRetellAgentAdmin,
  createRetellClient,
  createRetellFallbackAgentAdmin,
  type RetellClient,
} from '@fluvo/module-voice';
import { z } from 'zod';
import type { BenchCase } from './case-schema.js';
import { checkRun, type RunFindings } from './check-run.js';
import { plainText } from './foreign-text.js';
import { CALLER_MODEL, callerPrompt } from './guest.js';
import { mocksFor } from './mocks.js';
import type {
  ProviderAnswer,
  SimulatedRun,
  SimulationAnswer,
  SimulationProvider,
  SimulationRequest,
} from './run-bench.js';
import { templateDrift, type BenchTemplate, type BenchTemplates } from './template.js';

// Der Prüfstand am echten Anbieter: lädt die Vorlage als Entwurf hoch, liest sie zurück und lässt Testgespräche gegen
// genau diese Fassung laufen. Hochladen und Zurücklesen macht derselbe Adapter wie im Betrieb. Veröffentlicht wird nie.
// Entwürfe und Testfälle bleiben im Konto stehen; nur wenn das Hochladen halb scheitert, räumt der Adapter seinen eigenen
// angefangenen Ablauf weg.

export interface RetellSimulationsConfig {
  readonly apiKey: string;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly sleep: Sleep;
  // Alle Fälle, die laufen können.
  readonly cases: readonly BenchCase[];
  readonly templates: BenchTemplates;
}

type Role = BenchCase['agent'];
type Outcome<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };
type Answer = Awaited<ReturnType<RetellClient['send']>>;

const POLL_MS = 5_000;
// Lesen ändert nichts und kostet nichts. Eine Störung von wenigen Minuten soll keinen bezahlten Lauf entwerten.
const READ_TRIES = 20;
const OUTAGE_WAIT_MS = 15_000;
// Eine Simulation dauert beim Anbieter höchstens 10 Minuten; ein Schwung läuft nebeneinander.
export const MAX_WAIT_MS = 40 * 60_000;
// Der Anbieter und der Begrenzer des Adapters zählen je 10 Sekunden.
const RATE_WAIT_MS = 10_000;
const MAX_RATE_WAITS = 12;
// Ein Lauf bringt seine vorbereiteten Antworten und den ganzen Verlauf mit; der Adapter liest höchstens 2 MiB.
const RUNS_PER_PAGE = 5;
const MAX_PAGES = 200;
const MAX_REASON_CHARS = 400;
const MAX_ID_CHARS = 80;

const IdSchema = z.string().min(1);
const FlowVersionSchema = z.looseObject({
  response_engine: z.looseObject({
    conversation_flow_id: IdSchema,
    version: z.number().int().nonnegative(),
  }),
});
const DefinitionSchema = z.looseObject({ test_case_definition_id: IdSchema });
const BatchSchema = z.looseObject({ test_case_batch_job_id: IdSchema });
const BatchStateSchema = z.looseObject({ status: z.string() });
const RunSchema = z.looseObject({
  status: z.string(),
  test_case_definition_id: IdSchema,
  transcript_snapshot: z.unknown().optional(),
  result_explanation: z.string().nullish(),
});
type ProviderRun = z.infer<typeof RunSchema>;
const RunsPageSchema = z.looseObject({
  items: z.array(RunSchema),
  has_more: z.boolean(),
  pagination_key: z.string().optional(),
});

// Der hochgeladene Entwurf, gegen den simuliert wird.
interface Uploaded {
  readonly type: 'conversation-flow';
  readonly conversation_flow_id: string;
  readonly version: number;
}

const ROLE_LABEL: Readonly<Record<Role, string>> = {
  order: 'Bestell-Agent',
  fallback: 'Notfall-Agent',
};

const failed = (reason: string): { readonly ok: false; readonly reason: string } => ({
  ok: false,
  reason,
});
const enc = encodeURIComponent;

type Sleep = (ms: number) => Promise<void>;
type Access = ReturnType<typeof accessOf>;

// `final`: eine Antwort, die keine Störung ist; erneut zu fragen könnte sie nur verdecken.
async function insistently<T extends { readonly ok: boolean }>(
  sleep: Sleep,
  ask: () => Promise<T>,
  final: (answer: T) => boolean = () => false,
): Promise<T> {
  let answer = await ask();
  for (let tries = 1; !answer.ok && !final(answer) && tries < READ_TRIES; tries += 1) {
    await sleep(OUTAGE_WAIT_MS);
    answer = await ask();
  }
  return answer;
}

// Fragen an den Anbieter, jede Antwort gegen ihr Schema geprüft.
function accessOf(client: RetellClient, sleep: Sleep) {
  // „Zu viele Anfragen“ heißt: nicht ausgeführt. Nur dann wird gewartet und erneut gefragt; ein Anlegen mit unklarem
  // Ausgang wird nie wiederholt, es könnte ein zweites Mal Geld kosten.
  async function patiently(ask: () => Promise<Answer>): Promise<Answer> {
    let answer = await ask();
    for (let waits = 0; !answer.ok && answer.error === 'rate_limited'; waits += 1) {
      if (waits === MAX_RATE_WAITS) break;
      await sleep(RATE_WAIT_MS);
      answer = await ask();
    }
    return answer;
  }
  async function read<T>(
    what: string,
    schema: z.ZodType<T>,
    ask: () => Promise<Answer>,
  ): Promise<Outcome<T>> {
    const answer = await patiently(ask);
    if (!answer.ok) return failed(`${what}: ${answer.error}`);
    const parsed = schema.safeParse(answer.body);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : failed(`${what}: unerwartete Antwort`);
  }
  const get = (path: string) => () => client.sendRepeatable('GET', path);
  const post = (path: string, body: unknown) => () => client.send('POST', path, body);
  return { read, get, post };
}

// Was schon gelesen ist, kommt auch dann zurück, wenn das Übrige scheitert: Es ist bezahlt.
async function finished(
  { read, get }: Access,
  sleep: Sleep,
  batchId: string,
): Promise<{ readonly runs: readonly ProviderRun[]; readonly failure?: string }> {
  const runs: ProviderRun[] = [];
  const broken = (reason: string) => ({
    runs,
    failure: `Schwung ${plainText(batchId, MAX_ID_CHARS)}: ${reason}`,
  });
  const state = get(`/get-batch-test/${enc(batchId)}`);
  for (let waited = 0; ; waited += POLL_MS) {
    const answer = await insistently(sleep, () => read('Stand abfragen', BatchStateSchema, state));
    if (!answer.ok) return broken(answer.reason);
    if (answer.value.status === 'complete') break;
    if (waited >= MAX_WAIT_MS) return broken('wurde nicht fertig');
    await sleep(POLL_MS);
  }
  let key: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const next = key === undefined ? '' : `&pagination_key=${enc(key)}`;
    const path = `/v2/list-test-runs/${enc(batchId)}?limit=${RUNS_PER_PAGE}${next}`;
    const answer = await insistently(sleep, () =>
      read('Ergebnisse lesen', RunsPageSchema, get(path)),
    );
    if (!answer.ok) return broken(answer.reason);
    runs.push(...answer.value.items);
    key = answer.value.pagination_key;
    if (!answer.value.has_more) return { runs };
    if (key === undefined) break;
  }
  return broken('Ergebnisse unvollständig');
}

async function confirmAll(
  readAgain: readonly Verified['readAgain'][],
  sleep: Sleep,
): Promise<ProviderAnswer<unknown>> {
  for (const again of readAgain) {
    const answer = await insistently(
      sleep,
      again,
      (read) => !read.ok && read.error === 'verify_mismatch',
    );
    if (!answer.ok) return failed(`Vorlage nach dem Lauf zurücklesen: ${answer.error}`);
  }
  return { ok: true };
}

export function createRetellSimulations(config: RetellSimulationsConfig): SimulationProvider {
  const { apiKey, fetch, now, sleep, templates } = config;
  const client = createRetellClient({ apiKey, fetch, now });
  const cases = new Map(config.cases.map((benchCase) => [benchCase.id, benchCase]));
  const access = accessOf(client, sleep);
  const { read, get, post } = access;
  const uploaded = new Map<Role, Uploaded>();
  const definitions = new Map<string, string>();
  // Je hochgeladener Vorlage: noch einmal zurücklesen.
  const readAgain: Verified['readAgain'][] = [];
  // Was beim Anbieter angelegt ist, auch wenn danach etwas scheitert.
  const drafts: string[] = [];

  async function upload(role: Role): Promise<Outcome<Uploaded>> {
    const drift = templateDrift(templates[role]);
    if (drift !== undefined)
      return failed(`die Vorlage weicht von der veröffentlichten ab: ${drift}`);
    if (templates[role].violations.length > 0) {
      return failed(
        `die Vorlage verstößt gegen die Prüfliste: ${templates[role].violations.join(', ')}`,
      );
    }
    const onDraft = (...ids: readonly string[]): void => {
      const shown = ids.map((id) => plainText(id, MAX_ID_CHARS));
      drafts.push(`${ROLE_LABEL[role]} ${shown.join(', Ablauf ')}`);
    };
    const written = await (role === 'order'
      ? verified(createRetellAgentAdmin(client), templates.order.spec, onDraft)
      : verified(createRetellFallbackAgentAdmin(client), templates.fallback.spec, onDraft));
    if (!written.ok) return written;
    const { agentId, version, readAgain: again } = written.value;
    readAgain.push(again);
    const agent = await read(
      'Vorlage lesen',
      FlowVersionSchema,
      get(`/get-agent/${enc(agentId)}?version=${version}`),
    );
    if (!agent.ok) return agent;
    const { conversation_flow_id, version: flowVersion } = agent.value.response_engine;
    const value = {
      type: 'conversation-flow',
      conversation_flow_id,
      version: flowVersion,
    } as const;
    return { ok: true, value };
  }

  async function definitionOf(benchCase: BenchCase, engine: Uploaded): Promise<Outcome<string>> {
    const known = definitions.get(benchCase.id);
    if (known !== undefined) return { ok: true, value: known };
    const template = templates[benchCase.agent];
    const created = await read(
      `Testfall ${benchCase.id} anlegen`,
      DefinitionSchema,
      post('/create-test-case-definition', await definitionBody(benchCase, template, engine)),
    );
    if (!created.ok) return created;
    const { test_case_definition_id: id } = created.value;
    definitions.set(benchCase.id, id);
    return { ok: true, value: id };
  }

  async function simulateRole(
    role: Role,
    requests: readonly SimulationRequest[],
  ): Promise<SimulationAnswer> {
    const engine = uploaded.get(role);
    if (engine === undefined) return failed('die Vorlage ist nicht hochgeladen');
    const byDefinition = new Map<string, SimulationRequest>();
    for (const request of requests) {
      const benchCase = cases.get(request.caseId);
      if (benchCase === undefined) return failed(`unbekannter Fall ${request.caseId}`);
      const definition = await definitionOf(benchCase, engine);
      if (!definition.ok) return { ...definition, unstarted: true };
      byDefinition.set(definition.value, request);
    }
    const batch = await read(
      'Schwung starten',
      BatchSchema,
      post('/create-batch-test', {
        test_case_definition_ids: [...byDefinition.keys()],
        response_engine: engine,
      }),
    );
    if (!batch.ok) return batch;
    const { runs: ended, failure } = await finished(
      access,
      sleep,
      batch.value.test_case_batch_job_id,
    );
    const judged = ended.map(async (run): Promise<SimulatedRun[]> => {
      const request = byDefinition.get(run.test_case_definition_id);
      const benchCase = request === undefined ? undefined : cases.get(request.caseId);
      if (request === undefined || benchCase === undefined) return [];
      return [{ ...request, ...(await judge(benchCase, templates[role], run)) }];
    });
    const runs = (await Promise.all(judged)).flat();
    return failure === undefined ? { ok: true, runs } : { ...failed(failure), runs };
  }

  return {
    prepare: async () => {
      for (const role of new Set(config.cases.map((benchCase) => benchCase.agent))) {
        const result = await upload(role);
        if (!result.ok) return { ...result, uploaded: drafts };
        uploaded.set(role, result.value);
      }
      return { ok: true, uploaded: drafts };
    },
    confirm: () => confirmAll(readAgain, sleep),
    simulate: async (requests) => {
      const runs: SimulatedRun[] = [];
      let started = 0;
      for (const role of ['order', 'fallback'] as const) {
        const own = requests.filter((request) => cases.get(request.caseId)?.agent === role);
        if (own.length === 0) continue;
        const result = await simulateRole(role, own);
        // Was der andere Agent schon fertig hat, ist bezahlt und zählt.
        runs.push(...(result.runs ?? []));
        if (!result.ok) {
          // Ungestartet ist nur dieser Teil; fehlte vorher schon etwas, bleibt offen, was das kostete.
          const unstarted = result.unstarted === true && runs.length >= started;
          return { ...failed(result.reason), runs, ...(unstarted ? { unstarted } : {}) };
        }
        started += own.length;
      }
      return { ok: true, runs };
    },
  };
}

interface Upload<S> {
  readonly createAgent: (spec: S) => Promise<
    | {
        readonly ok: true;
        readonly agentId: string;
        readonly flowId: string;
        readonly draftVersion: number;
      }
    | { readonly ok: false; readonly error: string }
  >;
  readonly readBack: (
    ref: { readonly agentId: string; readonly flowId: string },
    version: number,
    spec: S,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
}

interface Verified {
  readonly agentId: string;
  readonly version: number;
  readonly readAgain: () => Promise<
    { readonly ok: true } | { readonly ok: false; readonly error: string }
  >;
}

// Anlegen und Zurücklesen: Erst wenn beim Anbieter genau das steht, was der Erzeuger baut, darf etwas laufen.
async function verified<S>(
  admin: Upload<S>,
  spec: S,
  onDraft: (agentId: string, flowId: string) => void,
): Promise<Outcome<Verified>> {
  const created = await admin.createAgent(spec);
  if (!created.ok) return failed(`Vorlage hochladen: ${created.error}`);
  const { agentId, flowId, draftVersion } = created;
  onDraft(agentId, flowId);
  const readAgain = () => admin.readBack({ agentId, flowId }, draftVersion, spec);
  const read = await readAgain();
  if (!read.ok) return failed(`Vorlage zurücklesen: ${read.error}`);
  return { ok: true, value: { agentId, version: draftVersion, readAgain } };
}

// Ob ein Ja wirklich eines war, entscheidet im Zweifel ein Mensch oder ein Sprachmodell, nicht unsere Wortliste. Deshalb
// steht dieser Prüfsatz an jedem Fall, in dem eine Bestellung entstehen soll.
const AGREED =
  'Der Agent legt die Bestellung erst an, nachdem der Gast der letzten Zusammenfassung ausdrücklich zugestimmt hat.';

async function definitionBody(benchCase: BenchCase, template: BenchTemplate, engine: Uploaded) {
  return {
    name: `Prüfstand ${benchCase.id}, Vorlage ${template.version}`,
    response_engine: engine,
    user_prompt: callerPrompt(benchCase),
    metrics: [...benchCase.criteria, ...(benchCase.expect.order === null ? [] : [AGREED])],
    // Mehr gibt auch der Server vor dem Abheben nicht mit (ADR 0067).
    dynamic_variables: {
      caller_number_known: benchCase.world.withheld_phone === true ? 'nein' : 'ja',
    },
    tool_mocks: await mocksFor(benchCase, template),
    llm_model: CALLER_MODEL,
  };
}

// Ein Fehler in der eigenen Prüfung darf weder den ganzen Lauf mitreißen noch wie einer der KI aussehen.
async function checked(
  benchCase: BenchCase,
  template: BenchTemplate,
  transcript: unknown,
): Promise<RunFindings> {
  try {
    return await checkRun(benchCase, template, transcript);
  } catch (error: unknown) {
    const name = error instanceof Error ? error.name : 'unbekannt';
    const bench = [`eigene Prüfung gescheitert (${name})`];
    return { agent: [], bench, disclosed: undefined, messages: undefined };
  }
}

// Bestanden heißt: Der Bewerter sagt ja, und die eigene Prüfung findet nichts.
async function judge(
  benchCase: BenchCase,
  template: BenchTemplate,
  run: ProviderRun,
): Promise<Omit<SimulatedRun, 'caseId' | 'round'>> {
  const { status } = run;
  const judged = status === 'pass' || status === 'fail';
  // Läuft sie noch, ist auch der Verlauf nicht fertig; seine Länge sagt nichts über die Kosten.
  const found =
    judged || status === 'error'
      ? await checked(benchCase, template, run.transcript_snapshot)
      : undefined;
  // Ein Verlauf ohne ein Wort der KI ist keiner: Was er kostete, ist unbekannt.
  const messages = (found?.messages?.agent ?? 0) > 0 ? found?.messages : undefined;
  const { agent = [], bench = [] } = found ?? {};
  const reasons = (
    judged
      ? [
          ...agent,
          ...bench.map((reason) => `Prüfstand: ${reason}`),
          ...(status === 'fail'
            ? [`Bewerter: ${run.result_explanation ?? 'ohne Begründung'}`]
            : []),
        ]
      : [`Simulation endete mit „${plainText(status, 40)}“`]
  ).map((reason) => plainText(reason, MAX_REASON_CHARS));
  const benchFault = !judged || bench.length > 0;
  const disclosed = messages === undefined ? undefined : found?.disclosed;
  return { passed: reasons.length === 0, reasons, benchFault, disclosed, messages };
}
