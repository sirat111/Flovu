import {
  RETELL_ASSET_NOT_FOUND_MESSAGE,
  RETELL_ORDER_ONLY_AGENT_FIELDS,
  RETELL_ORDER_ONLY_FLOW_FIELDS,
  RetellAgentIdSchema,
  RetellAgentStateSchema,
  RetellAgentVersionPageSchema,
  RetellAgentVersionSchema,
  RetellErrorBodySchema,
  RetellFlowVersionSchema,
  type AgentSpec,
  type FallbackAgentSpec,
  type RetellAgentState,
  type RetellAgentVersion,
  type RetellAgentVersionSummary,
  type RetellSetup,
  type RetellSharedSetup,
  type VoiceAgentAdminError,
} from '@fluvo/schemas';
import type {
  VoiceAgentAdmin,
  VoiceAgentAdminFailure,
  VoiceAgentAdminResult,
  VoiceAgentLeftovers,
  VoiceAgentLiveResult,
  VoiceAgentRef,
  VoiceFallbackAgentAdmin,
  WriteDraftOptions,
} from '../../agent-admin.js';
import {
  buildFallbackSetup,
  buildRetellSetup,
  checkFallbackSetup,
  checkRetellSetup,
  FALLBACK_TEMPLATE_VERSION,
  menuNamesLeftOut,
  TEMPLATE_VERSION,
} from './template/index.js';

// Verwaltung der Agenten bei Retell hinter `VoiceAgentAdmin`, über ein hereingereichtes `fetch`. Der Schlüssel ist ein
// Geheimnis: nie in Ergebnis, Fehler oder Logzeile.
//
// Jede Anfrage hat eine Frist, folgt keiner Umleitung, liest höchstens 2 MiB Antwort und läuft durch einen Begrenzer je
// Prozess (50 Anfragen je 10 s; darüber `rate_limited`, ohne zu senden). Lesen (GET) und Ändern mit ausdrücklicher
// Version (PATCH) sind wiederholbar und werden bei Server-, Netz- oder Fristfehler genau einmal wiederholt; Anlegen und
// Veröffentlichen (POST) nie. Fehler kommen als Code mit HTTP-Status zurück, nie mit dem Text von Retell. Ein Fehler,
// der weder Frist noch Netz ist, ist einer im Code: Er wird geworfen, nicht als Netzfehler wiederholt.

export const RETELL_ADMIN_BASE_URL = 'https://api.retellai.com';

export interface RetellAgentAdminConfig {
  readonly apiKey: string;
  readonly fetch: typeof fetch;
  // Uhr in Millisekunden, für den Begrenzer und die Frist beim Schreiben.
  readonly now: () => number;
  // Frist je Anfrage; ohne Angabe 10 s.
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const LIMIT_REQUESTS = 50;
const LIMIT_WINDOW_MS = 10_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
// Seiten der Versionsliste, je bis zu 1000 Einträge; mehr gilt als unerwartete Antwort.
const LIST_LIMIT = 1000;
const MAX_LIST_PAGES = 10;

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export type Answer = { readonly ok: true; readonly body: unknown } | VoiceAgentAdminFailure;

function failure(error: VoiceAgentAdminError, httpStatus?: number): VoiceAgentAdminFailure {
  return httpStatus === undefined ? { ok: false, error } : { ok: false, error, httpStatus };
}

// Der Inhalt einer Antwort bis zur Grenze; `undefined`, wenn er größer ist.
async function textOf(response: Response): Promise<string | undefined> {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return text + decoder.decode();
    size += chunk.value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
}

type Body = { readonly ok: true; readonly body: unknown } | { readonly ok: false };

async function bodyOf(response: Response): Promise<Body> {
  const text = await textOf(response);
  if (text === undefined) return { ok: false };
  if (text === '') return { ok: true, body: undefined };
  try {
    const parsed: unknown = JSON.parse(text);
    return { ok: true, body: parsed };
  } catch (error) {
    // Kein JSON: Der Inhalt wird nicht gebraucht, nur dass es keines ist.
    if (error instanceof SyntaxError) return { ok: true, body: text };
    throw error;
  }
}

function errorOf(status: number, body: unknown): VoiceAgentAdminError {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404) return 'not_found';
  // Retell hat die Anfrage nicht rechtzeitig gelesen: wiederholbar wie eine eigene Frist.
  if (status === 408) return 'timeout';
  if (status === 422) {
    const message = RetellErrorBodySchema.safeParse(body);
    return message.success && message.data.message === RETELL_ASSET_NOT_FOUND_MESSAGE
      ? 'not_found'
      : 'invalid_request';
  }
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server_error';
  if (status >= 400) return 'invalid_request';
  return 'unexpected_response';
}

