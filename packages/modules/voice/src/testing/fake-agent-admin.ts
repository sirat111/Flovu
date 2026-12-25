import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { AgentSpec, FallbackAgentSpec, VoiceAgentAdminError } from '@fluvo/schemas';
import type {
  VoiceAgentAdmin,
  VoiceAgentAdminFailure,
  VoiceAgentAdminResult,
  VoiceAgentLiveResult,
} from '../agent-admin.js';
import {
  buildFallbackSetup,
  buildRetellSetup,
  checkFallbackSetup,
  checkRetellSetup,
  FALLBACK_TEMPLATE_VERSION,
  menuNamesLeftOut,
  TEMPLATE_VERSION,
} from '../providers/retell/template/index.js';

// Attrappe des Anbieters für Tests und Vorführung: hält dieselben Regeln ein wie der echte Adapter (Prüfliste vor dem
// Senden, Versionen wie beim Anbieter), schreibt jeden Aufruf mit und kann Fehler je Aufruf einspielen, auch solche,
// nach denen die Änderung beim Anbieter trotzdem (ganz oder halb) ausgeführt ist. Ohne Netz und ohne Uhr: Eine Frist
// zum Schreiben nimmt sie an, prüft sie aber nicht. Dieselbe Attrappe gibt es für den Notfall-Agenten
// (`createFakeFallbackAgentAdmin`), mit dessen Vorlage und Prüfliste; `S` ist die Beschreibung des Agenten.

export type FakeAgentAdminMethod =
  'createAgent' | 'writeDraft' | 'publish' | 'readBack' | 'checkPublished' | 'checkLive';

export interface FakeAdminCall<S> {
  readonly method: FakeAgentAdminMethod;
  // Agent beim Anbieter; beim Anlegen erst nach Erfolg bekannt, sonst `null`.
  readonly agentId: string | null;
  readonly spec: S | null;
  readonly version: number | null;
  // Antwort des Prüfers zum Zeitpunkt des Aufrufs; ohne Prüfer `false`.
  readonly inTransaction: boolean;
}

export type FakeAgentAdminCall = FakeAdminCall<AgentSpec>;
export type FakeFallbackAgentAdminCall = FakeAdminCall<FallbackAgentSpec>;

// Stand eines Agenten bei der Attrappe.
export interface FakeState<S> {
  readonly agentId: string;
  readonly flowId: string;
  // Neueste Version des Agenten.
  readonly latestVersion: number;
  readonly publishedVersions: readonly number[];
  // Zuletzt geschriebener Stand je Version: am Agenten und im Ablauf. Nach einem halben Schreiben weichen sie ab.
  readonly specs: ReadonlyMap<number, S>;
  readonly flowSpecs: ReadonlyMap<number, S>;
}

export type FakeAgentState = FakeState<AgentSpec>;

export interface FakeFailureOptions {
  readonly httpStatus?: number;
  // Die Änderung ist beim Anbieter trotz des Fehlers ausgeführt: `true` ganz (Anlegen, Schreiben, Veröffentlichen),
  // `flow_only` nur der Ablauf eines Entwurfs, nicht der Agent.
  readonly takesEffect?: true | 'flow_only';
}

export interface FakeAgentAdminOptions {
  // Prüfer, ob gerade eine Datenbank-Transaktion offen ist; wird bei jedem Aufruf gefragt.
  readonly inTransaction?: () => Promise<boolean>;
}

