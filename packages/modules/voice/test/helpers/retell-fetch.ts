// Nachbildung der Verwaltungs-API von Retell für die Tests des Adapters, als `fetch`. Sie hält Abläufe und Agenten mit
// Versionen wie Retell (Doku `retell-ai/doku/api-references`): Anlegen gibt Version 0 als Entwurf, Veröffentlichen
// markiert eine Version, ein neuer Entwurf entsteht aus einer Basis-Version und bekommt eine eigene Ablauf-Version.
// Eine veröffentlichte Agent-Version und die Ablauf-Version, auf die sie zeigt, lassen sich nicht mehr ändern (400). Ein
// PATCH ändert nur die gesendeten Felder, alles andere bleibt. Beim Lesen ergänzt sie Standardwerte, wo ein Feld fehlt,
// wie Retell es tut. Antworten lassen sich je Anfrage ersetzen, um Fehler einzuspielen. Erfundene Kennungen, kein Netz.

export const RETELL_ORIGIN = 'https://api.retellai.com';
export const ADMIN_KEY = 'key_unecht_verwaltung_0123456789abcdef';

export interface RetellRequest {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly authorization: string | null;
  readonly contentType: string | null;
  readonly rawBody: string;
  readonly body: unknown;
  readonly signal: AbortSignal | null;
  readonly redirect: RequestInit['redirect'] | null;
}

type Json = Record<string, unknown>;
type Answer = Response | Promise<Response>;
type Match = (request: RetellRequest) => boolean;