export const RETRYABLE: ReadonlySet<VoiceAgentAdminError> = new Set([
  'server_error',
  'network',
  'timeout',
]);

// Nach diesen Fehlern eines ändernden Aufrufs kann Retell ihn trotzdem ausgeführt haben.
const UNCLEAR: ReadonlySet<VoiceAgentAdminError> = new Set([
  'server_error',
  'network',
  'timeout',
  'unexpected_response',
]);

// Abgebrochen von der eigenen Frist. Ein `TypeError` ist, was `fetch` bei Netzfehlern wirft (auch bei einer
// abgelehnten Umleitung); alles andere ist ein Fehler im Code.
const isAbort = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

// Retell gibt eine leere Liste der Pflichtangaben eines Werkzeugs (`required`) nicht zurück. Nur dort heißt „fehlt“
// dasselbe wie „leer“ (JSON-Schema); fehlte etwa `webhook_events`, schickte Retell seine Standard-Ereignisse.
const isDroppedEmptyRequired = (key: string, sent: unknown, read: unknown): boolean =>
  key === 'required' && Array.isArray(sent) && sent.length === 0 && read === undefined;

// Der Platz in der Ansicht des Dashboards. Auf das Gespräch wirkt er nicht; ein verschobener Knoten ist keine Abweichung.
const VIEW_ONLY: ReadonlySet<string> = new Set(['display_position', 'begin_tag_display_position']);

// Eine Kommazahl (etwa die Wartezeit 0,9) kann Retell als einfache Gleitkommazahl speichern und als 0.8999999761…
// zurückgeben. Zahlen gelten deshalb als gleich, wenn sie sich um weniger als diese Schranke unterscheiden; ganze Zahlen
// wie Fristen in Millisekunden trennt sie weiter.
const NUMBER_TOLERANCE = 1e-6;

// Sendet fluvo nur Felder, die gleich zurückkommen müssen: Jeder gesendete Wert muss beim Lesen gleich sein, zusätzliche
// Felder und Standardwerte von Retell zählen hier nicht (fremde Texte findet `hasForeignText`). Listen müssen gleich
// lang sein.
function sentMatches(sent: unknown, read: unknown): boolean {
  if (Array.isArray(sent)) {
    return (
      Array.isArray(read) &&
      sent.length === read.length &&
      sent.every((entry, i) => sentMatches(entry, read[i]))
    );
  }
  if (typeof sent === 'object' && sent !== null) {
    if (typeof read !== 'object' || read === null || Array.isArray(read)) return false;
    const readFields = new Map(Object.entries(read));
    return Object.entries(sent).every(
      ([key, value]) =>
        value === undefined ||
        VIEW_ONLY.has(key) ||
        isDroppedEmptyRequired(key, value, readFields.get(key)) ||
        sentMatches(value, readFields.get(key)),
    );
  }
  if (typeof sent === 'number' && typeof read === 'number') {
    return Math.abs(sent - read) < NUMBER_TOLERANCE;
  }
  return sent === read;
}

// Was fluvo nie setzt und deshalb fehlen oder leer sein muss; stünde es da, wirkte es neben der Vorlage. Aus der
// Prüfliste (`template/check.ts`): Regel `greeting` (keine Begrüßung am Agenten), `webhook` (keine Auswertung nach dem
// Anruf), `flex_mode`; dazu Wissensdatenbank, MCP-Server und Bausteine, die die Vorlage nie baut.
// Am Agenten zusätzlich Werkzeuge vor und nach der Sitzung (Daten an fremde Adressen), Ersatzstimmen (weitere
// Anbieter) und alles, was der KI im Dashboard Worte oder Anweisungen mitgibt; je Knoten Werkzeuge, Wissensdatenbank,
// Beispielgespräche und eine globale Einstellung, wo fluvo keine sendet. Die Erkennung von Mailbox und Telefonmenü steht
// hier nicht: Welche Vorgabe ein über die Schnittstelle angelegter Agent bekommt, lässt Retells Doku offen; ein Text
// darin fällt über `hasForeignText` auf.
const NEVER_SET_AGENT = [
  'post_call_analysis_data',
  'pre_session_tools',
  'post_session_tools',
  'fallback_voice_ids',
  'handbook_config',
  'expressive_mode_prompt',
  'enable_colloquial_model',
  'pronunciation_dictionary',
  'call_screening_option',
  'is_public',
] as const;
const NEVER_SET_FLOW = ['flex_mode', 'knowledge_base_ids', 'mcps', 'components'] as const;
const NEVER_SET_NODE = [
  'tools',
  'knowledge_base_ids',
  'global_node_setting',
  'finetune_conversation_examples',
  'finetune_transition_examples',
] as const;
// Wer diese Felder nicht sendet, darf dort auch nichts Fremdes stehen haben.
const ORDER_ONLY_AGENT = Object.keys(RETELL_ORDER_ONLY_AGENT_FIELDS);
const ORDER_ONLY_FLOW = Object.keys(RETELL_ORDER_ONLY_FLOW_FIELDS);