export interface FakeAdmin<S> extends VoiceAgentAdmin<S> {
  readonly calls: readonly FakeAdminCall<S>[];
  // Die Frist jedes Schreibens eines Entwurfs, in Millisekunden seit 1970; ohne Frist `undefined`.
  readonly deadlines: readonly (number | undefined)[];
  // Der nächste Aufruf dieser Methode scheitert mit diesem Code; mehrfach aufgerufen, der Reihe nach.
  failNext(
    method: FakeAgentAdminMethod,
    error: VoiceAgentAdminError,
    options?: FakeFailureOptions,
  ): void;
  // Läuft während des nächsten Aufrufs dieser Methode, bevor er antwortet; einmal.
  duringNext(method: FakeAgentAdminMethod, hook: () => Promise<void>): void;
  agent(agentId: string): FakeState<S> | undefined;
  // Ändert eine Version von außen, wie eine Hand im Dashboard: Agent und Ablauf tragen danach diesen Stand. Kein Aufruf.
  tamper(agentId: string, version: number, spec: S): void;
  // Veröffentlicht außerhalb von fluvo eine neue Version mit dem Stand der neuesten. Kein Aufruf.
  publishForeign(agentId: string): void;
}

export type FakeAgentAdmin = FakeAdmin<AgentSpec>;
export type FakeFallbackAgentAdmin = FakeAdmin<FallbackAgentSpec>;

interface MutableAgent<S> {
  readonly agentId: string;
  readonly flowId: string;
  latestVersion: number;
  readonly publishedVersions: number[];
  readonly specs: Map<number, S>;
  readonly flowSpecs: Map<number, S>;
}

interface Failure {
  readonly error: VoiceAgentAdminError;
  readonly options: FakeFailureOptions;
}

const fail = (error: VoiceAgentAdminError): VoiceAgentAdminFailure => ({ ok: false, error });

// Fehler, nach denen der Anbieter eine Änderung trotzdem ausgeführt haben kann.
const UNCLEAR: ReadonlySet<VoiceAgentAdminError> = new Set([
  'timeout',
  'network',
  'server_error',
  'unexpected_response',
]);

// Wie der Adapter: `uncertain` tragen nur Anlegen und Veröffentlichen, nach einem unklaren Fehler oder wenn die Änderung
// trotzdem ausgeführt ist.
function failed(failure: Failure, changing = false): VoiceAgentAdminFailure {
  const { httpStatus, takesEffect } = failure.options;
  const uncertain = changing && (takesEffect !== undefined || UNCLEAR.has(failure.error));
  return {
    ok: false,
    error: failure.error,
    ...(httpStatus === undefined ? {} : { httpStatus }),
    ...(uncertain ? { uncertain: true } : {}),
  };
}

// Kennungen im Format des Anbieters, über alle Attrappen eindeutig: Die Agent-ID ist in der Datenbank global eindeutig.
const newId = (prefix: string): string => `${prefix}_${randomUUID().replaceAll('-', '')}`;

const passesChecklist = (spec: AgentSpec): boolean =>
  checkRetellSetup(buildRetellSetup(spec)).length === 0;

const passesFallbackChecklist = (spec: FallbackAgentSpec): boolean =>
  checkFallbackSetup(buildFallbackSetup(spec), {
    restaurantName: spec.restaurant_name,
    transferNumber: spec.transfer_number,
  }).length === 0;

// Gegenprobe gegen den geschriebenen Stand: Agent und Ablauf müssen beide dem Soll entsprechen.
function compare<S>(
  agent: MutableAgent<S> | undefined,
  version: number,
  spec: S,
): VoiceAgentAdminResult<Record<never, never>> {
  const written = agent?.specs.get(version);
  const flow = agent?.flowSpecs.get(version);
  if (written === undefined || flow === undefined) return fail('not_found');
  return isDeepStrictEqual(written, spec) && isDeepStrictEqual(flow, spec)
    ? { ok: true }
    : fail('verify_mismatch');
}

// Was live ist, wie der Adapter: unbekannte Version `not_found`, eine neuere oder keine veröffentlicht
// `foreign_publish`, sonst die Gegenprobe.
function liveOf<S>(
  agent: MutableAgent<S> | undefined,
  version: number,
  spec: S,
): VoiceAgentLiveResult {
  if (agent === undefined || !agent.specs.has(version)) return fail('not_found');
  const newer = agent.publishedVersions.some((v) => v > version);
  if (newer || !agent.publishedVersions.includes(version)) {
    return { ok: false, error: 'foreign_publish' };
  }
  return compare(agent, version, spec);
}

