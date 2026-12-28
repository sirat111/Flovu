import type { ResolvedVoiceAgent } from '@fluvo/db';
import type { VoiceProvider } from '@fluvo/module-voice';
import {
  UNMATCHED_ROUTE,
  type IntakePauseTrigger,
  type ServerErrorKind,
  type VoiceProviderName,
} from '@fluvo/schemas';
import type { FastifyReply, FastifyRequest, onRequestAsyncHookHandler } from 'fastify';
import { BlockList, isIP } from 'node:net';
import type { ApiDeps } from '../deps.js';
import type { ErrorReportPoint } from '../error-report/point.js';

// Gemeinsame Teile der beiden Eingaenge von Retell: Pruefung der Quelle und ihrer Signatur, feste Ablehnungen, Frist,
// Warnzeilen und Meldungen. Aus Body und Kopfzeilen wird nichts geloggt, gemeldet oder zurueckgespiegelt; Logzeilen und
// Meldungen tragen nur Ereignis, Kennungen und feste Codes (Regel 8).

export type ResolveVoiceAgent = (
  provider: VoiceProviderName,
  agentId: string,
) => Promise<ResolvedVoiceAgent | null>;

// Warnzeilen und Meldungen zu Ablehnungen hoechstens einmal je Art und Fenster: Ein falsch eingestellter Agent oder
// ein fremder Absender flutet weder Log noch Meldeweg.
const REJECTION_WINDOW_MS = 60_000;

// Laesst das Erste je Fenster durch und zaehlt den Rest; beim naechsten Durchlass nennt es, wie viele seit dem letzten
// unterdrueckt wurden.
export interface CountingGate {
  // Die Zahl der seit dem letzten Durchlass unterdrueckten, wenn dieser Aufruf durchgeht; sonst `undefined`.
  pass(now: Date): number | undefined;
}

export function createCountingGate(windowMs: number): CountingGate {
  let windowEnd = Number.NEGATIVE_INFINITY;
  let suppressed = 0;
  return {
    pass(now: Date): number | undefined {
      const t = now.getTime();
      if (t < windowEnd) {
        suppressed += 1;
        return undefined;
      }
      const held = suppressed;
      suppressed = 0;
      windowEnd = t + windowMs;
      return held;
    },
  };
}

// Ein Tor je Schluessel (dem Restaurant): Ein Restaurant, dessen KI nach dem Ende weiter fragt, verdeckt so nicht die
// Meldungen eines anderen. Begrenzt wie die Drossel: Ueber `maxKeys` faellt der am laengsten nicht getroffene
// Schluessel heraus und mit ihm nur seine Zahl der unterdrueckten.
export interface KeyedCountingGate {
  pass(key: string, now: Date): number | undefined;
}

export function createKeyedCountingGate(windowMs: number, maxKeys: number): KeyedCountingGate {
  const gates = new Map<string, CountingGate>();
  return {
    pass(key: string, now: Date): number | undefined {
      const gate = gates.get(key) ?? createCountingGate(windowMs);
      gates.delete(key);
      gates.set(key, gate);
      while (gates.size > maxKeys) {
        const oldest = gates.keys().next().value;
        if (oldest === undefined) break;
        gates.delete(oldest);
      }
      return gate.pass(now);
    },
  };
}

// Hoechstens so viele Restaurants je Tor im Speicher.
const MAX_GATE_TENANTS = 1_000;