// Felder, deren Text im Gespräch nicht wirkt: Namen und Notizen fürs Dashboard, die Liste der Betonungen, die Retell
// der Stimme vorgibt, und die Begrüßung, die ein Sprachagent nicht kennt.
const WITHOUT_EFFECT: ReadonlySet<string> = new Set([
  ...VIEW_ONLY,
  'name',
  'notes',
  'version_title',
  'version_description',
  'assigned_tags',
  'expressive_emotion_tags',
  'begin_message',
]);

const isOff = (value: unknown): boolean =>
  value === undefined || value === null || value === false || value === '';

// Ein Objekt, in dem alles ausgeschaltet ist, gilt als leer. Ein leeres Objekt darin nicht: So schaltet Retell einen
// Handbuch-Text mit seinem eigenen Wortlaut ein.
function isUnset(value: unknown): boolean {
  if (isOff(value)) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object' && value !== null) return Object.values(value).every(isOff);
  return false;
}

// Freitext: eine Zeichenkette mit mehr als einem Wort, gleich wie tief sie steckt. Codes, Kennungen und Adressen
// enthalten kein Leerzeichen.
function holdsFreeText(value: unknown): boolean {
  if (typeof value === 'string') return /\S\s+\S/.test(value);
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value).some(holdsFreeText);
}

// Ein Text, den fluvo nicht gesendet hat, in einem Feld, das hier niemand kennt: Führt Retell ein neues Textfeld ein und
// trägt dort jemand etwas ein, fällt es auf, ohne dass es oben stehen muss.
function hasForeignText(sent: unknown, read: unknown): boolean {
  if (Array.isArray(sent) && Array.isArray(read)) {
    return read.some((entry: unknown, i) => hasForeignText(sent[i], entry));
  }
  const sentFields = fieldsOf(sent);
  return [...fieldsOf(read)].some(([key, value]) => {
    if (WITHOUT_EFFECT.has(key)) return false;
    const own = sentFields.get(key);
    return own === undefined ? holdsFreeText(value) : hasForeignText(own, value);
  });
}

function fieldsOf(value: unknown): Map<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : new Map();
}

function neverSet(read: unknown, fields: readonly string[]): boolean {
  if (typeof read !== 'object' || read === null) return false;
  const values = fieldsOf(read);
  return fields.every((field) => isUnset(values.get(field)));
}

// Von diesen Feldern muss fehlen oder leer sein, was fluvo hier nicht sendet; ein gesendetes prüft `sentMatches`.
function unsentUnset(sent: unknown, read: unknown, fields: readonly string[]): boolean {
  const sentFields = fieldsOf(sent);
  return neverSet(
    read,
    fields.filter((field) => sentFields.get(field) === undefined),
  );
}

// Eine von Hand umgestellte Spracherkennung kann einen anderen Anbieter wählen, also einen neuen
// Unterauftragsverarbeiter (ADR 0068, Nachtrag „Version 11“). Wo fluvo keine sendet, gilt nur Retells Standard, auch
// ausgeschrieben; eine gesendete prüft `sentMatches`.
const DEFAULT_STT_MODE = 'fast';
function keepsRecognition(sent: unknown, read: unknown): boolean {
  const mode = fieldsOf(read).get('stt_mode');
  return fieldsOf(sent).get('stt_mode') !== undefined || isUnset(mode) || mode === DEFAULT_STT_MODE;
}