interface AgentVersion {
  body: Json;
  published: boolean;
  // Die Version, aus der dieser Entwurf entstand; fehlt bei Version 0.
  base?: number;
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function retellError(status: number, message: string): Response {
  return json(status, { status: 'error', message });
}

export const CANNOT_FIND_ASSET = 'Cannot find requested asset under given api key.';

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordsOf(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

function parseBody(raw: string): unknown {
  if (raw === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch {
    return raw;
  }
}

// Eine leere Liste `required` gibt Retell nicht zurück; das Feld fehlt dann.
function withoutEmptyRequired(tool: Json): Json {
  const parameters = tool['parameters'];
  if (!isRecord(parameters)) return tool;
  const { required, ...rest } = parameters;
  return Array.isArray(required) && required.length === 0 ? { ...tool, parameters: rest } : tool;
}

// Was Retell beim Lesen ergänzt, wo ein Feld fehlt; der Adapter darf daran keine Abweichung sehen. Ein gesetztes Feld
// bleibt, wie es ist, außer einer leeren Liste `required`.
function flowWithDefaults(body: Json): Json {
  return {
    is_transfer_llm: false,
    knowledge_base_ids: [],
    ...body,
    nodes: recordsOf(body['nodes']).map((node) => ({
      display_position: { x: 0, y: 0 },
      ...node,
    })),
    // Ohne gesendete Liste kommt keine zurück.
    ...(Array.isArray(body['tools'])
      ? {
          tools: recordsOf(body['tools']).map((tool) => ({
            args_at_root: false,
            ...withoutEmptyRequired(tool),
          })),
        }
      : {}),
  };
}

function agentWithDefaults(body: Json): Json {
  return {
    voice_temperature: 1,
    voice_speed: 1,
    enable_backchannel: false,
    ...body,
    last_modification_timestamp: 1_796_000_000_000,
  };
}

export class RetellEmulator {
  readonly requests: RetellRequest[] = [];
  readonly flows = new Map<string, Map<number, Json>>();
  readonly agents = new Map<string, Map<number, AgentVersion>>();
  private readonly overrides: { match: Match; answer: () => Answer; once: boolean }[] = [];
  // Schalter für den Fall, vor dem der Adapter schützt: Ein neuer Entwurf bekäme keine eigene Ablauf-Version, sondern
  // teilte die der veröffentlichten Version, und Retell ließe sie ändern. Standard: eigene Ablauf-Version je Entwurf.
  newDraftKeepsFlowVersion = false;
  // Einträge je Seite von `list-agent-versions`, höchstens das angefragte `limit`.
  listPageSize = 1000;
  private counter = 0;

  private readonly key: string;

  constructor(key: string = ADMIN_KEY) {
    this.key = key;
  }

  // Die nächste passende Anfrage bekommt diese Antwort statt der nachgebildeten.
  respondOnce(match: Match, answer: () => Answer): void {
    this.overrides.push({ match, answer, once: true });
  }

  // Jede passende Anfrage bekommt diese Antwort.
  respondAlways(match: Match, answer: () => Answer): void {
    this.overrides.push({ match, answer, once: false });
  }

  // Legt Ablauf und Agent an, ohne dass eine Anfrage mitgeschrieben wird; für Tests, die erst danach beginnen.
  seed(flow: Json, agent: Json): { readonly agentId: string; readonly flowId: string } {
    const flowId = this.newId('conversation_flow');
    this.flows.set(flowId, new Map([[0, structuredClone(flow)]]));
    const agentId = this.newId('agent');
    const body = {
      ...structuredClone(agent),
      response_engine: { type: 'conversation-flow', conversation_flow_id: flowId, version: 0 },
    };
    this.agents.set(agentId, new Map([[0, { body, published: false }]]));
    return { agentId, flowId };
  }

  // Ändert den gespeicherten Stand von außen, wie eine Hand im Dashboard.
  tamperFlow(flowId: string, version: number, mutate: (flow: Json) => void): void {
    const flow = this.flows.get(flowId)?.get(version);
    if (flow === undefined) throw new Error('Testaufbau: Ablauf-Version fehlt');
    mutate(flow);
  }

  tamperAgent(agentId: string, version: number, mutate: (agent: Json) => void): void {
    const agent = this.agents.get(agentId)?.get(version);
    if (agent === undefined) throw new Error('Testaufbau: Agent-Version fehlt');
    mutate(agent.body);
  }

  agentVersion(agentId: string, version: number): AgentVersion | undefined {
    return this.agents.get(agentId)?.get(version);
  }

  flowVersion(flowId: string, version: number): Json | undefined {
    return this.flows.get(flowId)?.get(version);
  }

  // Die Ablauf-Version, auf die eine Agent-Version zeigt.
  flowVersionOf(agentId: string, version: number): number | undefined {
    const engine = this.agents.get(agentId)?.get(version)?.body['response_engine'];
    return isRecord(engine) && typeof engine['version'] === 'number'
      ? engine['version']
      : undefined;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(urlOf(input));
    const rawBody = typeof init?.body === 'string' ? init.body : '';
    const request: RetellRequest = {
      method: (init?.method ?? 'GET').toUpperCase(),
      url: url.href,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      authorization: headerOf(init, 'authorization'),
      contentType: headerOf(init, 'content-type'),
      rawBody,
      body: parseBody(rawBody),
      signal: init?.signal ?? null,
      redirect: init?.redirect ?? null,
    };
    this.requests.push(request);
    const index = this.overrides.findIndex((override) => override.match(request));
    const override = this.overrides[index];
    if (override !== undefined) {
      if (override.once) this.overrides.splice(index, 1);
      return override.answer();
    }
    if (url.origin !== RETELL_ORIGIN) return retellError(404, 'unknown host');
    if (request.authorization !== `Bearer ${this.key}`) {
      return retellError(401, 'API key is missing or invalid.');
    }
    return this.answer(request);
  };

  private newId(prefix: string): string {
    this.counter += 1;
    return `${prefix}_unecht${String(this.counter).padStart(6, '0')}`;
  }

  private answer(request: RetellRequest): Response {
    const [, action = '', id = ''] = request.path.split('/');
    const body = isRecord(request.body) ? request.body : {};
    const route = `${request.method} /${action}`;
    switch (route) {
      case 'POST /create-conversation-flow':
        return this.createFlow(body);
      case 'POST /create-agent':
        return this.createAgent(body);
      case 'GET /get-agent':
        return this.getAgent(id, request.query['version']);
      case 'GET /list-agent-versions':
        return this.listVersions(id, request.query['limit'], request.query['pagination_key']);
      case 'GET /get-conversation-flow':
        return this.getFlow(id, request.query['version']);
      case 'POST /create-agent-version':
        return this.createAgentVersion(id, body);
      case 'PATCH /update-conversation-flow':
        return this.updateFlow(id, request.query['version'], body);
      case 'PATCH /update-agent':
        return this.updateAgent(id, request.query['version'], body);
      case 'POST /publish-agent-version':
        return this.publish(id, body);
      case 'DELETE /delete-conversation-flow':
        return this.deleteFlow(id, request.query['force_delete']);
      default:
        return retellError(404, 'The requested resource was not found.');
    }
  }

  private createFlow(body: Json): Response {
    const flowId = this.newId('conversation_flow');
    this.flows.set(flowId, new Map([[0, structuredClone(body)]]));
    return json(201, { ...flowWithDefaults(body), conversation_flow_id: flowId, version: 0 });
  }

  private createAgent(body: Json): Response {
    const engine = body['response_engine'];
    if (!isRecord(engine) || typeof engine['conversation_flow_id'] !== 'string') {
      return retellError(400, 'response_engine is required');
    }
    if (!this.flows.has(engine['conversation_flow_id'])) return retellError(422, CANNOT_FIND_ASSET);
    const agentId = this.newId('agent');
    this.agents.set(agentId, new Map([[0, { body: structuredClone(body), published: false }]]));
    return json(201, {
      ...agentWithDefaults(body),
      agent_id: agentId,
      version: 0,
      is_published: false,
    });
  }

  private latest<T>(versions: Map<number, T>): number {
    return Math.max(...versions.keys());
  }

  private pick<T>(versions: Map<number, T> | undefined, version: string | undefined) {
    if (versions === undefined) return undefined;
    const n =
      version === undefined || version === 'latest' ? this.latest(versions) : Number(version);
    const value = versions.get(n);
    return value === undefined ? undefined : { n, value };
  }

  // Die neueste veröffentlichte Version eines Agenten, wie `?version=latest_published`.
  private latestPublished(versions: Map<number, AgentVersion> | undefined) {
    const published = [...(versions?.entries() ?? [])].filter(([, agent]) => agent.published);
    const n = Math.max(...published.map(([v]) => v));
    const value = versions?.get(n);
    return value === undefined ? undefined : { n, value };
  }

  private getAgent(agentId: string, version: string | undefined): Response {
    const versions = this.agents.get(agentId);
    const found =
      version === 'latest_published'
        ? this.latestPublished(versions)
        : this.pick(versions, version);
    if (found === undefined) return retellError(422, CANNOT_FIND_ASSET);
    return json(200, {
      ...agentWithDefaults(found.value.body),
      agent_id: agentId,
      version: found.n,
      is_published: found.value.published,
    });
  }

  // Zusammenfassungen der Versionen, neueste zuerst, in Seiten; der Schlüssel der nächsten Seite ist ihr Anfang.
  private listVersions(
    agentId: string,
    limit: string | undefined,
    key: string | undefined,
  ): Response {
    const versions = this.agents.get(agentId);
    if (versions === undefined) return retellError(404, 'The requested resource was not found.');
    const all = [...versions.entries()]
      .sort(([a], [b]) => b - a)
      .map(([version, agent]) => ({
        version,
        is_published: agent.published,
        ...(agent.base === undefined ? {} : { base_version: agent.base }),
        last_modification_timestamp: 1_796_000_000_000,
      }));
    const start = key === undefined ? 0 : Number(key);
    const size = Math.min(this.listPageSize, limit === undefined ? 50 : Number(limit));
    const items = all.slice(start, start + size);
    const next = start + size;
    return json(200, {
      items,
      has_more: next < all.length,
      ...(next < all.length ? { pagination_key: String(next) } : {}),
    });
  }

  private getFlow(flowId: string, version: string | undefined): Response {
    const found = this.pick(this.flows.get(flowId), version);
    if (found === undefined) return retellError(422, CANNOT_FIND_ASSET);
    return json(200, {
      ...flowWithDefaults(found.value),
      conversation_flow_id: flowId,
      version: found.n,
    });
  }

  private createAgentVersion(agentId: string, body: Json): Response {
    const versions = this.agents.get(agentId);
    const base = typeof body['base_version'] === 'number' ? body['base_version'] : undefined;
    const baseAgent = base === undefined ? undefined : versions?.get(base);
    if (versions === undefined || baseAgent === undefined) return retellError(404, 'not found');
    const engine = baseAgent.body['response_engine'];
    if (!isRecord(engine) || typeof engine['conversation_flow_id'] !== 'string') {
      return retellError(500, 'broken agent');
    }
    // Der neue Entwurf bekommt eine eigene Ablauf-Version als Kopie der bisherigen; mit dem Schalter teilt er sie.
    const flowVersions = this.flows.get(engine['conversation_flow_id']);
    const baseFlowVersion = Number(engine['version']);
    const baseFlow = flowVersions?.get(baseFlowVersion);
    if (flowVersions === undefined || baseFlow === undefined)
      return retellError(500, 'broken flow');
    const flowVersion = this.newDraftKeepsFlowVersion
      ? baseFlowVersion
      : this.latest(flowVersions) + 1;
    flowVersions.set(flowVersion, structuredClone(baseFlow));
    const version = this.latest(versions) + 1;
    const draft = {
      ...structuredClone(baseAgent.body),
      response_engine: { ...engine, version: flowVersion },
    };
    versions.set(version, {
      body: draft,
      published: false,
      ...(base === undefined ? {} : { base }),
    });
    return json(201, {
      ...agentWithDefaults(draft),
      agent_id: agentId,
      version,
      base_version: base,
      is_published: false,
    });
  }

  // Ist eine veröffentlichte Agent-Version an diese Ablauf-Version gebunden? Mit dem Schalter ließe Retell sie ändern.
  private flowFrozen(flowId: string, version: number): boolean {
    if (this.newDraftKeepsFlowVersion) return false;
    for (const versions of this.agents.values()) {
      for (const agent of versions.values()) {
        const engine = agent.body['response_engine'];
        if (
          agent.published &&
          isRecord(engine) &&
          engine['conversation_flow_id'] === flowId &&
          engine['version'] === version
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private updateFlow(flowId: string, version: string | undefined, body: Json): Response {
    const found = this.pick(this.flows.get(flowId), version);
    if (found === undefined) return retellError(422, CANNOT_FIND_ASSET);
    if (this.flowFrozen(flowId, found.n)) return retellError(400, 'flow version is published');
    const merged = { ...found.value, ...structuredClone(body) };
    this.flows.get(flowId)?.set(found.n, merged);
    return json(200, {
      ...flowWithDefaults(merged),
      conversation_flow_id: flowId,
      version: found.n,
    });
  }

  private updateAgent(agentId: string, version: string | undefined, body: Json): Response {
    const found = this.pick(this.agents.get(agentId), version);
    if (found === undefined) return retellError(422, CANNOT_FIND_ASSET);
    if (found.value.published) return retellError(400, 'agent version is published');
    const merged = { ...found.value.body, ...structuredClone(body) };
    found.value.body = merged;
    return json(200, {
      ...agentWithDefaults(merged),
      agent_id: agentId,
      version: found.n,
      is_published: false,
    });
  }

  private publish(agentId: string, body: Json): Response {
    const version = typeof body['version'] === 'number' ? body['version'] : undefined;
    const agent = version === undefined ? undefined : this.agents.get(agentId)?.get(version);
    if (agent === undefined) return retellError(422, CANNOT_FIND_ASSET);
    agent.published = true;
    // Retell antwortet mit 200 ohne Body.
    return new Response(null, { status: 200 });
  }

  private deleteFlow(flowId: string, force: string | undefined): Response {
    if (!this.flows.has(flowId)) return retellError(422, CANNOT_FIND_ASSET);
    const used = [...this.agents.values()].some((versions) =>
      [...versions.values()].some((agent) => {
        const engine = agent.body['response_engine'];
        return isRecord(engine) && engine['conversation_flow_id'] === flowId;
      }),
    );
    if (used && force !== 'true') return retellError(400, 'flow is in use');
    this.flows.delete(flowId);
    return new Response(null, { status: 204 });
  }
}

// Alle Texte eines Wertes, wo immer sie stehen.
export function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (isRecord(value)) return Object.values(value).flatMap(stringsIn);
  return [];
}

// Alle Zahlen eines Wertes, wo immer sie stehen.
export function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') return [value];
  if (Array.isArray(value)) return value.flatMap(numbersIn);
  if (isRecord(value)) return Object.values(value).flatMap(numbersIn);
  return [];
}

export { isRecord, recordsOf };