// Je Art ein Tor. Signierte, aber unbrauchbare Anruf-Ereignisse bekommen trotzdem je eine eigene Warnzeile; ihr Tor
// gilt nur fuer den Meldeweg.
export interface RejectionGates {
  readonly signature: CountingGate;
  readonly sourceForeign: CountingGate;
  readonly eventUnreadable: CountingGate;
  readonly functionUnreadable: CountingGate;
  readonly tooLarge: CountingGate;
  readonly agentUnknown: CountingGate;
  readonly callForeign: CountingGate;
  // Das Ende eines Anrufs fand das Gespraech belegt (503 `busy`): an den Meldeweg einmal je Fenster und Restaurant.
  readonly callBusy: KeyedCountingGate;
  // Eine Telefon-Funktion ausser `create_order` auf einem beendeten oder fremden Anruf: erwartbar, an den Meldeweg einmal
  // je Fenster, Klasse und Restaurant.
  readonly checkCallEnded: KeyedCountingGate;
  readonly checkCallForeign: KeyedCountingGate;
  // `create_order` bekam 503 (Ausgang unklar): an den Meldeweg einmal je Fenster und Restaurant.
  readonly orderUnavailable: KeyedCountingGate;
  // `escalate_to_human` bekam 503: eigenes Tor, damit es eine verlorene Bestellung nicht verdeckt und umgekehrt.
  readonly ticketUnavailable: KeyedCountingGate;
  readonly eventUnknown: CountingGate;
  readonly eventUnusable: CountingGate;
  readonly deadline: CountingGate;
}

export function createRejectionGates(): RejectionGates {
  const gate = () => createCountingGate(REJECTION_WINDOW_MS);
  const perTenant = () => createKeyedCountingGate(REJECTION_WINDOW_MS, MAX_GATE_TENANTS);
  return {
    signature: gate(),
    sourceForeign: gate(),
    eventUnreadable: gate(),
    functionUnreadable: gate(),
    tooLarge: gate(),
    agentUnknown: gate(),
    callForeign: gate(),
    callBusy: perTenant(),
    checkCallEnded: perTenant(),
    checkCallForeign: perTenant(),
    orderUnavailable: perTenant(),
    ticketUnavailable: perTenant(),
    eventUnknown: gate(),
    eventUnusable: gate(),
    deadline: gate(),
  };
}

function allowListOf(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [address = '', prefix] = entry.split('/');
    const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    if (prefix === undefined) list.addAddress(address, family);
    else list.addSubnet(address, Number(prefix), family);
  }
  return list;
}

// Nur Absender aus `FLOVU_RETELL_SOURCE_IPS` kommen herein; jede andere Quelle bekommt 403 im `onRequest`, bevor ihr
// Body gelesen und ein HMAC gerechnet wird. Eine Sperre je Quelle auf falsche Signaturen gibt es nicht: Retell sendet
// fuer alle seine Kunden von denselben Adressen, und ein fremder Retell-Kunde, der unsere Adresse mit seinem Schluessel
// eintraegt, sperrte sonst Retell selbst aus. Gegen eine Flut von dort hilft allein die Drossel je Quelle.
// `BlockList` vergleicht eine IPv4-Adresse in IPv6-Schreibweise (`::ffff:…`, gleich welche Schreibung) mit den
// IPv4-Eintraegen.
export interface SourceGuard {
  readonly admit: onRequestAsyncHookHandler;
}

export function createSourceGuard(
  deps: ApiDeps,
  gates: RejectionGates,
  report: ErrorReportPoint,
  sourceIps: readonly string[],
): SourceGuard {
  const allowList = allowListOf(sourceIps);
  const listed = (ip: string): boolean => allowList.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
  return {
    admit: async (request, reply) => {
      if (listed(request.ip)) return undefined;
      // Ohne Adresse (Regel 8). Viele solcher Zeilen heissen womoeglich, dass Retell neue Absender hat.
      const suppressed = gates.sourceForeign.pass(deps.now());
      if (suppressed !== undefined) {
        request.log.warn(
          { event: 'voice.source_foreign', suppressed },
          'voice: request from a source outside FLOVU_RETELL_SOURCE_IPS refused',
        );
        report.server('server.voice_source_foreign', null, {
          route: request.routeOptions.url ?? UNMATCHED_ROUTE,
          errorType: 'foreign_source',
        });
      }
      await reply.code(403).send({ error: 'forbidden' });
      return reply;
    },
  };
}

// Haelt fest, dass die KI wegen eines stillen Annahme-Tablets einen Anruf abgab. `now` ist die Uhr der Entscheidung.
export type RecordPause = (
  tenantId: string,
  trigger: IntakePauseTrigger,
  now: Date,
) => Promise<unknown>;