function tamperWith<S>(agent: MutableAgent<S> | undefined, version: number, spec: S): void {
  if (agent === undefined || !agent.specs.has(version)) {
    throw new Error('tamper: Agent oder Version unbekannt');
  }
  agent.specs.set(version, spec);
  agent.flowSpecs.set(version, spec);
}

function publishForeignOn<S>(agent: MutableAgent<S> | undefined): void {
  const latest = agent?.specs.get(agent.latestVersion);
  const latestFlow = agent?.flowSpecs.get(agent.latestVersion);
  if (agent === undefined || latest === undefined || latestFlow === undefined) {
    throw new Error('publishForeign: Agent unbekannt');
  }
  agent.latestVersion += 1;
  agent.specs.set(agent.latestVersion, latest);
  agent.flowSpecs.set(agent.latestVersion, latestFlow);
  agent.publishedVersions.push(agent.latestVersion);
}

export function createFakeAgentAdmin(options: FakeAgentAdminOptions = {}): FakeAgentAdmin {
  return createFakeAdmin(TEMPLATE_VERSION, passesChecklist, menuNamesLeftOut, options);
}

export function createFakeFallbackAgentAdmin(
  options: FakeAgentAdminOptions = {},
): FakeFallbackAgentAdmin {
  return createFakeAdmin(FALLBACK_TEMPLATE_VERSION, passesFallbackChecklist, () => false, options);
}