// Je Knoten: Was fluvo an diesem Knoten nicht sendet, muss beim Lesen fehlen oder leer sein. Die Reihenfolge der
// Knoten prüft schon `sentMatches`.
function nodesClean(sentFlow: unknown, readFlow: unknown): boolean {
  const sentNodes = fieldsOf(sentFlow).get('nodes');
  const readNodes = fieldsOf(readFlow).get('nodes');
  if (!Array.isArray(sentNodes) || !Array.isArray(readNodes)) return false;
  return readNodes.every((node: unknown, i) => {
    return unsentUnset(sentNodes[i], node, NEVER_SET_NODE) && keepsRecognition(sentNodes[i], node);
  });
}

function agentBody(setup: RetellSharedSetup, flowId: string, flowVersion: number) {
  return {
    ...setup.agent,
    response_engine: {
      type: 'conversation-flow',
      conversation_flow_id: flowId,
      version: flowVersion,
    },
  };
}

const pointsAt = (agent: RetellAgentVersion, ref: VoiceAgentRef): boolean =>
  agent.agent_id === ref.agentId && agent.response_engine.conversation_flow_id === ref.flowId;

const enc = encodeURIComponent;

function readAgentVersion(
  answer: Answer,
): VoiceAgentAdminResult<{ readonly agent: RetellAgentVersion }> {
  if (!answer.ok) return answer;
  const agent = RetellAgentVersionSchema.safeParse(answer.body);
  return agent.success ? { ok: true, agent: agent.data } : failure('unexpected_response');
}

function readAgentState(
  answer: Answer,
): VoiceAgentAdminResult<{ readonly agent: RetellAgentState }> {
  if (!answer.ok) return answer;
  const agent = RetellAgentStateSchema.safeParse(answer.body);
  return agent.success ? { ok: true, agent: agent.data } : failure('unexpected_response');
}

// Ein ändernder Aufruf ohne klare Antwort: Frist, Netz, Serverfehler, oder eine angenommene (2xx), aber unlesbare
// Antwort.
function unclear(answer: VoiceAgentAdminFailure): boolean {
  if (answer.error === 'unexpected_response') {
    return answer.httpStatus === undefined || (answer.httpStatus >= 200 && answer.httpStatus < 300);
  }
  return UNCLEAR.has(answer.error);
}

// Eine Agenten-Art für diesen Adapter: ihre Vorlagen-Version, ihr Bauer und ihre Prüfliste. Alles andere — die
// Verbindung, der Ablauf aus Anlegen, Schreiben, Veröffentlichen und Gegenprobe — ist für Bestell- und Notfall-Agent
// gleich, weil beide die Form `RetellSharedSetup` ergeben. `checked`: die Einrichtung aus der Vorlage, nur wenn die
// Prüfliste sie annimmt.
interface RetellAgentVariant<S> {
  readonly templateVersion: number;
  build(spec: S): RetellSharedSetup;
  checked(spec: S): RetellSharedSetup | undefined;
  menuNamesLeftOut(spec: S): boolean;
}

// Eine Quelle für beides: Was geprüft und geschrieben wird, kommt aus demselben Bauer wie das, womit die Gegenprobe
// vergleicht. Die Prüfliste bekommt die genaue Form ihres Bauers.
function variantOf<S, T extends RetellSharedSetup>(parts: {
  readonly templateVersion: number;
  readonly build: (spec: S) => T;
  readonly check: (setup: T, spec: S) => readonly string[];
  readonly menuNamesLeftOut: (spec: S) => boolean;
}): RetellAgentVariant<S> {
  const { templateVersion, build, check, menuNamesLeftOut } = parts;
  return {
    templateVersion,
    build,
    checked: (spec) => {
      const setup = build(spec);
      return check(setup, spec).length === 0 ? setup : undefined;
    },
    menuNamesLeftOut,
  };
}

const ORDER_VARIANT = variantOf<AgentSpec, RetellSetup>({
  templateVersion: TEMPLATE_VERSION,
  build: buildRetellSetup,
  check: checkRetellSetup,
  menuNamesLeftOut,
});

const FALLBACK_VARIANT = variantOf<FallbackAgentSpec, RetellSharedSetup>({
  templateVersion: FALLBACK_TEMPLATE_VERSION,
  build: buildFallbackSetup,
  check: (setup, spec) =>
    checkFallbackSetup(setup, {
      restaurantName: spec.restaurant_name,
      transferNumber: spec.transfer_number,
    }),
  // Der Notfall-Agent kennt keine Karte.
  menuNamesLeftOut: () => false,
});

