import type { VoiceCallHistoryEntry, VoiceCallHistoryError } from '@fluvo/schemas';
import type { ListCallsInput, VoiceCallHistory, VoiceCallHistoryResult } from '../call-history.js';

// Attrappe der Anrufliste fuer Tests und Vorfuehrung: filtert wie der echte Adapter nach Agenten und Beginn im Zeitraum
// (beide Grenzen eingeschlossen, aelteste zuerst; ohne Beginn nie dabei), schreibt jede Anfrage mit und spielt Fehler
// ein. Fuer Tests des Aufrufers gibt sie auf Wunsch einmal fremde Eintraege mit zurueck, die der echte Adapter verwirft.
// Ohne Netz und ohne Uhr.

export interface FakeCallHistory extends VoiceCallHistory {
  readonly requests: readonly ListCallsInput[];
  addCall(entry: VoiceCallHistoryEntry): void;
  // Die naechste Anfrage scheitert mit diesem Code; mehrfach aufgerufen, der Reihe nach.
  failNext(error: VoiceCallHistoryError, httpStatus?: number): void;
  // Die naechste erfolgreiche Antwort traegt zusaetzlich diese Eintraege, ungefiltert.
  leakNext(entries: readonly VoiceCallHistoryEntry[]): void;
  // Die naechste erfolgreiche Antwort meldet eine gekuerzte Liste.
  truncateNext(): void;
  // Die naechste erfolgreiche Antwort meldet so viele unlesbare, uebersprungene Eintraege.
  invalidNext(count: number): void;
}

interface Failure {
  readonly error: VoiceCallHistoryError;
  readonly httpStatus: number | undefined;
}

function startOf(entry: VoiceCallHistoryEntry): number {
  return entry.started_at === null ? Number.NaN : entry.started_at.getTime();
}

export function createFakeCallHistory(): FakeCallHistory {
  const calls: VoiceCallHistoryEntry[] = [];
  const requests: ListCallsInput[] = [];
  const failures: Failure[] = [];
  let leak: readonly VoiceCallHistoryEntry[] = [];
  let truncate = false;
  let invalid = 0;

  function listCalls(input: ListCallsInput): Promise<VoiceCallHistoryResult> {
    requests.push({ agentIds: [...input.agentIds], from: input.from, to: input.to });
    const failure = failures.shift();
    if (failure !== undefined) {
      return Promise.resolve(
        failure.httpStatus === undefined
          ? { ok: false, error: failure.error }
          : { ok: false, error: failure.error, httpStatus: failure.httpStatus },
      );
    }
    const agents = new Set(input.agentIds);
    const from = input.from.getTime();
    const to = input.to.getTime();
    const listed = calls
      .filter((entry) => agents.has(entry.provider_agent_id))
      .filter((entry) => startOf(entry) >= from && startOf(entry) <= to)
      .sort((left, right) => startOf(left) - startOf(right));
    const result = {
      ok: true as const,
      calls: [...listed, ...leak],
      truncated: truncate,
      ...(invalid === 0 ? {} : { invalid }),
    };
    leak = [];
    truncate = false;
    invalid = 0;
    return Promise.resolve(result);
  }

  return {
    provider: 'retell',
    get requests() {
      return [...requests];
    },
    listCalls,
    addCall(entry) {
      calls.push(entry);
    },
    failNext(error, httpStatus) {
      failures.push({ error, httpStatus });
    },
    leakNext(entries) {
      leak = [...entries];
    },
    truncateNext() {
      truncate = true;
    },
    invalidNext(count) {
      invalid = count;
    },
  };
}