// Was beide Eingaenge brauchen.
export interface VoiceInputs {
  readonly deps: ApiDeps;
  readonly provider: VoiceProvider;
  readonly gates: RejectionGates;
  readonly guard: SourceGuard;
  readonly report: ErrorReportPoint;
  readonly resolveAgent: ResolveVoiceAgent;
  readonly recordPause: RecordPause;
}

const EMPTY_BODY = Buffer.alloc(0);

// Erst die Signatur ueber die rohen Bytes, dann JSON. `unreadable`: signiert, aber kein JSON.
export type SignedBody =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly reason: 'signature' | 'unreadable' };

export function readSignedBody(
  inputs: VoiceInputs,
  request: FastifyRequest,
  now: Date,
): SignedBody {
  const raw = Buffer.isBuffer(request.body) ? request.body : EMPTY_BODY;
  if (!inputs.provider.verifyRequest(raw, request.headers, now)) {
    return { ok: false, reason: 'signature' };
  }
  try {
    const body: unknown = JSON.parse(raw.toString('utf8'));
    return { ok: true, body };
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, reason: 'unreadable' };
    throw error;
  }
}

// Feste Bodies ohne Echo; jede Ablehnung derselben Art ist byte-gleich.
export async function reject(reply: FastifyReply, status: 400 | 401 | 404): Promise<FastifyReply> {
  const error = status === 401 ? 'unauthorized' : status === 400 ? 'bad_request' : 'not_found';
  await reply.code(status).send({ error });
  return reply;
}

export function routeOf(request: FastifyRequest): string {
  return request.routeOptions.url ?? UNMATCHED_ROUTE;
}

// Eine Ablehnung, die einmal je Fenster als Warnzeile (mit Zahl der unterdrueckten) und als Meldung hinausgeht.
export function noteOncePerWindow(
  inputs: VoiceInputs,
  request: FastifyRequest,
  gate: CountingGate,
  line: { readonly event: string; readonly message: string; readonly fields?: object },
  report: {
    readonly kind: ServerErrorKind;
    readonly errorType: string;
    readonly tenantId?: string;
  },
): void {
  const suppressed = gate.pass(inputs.deps.now());
  if (suppressed === undefined) return;
  request.log.warn({ event: line.event, ...line.fields, suppressed }, line.message);
  inputs.report.server(report.kind, null, {
    route: routeOf(request),
    errorType: report.errorType,
    ...(report.tenantId === undefined ? {} : { tenantId: report.tenantId }),
  });
}

// Falsche Signatur: 401 ohne Echo.
export async function rejectSignature(
  inputs: VoiceInputs,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  noteOncePerWindow(
    inputs,
    request,
    inputs.gates.signature,
    {
      event: 'voice.signature_rejected',
      message: 'voice: request with an invalid signature rejected',
      fields: { route: routeOf(request) },
    },
    { kind: 'server.voice_signature_rejected', errorType: 'invalid_signature' },
  );
  return reject(reply, 401);
}

export function noteUnknownAgent(
  inputs: VoiceInputs,
  request: FastifyRequest,
  callId: string,
): void {
  noteOncePerWindow(
    inputs,
    request,
    inputs.gates.agentUnknown,
    {
      event: 'voice.agent_unknown',
      message: 'voice: request of an unknown or revoked agent',
      fields: { call_id: callId },
    },
    { kind: 'server.voice_agent_unknown', errorType: 'unknown_agent' },
  );
}

// Wartet `ms` ab; bricht `signal` vorher ab, wird der Timer geloescht und das Versprechen bleibt offen. Der Timer haelt
// den Prozess nicht am Leben.
export function sleepUntilAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
      },
      { once: true },
    );
  });
}

export const DEADLINE = 'deadline';

// Die Frist einer Anfrage, gestartet beim Eingang.
export interface Deadline {
  readonly expired: Promise<typeof DEADLINE>;
  readonly stop: AbortController;
  hasPassed(): boolean;
}

export function startDeadline(
  sleep: (ms: number, signal: AbortSignal) => Promise<void>,
  ms: number,
): Deadline {
  const stop = new AbortController();
  let passed = false;
  const expired = sleep(ms, stop.signal).then((): typeof DEADLINE => {
    passed = true;
    return DEADLINE;
  });
  return { expired, stop, hasPassed: () => passed };
}