// Die Verbindung zu Retell: Begrenzer, Frist, Umleitungs- und Größengrenze, Wiederholung. Jede Instanz hat ihren
// eigenen Begrenzer; Retell begrenzt je Konto, darum teilen sich Verwaltung und Anrufliste eines Schlüssels eine.
export interface RetellClient {
  send(method: Method, path: string, body?: unknown): Promise<Answer>;
  sendRepeatable(
    method: 'GET' | 'PATCH',
    path: string,
    body?: unknown,
    deadlineMs?: number,
  ): Promise<Answer>;
  expired(deadlineMs: number | undefined): boolean;
  getAgent(
    ref: VoiceAgentRef,
    version: number,
  ): Promise<VoiceAgentAdminResult<{ readonly agent: RetellAgentVersion }>>;
  getAgentState(
    ref: VoiceAgentRef,
    version: number | 'latest',
  ): Promise<VoiceAgentAdminResult<{ readonly agent: RetellAgentState }>>;
}

export function createRetellClient(config: RetellAgentAdminConfig): RetellClient {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sent: number[] = [];

  function takeSlot(): boolean {
    const now = config.now();
    const oldest = now - LIMIT_WINDOW_MS;
    while (sent[0] !== undefined && sent[0] <= oldest) sent.shift();
    if (sent.length >= LIMIT_REQUESTS) return false;
    sent.push(now);
    return true;
  }

  const expired = (deadlineMs: number | undefined): boolean =>
    deadlineMs !== undefined && config.now() >= deadlineMs;

  async function send(method: Method, path: string, body?: unknown): Promise<Answer> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    if (!takeSlot()) return failure('rate_limited');
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);
    try {
      const response = await config.fetch(`${RETELL_ADMIN_BASE_URL}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(payload === undefined ? {} : { body: payload }),
        redirect: 'error',
        signal: controller.signal,
      });
      const read = await bodyOf(response);
      if (!read.ok) return failure('unexpected_response', response.status);
      if (response.ok) return { ok: true, body: read.body };
      return failure(errorOf(response.status, read.body), response.status);
    } catch (error) {
      // Der Text eines Netzfehlers kann Adresse oder Kopfzeilen nennen; nach außen geht nur der Code.
      if (isAbort(error)) return failure('timeout');
      if (error instanceof TypeError) return failure('network');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // GET und PATCH mit ausdrücklicher Version ändern bei Wiederholung nichts anderes als beim ersten Mal. Vor jedem PATCH,
  // auch vor der Wiederholung, gilt die Frist.
  async function sendRepeatable(
    method: 'GET' | 'PATCH',
    path: string,
    body?: unknown,
    deadlineMs?: number,
  ): Promise<Answer> {
    if (method === 'PATCH' && expired(deadlineMs)) return failure('timeout');
    const first = await send(method, path, body);
    if (first.ok || !RETRYABLE.has(first.error)) return first;
    if (method === 'PATCH' && expired(deadlineMs)) return first;
    return send(method, path, body);
  }

  return {
    send,
    sendRepeatable,
    expired,
    getAgent: async (ref, version) =>
      readAgentVersion(
        await sendRepeatable('GET', `/get-agent/${enc(ref.agentId)}?version=${version}`),
      ),
    getAgentState: async (ref, version) =>
      readAgentState(
        await sendRepeatable('GET', `/get-agent/${enc(ref.agentId)}?version=${version}`),
      ),
  };
}

// Alle Versionen eines Agenten als Zusammenfassung, über alle Seiten.
async function listVersions(
  client: RetellClient,
  ref: VoiceAgentRef,
): Promise<VoiceAgentAdminResult<{ readonly versions: readonly RetellAgentVersionSummary[] }>> {
  const versions: RetellAgentVersionSummary[] = [];
  let key: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    const next = key === undefined ? '' : `&pagination_key=${enc(key)}`;
    const answer = await client.sendRepeatable(
      'GET',
      `/list-agent-versions/${enc(ref.agentId)}?limit=${LIST_LIMIT}${next}`,
    );
    if (!answer.ok) return answer;
    const parsed = RetellAgentVersionPageSchema.safeParse(answer.body);
    if (!parsed.success) return failure('unexpected_response');
    versions.push(...parsed.data.items);
    if (!parsed.data.has_more) return { ok: true, versions };
    key = parsed.data.pagination_key;
    if (key === undefined) return failure('unexpected_response');
  }
  return failure('unexpected_response');
}

// Schutz der laufenden Anrufe: Teilt der Entwurf die Ablauf-Version einer veröffentlichten Version, änderte das
// Schreiben, was live ist (`live_flow_shared`). Ob es eine veröffentlichte Version gibt, sagt die Versionsliste; gibt es
// keine, entfällt die Prüfung. Verglichen wird mit der neuesten veröffentlichten Version und mit der Version, aus der
// der Entwurf entstand, wenn sie veröffentlicht ist — nicht mit jeder, damit ein lange gepflegter Agent den Begrenzer
// nicht aufbraucht.
async function guardLiveFlow(
  client: RetellClient,
  ref: VoiceAgentRef,
  draft: RetellAgentState,
): Promise<VoiceAgentAdminResult<Record<never, never>>> {
  const listed = await listVersions(client, ref);
  if (!listed.ok) return listed;
  const published = listed.versions.filter((v) => v.is_published).map((v) => v.version);
  if (published.length === 0) return { ok: true };
  const base = listed.versions.find((v) => v.version === draft.version)?.base_version;
  const checked = new Set([Math.max(...published)]);
  if (base !== undefined && published.includes(base)) checked.add(base);
  for (const version of checked) {
    const live = await client.getAgentState(ref, version);
    if (!live.ok) return live;
    const engine = live.agent.response_engine;
    if (
      live.agent.is_published &&
      engine.conversation_flow_id === ref.flowId &&
      engine.version === draft.response_engine.version
    ) {
      return failure('live_flow_shared');
    }
  }
  return { ok: true };
}

// Ein gescheitertes Anlegen des Agenten: den Ablauf ohne `force_delete` wieder entfernen (hängt doch ein Agent daran,
// bleibt er stehen) und nennen, was womöglich verwaist ist: den Ablauf nur, wenn er sich nicht löschen ließ, den Agenten,
// wenn seine Kennung bekannt ist.
async function abandonFlow(
  client: RetellClient,
  flowId: string,
  failed: VoiceAgentAdminFailure,
  agentId: string | undefined,
): Promise<VoiceAgentAdminFailure> {
  const removed = await client.send('DELETE', `/delete-conversation-flow/${enc(flowId)}`);
  const leftovers: VoiceAgentLeftovers | undefined = removed.ok
    ? agentId === undefined
      ? undefined
      : { agentId }
    : agentId === undefined
      ? { flowId }
      : { flowId, agentId };
  return {
    ...failed,
    ...(unclear(failed) ? { uncertain: true } : {}),
    ...(leftovers === undefined ? {} : { leftovers }),
  };
}

type Admin = VoiceAgentAdmin;

async function createAgent<S>(
  client: RetellClient,
  variant: RetellAgentVariant<S>,
  spec: S,
): ReturnType<Admin['createAgent']> {
  const setup = variant.checked(spec);
  if (setup === undefined) return failure('setup_rejected');
  const flowAnswer = await client.send('POST', '/create-conversation-flow', setup.flow);
  if (!flowAnswer.ok) return unclear(flowAnswer) ? { ...flowAnswer, uncertain: true } : flowAnswer;
  const flow = RetellFlowVersionSchema.safeParse(flowAnswer.body);
  if (!flow.success) return { ...failure('unexpected_response'), uncertain: true };
  const flowId = flow.data.conversation_flow_id;

  const agentAnswer = await client.send(
    'POST',
    '/create-agent',
    agentBody(setup, flowId, flow.data.version),
  );
  const agent = readAgentVersion(agentAnswer);
  if (!agent.ok) {
    const named = agentAnswer.ok ? RetellAgentIdSchema.safeParse(agentAnswer.body) : undefined;
    return abandonFlow(
      client,
      flowId,
      agent,
      named?.success === true ? named.data.agent_id : undefined,
    );
  }
  if (agent.agent.response_engine.conversation_flow_id !== flowId) {
    return abandonFlow(client, flowId, failure('unexpected_response'), agent.agent.agent_id);
  }
  return {
    ok: true,
    agentId: agent.agent.agent_id,
    flowId,
    draftVersion: agent.agent.version,
  };
}

// Der Entwurf, in den geschrieben wird. Eine veröffentlichte Version bleibt unangetastet: Geschrieben wird in einen
// neuen Entwurf auf ihrer Basis.
async function openDraft(
  client: RetellClient,
  ref: VoiceAgentRef,
  deadline: number | undefined,
): Promise<VoiceAgentAdminResult<{ readonly agent: RetellAgentState }>> {
  const latest = await client.getAgentState(ref, 'latest');
  if (!latest.ok) return latest;
  if (!pointsAt(latest.agent, ref)) return failure('verify_mismatch');
  if (!latest.agent.is_published) return latest;
  if (client.expired(deadline)) return failure('timeout');
  const opened = readAgentVersion(
    await client.send('POST', `/create-agent-version/${enc(ref.agentId)}`, {
      base_version: latest.agent.version,
    }),
  );
  if (!opened.ok) return opened;
  // Ein frisch geöffneter Entwurf ist nie veröffentlicht, auch wenn die Antwort es nicht sagt.
  return pointsAt(opened.agent, ref)
    ? { ok: true, agent: { ...opened.agent, is_published: false } }
    : failure('verify_mismatch');
}

async function writeDraft<S>(
  client: RetellClient,
  variant: RetellAgentVariant<S>,
  ref: VoiceAgentRef,
  spec: S,
  options: WriteDraftOptions = {},
): ReturnType<Admin['writeDraft']> {
  const setup = variant.checked(spec);
  if (setup === undefined) return failure('setup_rejected');
  const deadline = options.deadlineMs;
  const opened = await openDraft(client, ref, deadline);
  if (!opened.ok) return opened;
  const draft = opened.agent;
  const flowVersion = draft.response_engine.version;
  const guarded = await guardLiveFlow(client, ref, draft);
  if (!guarded.ok) return guarded;

  const flowWrite = await client.sendRepeatable(
    'PATCH',
    `/update-conversation-flow/${enc(ref.flowId)}?version=${flowVersion}`,
    setup.flow,
    deadline,
  );
  if (!flowWrite.ok) return flowWrite;
  const flow = RetellFlowVersionSchema.safeParse(flowWrite.body);
  if (
    !flow.success ||
    flow.data.conversation_flow_id !== ref.flowId ||
    flow.data.version !== flowVersion
  ) {
    return failure('unexpected_response');
  }
  const agentWrite = readAgentVersion(
    await client.sendRepeatable(
      'PATCH',
      `/update-agent/${enc(ref.agentId)}?version=${draft.version}`,
      agentBody(setup, ref.flowId, flowVersion),
      deadline,
    ),
  );
  if (!agentWrite.ok) return agentWrite;
  const written = agentWrite.agent;
  if (
    written.version !== draft.version ||
    !pointsAt(written, ref) ||
    written.response_engine.version !== flowVersion
  ) {
    return failure('unexpected_response');
  }
  return { ok: true, draftVersion: draft.version };
}

async function publish(
  client: RetellClient,
  ref: VoiceAgentRef,
  version: number,
): ReturnType<Admin['publish']> {
  const before = await client.getAgentState(ref, version);
  if (!before.ok) return before;
  if (before.agent.version !== version) return failure('unexpected_response');
  if (before.agent.is_published) return { ok: true, publishedVersion: version };
  const answer = await client.send('POST', `/publish-agent-version/${enc(ref.agentId)}`, {
    version,
  });
  if (!answer.ok) return unclear(answer) ? { ...answer, uncertain: true } : answer;
  // Retell antwortet ohne Inhalt; ob die Version jetzt veröffentlicht ist, zeigt erst das Lesen. Ab hier hat Retell das
  // Veröffentlichen angenommen: Jeder Fehler ist unklar.
  const after = await client.getAgentState(ref, version);
  if (!after.ok) return { ...after, uncertain: true };
  return after.agent.is_published
    ? { ok: true, publishedVersion: version }
    : { ...failure('verify_mismatch'), uncertain: true };
}

async function checkPublished(
  client: RetellClient,
  ref: VoiceAgentRef,
  version: number,
): ReturnType<Admin['checkPublished']> {
  const read = await client.getAgentState(ref, version);
  if (!read.ok) return read;
  const { agent } = read;
  if (agent.version !== version) return failure('unexpected_response');
  return agent.is_published && pointsAt(agent, ref) ? { ok: true } : failure('verify_mismatch');
}

async function readBack<S>(
  client: RetellClient,
  variant: RetellAgentVariant<S>,
  ref: VoiceAgentRef,
  version: number,
  spec: S,
): ReturnType<Admin['readBack']> {
  const setup = variant.build(spec);
  const agent = await client.getAgent(ref, version);
  if (!agent.ok) return agent;
  if (agent.agent.version !== version) return failure('unexpected_response');
  const flowVersion = agent.agent.response_engine.version;
  const flow = await client.sendRepeatable(
    'GET',
    `/get-conversation-flow/${enc(ref.flowId)}?version=${flowVersion}`,
  );
  if (!flow.ok) return flow;
  // Die Version des Ablaufs vergibt Retell; verglichen wird, worauf der Agent zeigt und was gesendet wurde.
  const expectedAgent = {
    ...setup.agent,
    response_engine: { type: 'conversation-flow', conversation_flow_id: ref.flowId },
  };
  const matches =
    sentMatches(expectedAgent, agent.agent) &&
    sentMatches(setup.flow, flow.body) &&
    neverSet(agent.agent, NEVER_SET_AGENT) &&
    unsentUnset(setup.agent, agent.agent, ORDER_ONLY_AGENT) &&
    keepsRecognition(setup.agent, agent.agent) &&
    neverSet(flow.body, NEVER_SET_FLOW) &&
    unsentUnset(setup.flow, flow.body, ORDER_ONLY_FLOW) &&
    nodesClean(setup.flow, flow.body) &&
    !hasForeignText(expectedAgent, agent.agent) &&
    !hasForeignText(setup.flow, flow.body);
  return matches ? { ok: true } : failure('verify_mismatch');
}

// Was live ist, nur lesend: Die Versionsliste sagt, ob die gebuchte Version veröffentlicht und keine neuere es ist; dann
// die Gegenprobe dieser Version. Eine Version, die in der Liste fehlt, kennt Retell nicht (`not_found`).
async function checkLive<S>(
  client: RetellClient,
  variant: RetellAgentVariant<S>,
  ref: VoiceAgentRef,
  publishedVersion: number,
  spec: S,
): Promise<VoiceAgentLiveResult> {
  const listed = await listVersions(client, ref);
  if (!listed.ok) return listed;
  const own = listed.versions.find((v) => v.version === publishedVersion);
  if (own === undefined) return failure('not_found');
  const newer = listed.versions.some((v) => v.is_published && v.version > publishedVersion);
  if (newer || !own.is_published) return { ok: false, error: 'foreign_publish' };
  return readBack(client, variant, ref, publishedVersion, spec);
}

// Mit einer Konfiguration bekommt die Verwaltung eine eigene Verbindung; mit einer Verbindung teilt sie deren
// Begrenzer, etwa mit der Anrufliste. Der Kern ist für jede Agenten-Art gleich; nur die Vorlage unterscheidet sie.
function createAdmin<S>(
  variant: RetellAgentVariant<S>,
  connection: RetellAgentAdminConfig | RetellClient,
): VoiceAgentAdmin<S> {
  const client = 'send' in connection ? connection : createRetellClient(connection);
  return {
    provider: 'retell',
    templateVersion: variant.templateVersion,
    menuNamesLeftOut: (spec) => variant.menuNamesLeftOut(spec),
    createAgent: (spec) => createAgent(client, variant, spec),
    writeDraft: (ref, spec, options) => writeDraft(client, variant, ref, spec, options),
    publish: (ref, version) => publish(client, ref, version),
    readBack: (ref, version, spec) => readBack(client, variant, ref, version, spec),
    checkPublished: (ref, version) => checkPublished(client, ref, version),
    checkLive: (ref, version, spec) => checkLive(client, variant, ref, version, spec),
  };
}

// Der Bestell-Agent.
export function createRetellAgentAdmin(
  connection: RetellAgentAdminConfig | RetellClient,
): VoiceAgentAdmin {
  return createAdmin(ORDER_VARIANT, connection);
}

// Der Notfall-Agent: dieselbe Verwaltung, eigene Vorlage mit der zweiten Nummer.
export function createRetellFallbackAgentAdmin(
  connection: RetellAgentAdminConfig | RetellClient,
): VoiceFallbackAgentAdmin {
  return createAdmin(FALLBACK_VARIANT, connection);
}