function createFakeAdmin<S>(
  templateVersion: number,
  passes: (spec: S) => boolean,
  leftOut: (spec: S) => boolean,
  options: FakeAgentAdminOptions,
): FakeAdmin<S> {
  const calls: FakeAdminCall<S>[] = [];
  const deadlines: (number | undefined)[] = [];
  const failures = new Map<FakeAgentAdminMethod, Failure[]>();
  const hooks = new Map<FakeAgentAdminMethod, () => Promise<void>>();
  const agents = new Map<string, MutableAgent<S>>();

  // Gemeinsamer Anfang jedes Aufrufs: Prüfer fragen, Haken laufen lassen, eingespielten Fehler holen.
  async function begin(method: FakeAgentAdminMethod): Promise<{
    readonly inTransaction: boolean;
    readonly failure: Failure | undefined;
  }> {
    const inTransaction =
      options.inTransaction === undefined ? false : await options.inTransaction();
    const hook = hooks.get(method);
    if (hook !== undefined) {
      hooks.delete(method);
      await hook();
    }
    return { inTransaction, failure: failures.get(method)?.shift() };
  }

  const record = (call: FakeAdminCall<S>): void => {
    calls.push(call);
  };

  return {
    provider: 'retell',
    templateVersion,
    menuNamesLeftOut: leftOut,
    calls,
    deadlines,

    failNext(method, error, failOptions = {}) {
      const queue = failures.get(method) ?? [];
      queue.push({ error, options: failOptions });
      failures.set(method, queue);
    },

    duringNext(method, hook) {
      hooks.set(method, hook);
    },

    agent(agentId) {
      const found = agents.get(agentId);
      if (found === undefined) return undefined;
      return {
        agentId: found.agentId,
        flowId: found.flowId,
        latestVersion: found.latestVersion,
        publishedVersions: [...found.publishedVersions],
        specs: new Map(found.specs),
        flowSpecs: new Map(found.flowSpecs),
      };
    },

    async createAgent(spec) {
      const { inTransaction, failure } = await begin('createAgent');
      const created =
        (failure === undefined || failure.options.takesEffect !== undefined) && passes(spec);
      const agentId = created ? newId('agent') : null;
      record({
        method: 'createAgent',
        agentId: failure === undefined ? agentId : null,
        spec,
        version: null,
        inTransaction,
      });
      if (agentId === null)
        return failure === undefined ? fail('setup_rejected') : failed(failure, true);
      const flowId = newId('conversation_flow');
      agents.set(agentId, {
        agentId,
        flowId,
        latestVersion: 0,
        publishedVersions: [],
        specs: new Map([[0, spec]]),
        flowSpecs: new Map([[0, spec]]),
      });
      if (failure !== undefined)
        return { ...failed(failure, true), leftovers: { flowId, agentId } };
      return { ok: true, agentId, flowId, draftVersion: 0 };
    },

    async writeDraft(ref, spec, writeOptions = {}) {
      const { inTransaction, failure } = await begin('writeDraft');
      deadlines.push(writeOptions.deadlineMs);
      record({ method: 'writeDraft', agentId: ref.agentId, spec, version: null, inTransaction });
      if (failure !== undefined && failure.options.takesEffect === undefined)
        return failed(failure);
      if (!passes(spec)) return fail('setup_rejected');
      const agent = agents.get(ref.agentId);
      if (agent === undefined) return fail('not_found');
      // Wie beim Anbieter: Eine veröffentlichte Version bleibt, geschrieben wird in einen neuen Entwurf.
      if (agent.publishedVersions.includes(agent.latestVersion)) {
        agent.latestVersion += 1;
        agent.specs.set(agent.latestVersion, agent.specs.get(agent.latestVersion - 1) ?? spec);
        agent.flowSpecs.set(
          agent.latestVersion,
          agent.flowSpecs.get(agent.latestVersion - 1) ?? spec,
        );
      }
      agent.flowSpecs.set(agent.latestVersion, spec);
      if (failure?.options.takesEffect === 'flow_only') return failed(failure);
      agent.specs.set(agent.latestVersion, spec);
      if (failure !== undefined) return failed(failure);
      return { ok: true, draftVersion: agent.latestVersion };
    },

    async publish(ref, version) {
      const { inTransaction, failure } = await begin('publish');
      record({ method: 'publish', agentId: ref.agentId, spec: null, version, inTransaction });
      if (failure !== undefined && failure.options.takesEffect === undefined)
        return failed(failure, true);
      const agent = agents.get(ref.agentId);
      if (agent === undefined || !agent.specs.has(version)) return fail('not_found');
      if (!agent.publishedVersions.includes(version)) agent.publishedVersions.push(version);
      if (failure !== undefined) return failed(failure, true);
      return { ok: true, publishedVersion: version };
    },

    async readBack(ref, version, spec) {
      const { inTransaction, failure } = await begin('readBack');
      record({ method: 'readBack', agentId: ref.agentId, spec, version, inTransaction });
      if (failure !== undefined) return failed(failure);
      return compare(agents.get(ref.agentId), version, spec);
    },

    async checkPublished(ref, version) {
      const { inTransaction, failure } = await begin('checkPublished');
      record({
        method: 'checkPublished',
        agentId: ref.agentId,
        spec: null,
        version,
        inTransaction,
      });
      if (failure !== undefined) return failed(failure);
      const agent = agents.get(ref.agentId);
      if (agent === undefined || !agent.specs.has(version)) return fail('not_found');
      return agent.publishedVersions.includes(version) ? { ok: true } : fail('verify_mismatch');
    },

    async checkLive(ref, version, spec) {
      const { inTransaction, failure } = await begin('checkLive');
      record({ method: 'checkLive', agentId: ref.agentId, spec, version, inTransaction });
      if (failure !== undefined) return failed(failure);
      return liveOf(agents.get(ref.agentId), version, spec);
    },

    tamper(agentId, version, spec) {
      tamperWith(agents.get(agentId), version, spec);
    },

    publishForeign(agentId) {
      publishForeignOn(agents.get(agentId));
    },
  };
}
