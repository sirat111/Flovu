import {
  ProviderAgentIdSchema,
  RetellListCallsItemSchema,
  RetellListCallsPageSchema,
  VoiceCallHistoryEntrySchema,
  VoiceCallHistoryErrorSchema,
  type RetellListCallsItem,
  type VoiceCallHistoryEntry,
  type VoiceCallHistoryStatus,
} from '@fluvo/schemas';
import type {
  ListCallsInput,
  VoiceCallHistory,
  VoiceCallHistoryResult,
} from '../../call-history.js';
import { RETRYABLE, type Answer, type RetellClient } from './admin.js';
import { endReasonOf } from './end-reason.js';
import { wholeSeconds } from './parse.js';

// Die Anrufliste bei Retell (`POST /v3/list-calls`, Doku Stand 2026-12-01) hinter `VoiceCallHistory`. Sie bekommt die
// Verbindung der Verwaltung der Agenten herein und teilt damit deren Begrenzer, Frist, Umleitungs- und Groessengrenze
// (Schluessel nur im Kopf); Retell begrenzt je Konto. Gelesen werden je Eintrag nur Kennungen, Status, Zeiten, Dauer
// und der Grund des Endes; Nummern, Variablen, Kosten und Auswertung fallen beim Lesen weg (Regel 8). Die Beginnzeiten
// muessen aufsteigen, sonst taugt der letzte Beginn einer gekuerzten Liste nicht als Grenze des Geprueften. Ein
// einzelner unlesbarer Eintrag wird uebersprungen und gezaehlt (`invalid`); eine unlesbare Seite ist ein Fehler.

const PATH = '/v3/list-calls';
// Eintraege je Seite: Ein voller Eintrag (Transkript mit Zeitmarken, Werkzeugaufrufe, Auswertung) wiegt mehrere bis
// einige zehn Kilobyte; 1000 davon (Hoechstwert von Retell) rissen die Groessengrenze der Verbindung von 2 MiB, 100
// bleiben bei Anrufen von hoechstens 10 Minuten darunter. Reisst eine Seite sie doch, ist das `unexpected_response`.
const PAGE_LIMIT = 100;
// Mehr Seiten liest ein Aufruf nicht; die Liste gilt dann als gekuerzt (`truncated`), die aeltesten Eintraege sind da.
const MAX_PAGES = 20;

type Failure = Extract<VoiceCallHistoryResult, { readonly ok: false }>;

function failure(answer: { readonly error: string; readonly httpStatus?: number }): Failure {
  const code = VoiceCallHistoryErrorSchema.safeParse(answer.error);
  const error = code.success ? code.data : 'unexpected_response';
  return answer.httpStatus === undefined
    ? { ok: false, error }
    : { ok: false, error, httpStatus: answer.httpStatus };
}

function statusOf(status: string): VoiceCallHistoryStatus {
  if (status === 'ended') return 'ended';
  if (status === 'ongoing') return 'ongoing';
  if (status === 'error' || status === 'not_connected') return 'failed';
  return 'other';
}

type RetellCallItem = RetellListCallsItem;

// Die Dauer wie beim Anruf-Ende: aus `duration_ms`, sonst Ende minus Beginn, aufgerundet; sonst unbekannt.
function durationOf(item: RetellCallItem): number | null {
  if (item.duration_ms !== undefined) return wholeSeconds(item.duration_ms);
  const { start_timestamp: start, end_timestamp: end } = item;
  if (start === undefined || end === undefined || end < start) return null;
  return wholeSeconds(end - start);
}

function entryOf(item: RetellCallItem): VoiceCallHistoryEntry | undefined {
  const entry = VoiceCallHistoryEntrySchema.safeParse({
    provider_call_id: item.call_id,
    provider_agent_id: item.agent_id,
    status: statusOf(item.call_status),
    started_at: item.start_timestamp === undefined ? null : new Date(item.start_timestamp),
    ended_at: item.end_timestamp === undefined ? null : new Date(item.end_timestamp),
    duration_seconds: durationOf(item),
    end_reason: endReasonOf(item.disconnection_reason),
  });
  return entry.success ? entry.data : undefined;
}

// Die Anfrage liest nur und aendert bei Retell nichts: Anders als Anlegen und Veroeffentlichen (POST, nie wiederholt)
// darf sie nach Server-, Netz- oder Fristfehler genau einmal wiederholt werden.
async function sendReading(client: RetellClient, body: unknown): Promise<Answer> {
  const first = await client.send('POST', PATH, body);
  if (first.ok || !RETRYABLE.has(first.error)) return first;
  return client.send('POST', PATH, body);
}

function validInput(input: ListCallsInput): boolean {
  const from = input.from.getTime();
  const to = input.to.getTime();
  return (
    input.agentIds.every((id) => ProviderAgentIdSchema.safeParse(id).success) &&
    Number.isFinite(from) &&
    Number.isFinite(to) &&
    from <= to
  );
}

async function listCalls(
  client: RetellClient,
  input: ListCallsInput,
): Promise<VoiceCallHistoryResult> {
  if (!validInput(input)) return { ok: false, error: 'invalid_request' };
  const agentIds = [...new Set(input.agentIds)];
  // Ohne Agenten-Filter lieferte Retell alle Anrufe des Kontos, auch die anderer Restaurants.
  if (agentIds.length === 0) return { ok: true, calls: [], truncated: false };
  const own = new Set(agentIds);
  const filter = {
    agent: agentIds.map((agentId) => ({ agent_id: agentId })),
    start_timestamp: { type: 'range', op: 'bt', value: [input.from.getTime(), input.to.getTime()] },
  };
  const calls: VoiceCallHistoryEntry[] = [];
  let invalid = 0;
  let lastStart = Number.NEGATIVE_INFINITY;
  let key: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = await sendReading(client, {
      filter_criteria: filter,
      sort_order: 'ascending',
      limit: PAGE_LIMIT,
      ...(key === undefined ? {} : { pagination_key: key }),
    });
    if (!answer.ok) return failure(answer);
    const parsed = RetellListCallsPageSchema.safeParse(answer.body);
    if (!parsed.success) return { ok: false, error: 'unexpected_response' };
    for (const raw of parsed.data.items) {
      // Ein unlesbarer Eintrag haelt die uebrigen nicht auf; gezaehlt, nie mit seinem Inhalt.
      const item = RetellListCallsItemSchema.safeParse(raw);
      const entry = item.success ? entryOf(item.data) : undefined;
      if (!item.success || entry === undefined) {
        invalid += 1;
        continue;
      }
      // Retell filtert schon nach Agent; ein fremder Eintrag ist trotzdem nie einer dieses Restaurants.
      if (!own.has(entry.provider_agent_id)) continue;
      if (entry.started_at !== null) {
        if (entry.started_at.getTime() < lastStart)
          return { ok: false, error: 'unexpected_response' };
        lastStart = entry.started_at.getTime();
      }
      calls.push(entry);
    }
    if (!parsed.data.has_more) return listed(calls, false, invalid);
    key = parsed.data.pagination_key;
    if (key === undefined) return { ok: false, error: 'unexpected_response' };
  }
  return listed(calls, true, invalid);
}

function listed(
  calls: readonly VoiceCallHistoryEntry[],
  truncated: boolean,
  invalid: number,
): VoiceCallHistoryResult {
  return { ok: true, calls, truncated, ...(invalid === 0 ? {} : { invalid }) };
}

export function createRetellCallHistory(client: RetellClient): VoiceCallHistory {
  return {
    provider: 'retell',
    listCalls: (input) => listCalls(client, input),
  };
}
