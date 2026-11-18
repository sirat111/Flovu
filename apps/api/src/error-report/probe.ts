import type { WatcherMessage } from '@fluvo/schemas';
import { ErrorReportEnvError, parseErrorReportEnv } from './env.js';
import { createWatcherSend } from './send.js';
import { watcherBody } from './watcher-body.js';

// Probe-Meldung (ADR 0060): schickt mit genau den Einstellungen des Servers eine erkennbare Nachricht `probe`
// ueber denselben Versandweg wie jede Fehlermeldung und sagt in einer festen Zeile, ob der Waechter sie
// angenommen hat. Die Melde-Adresse ist ein Geheimnis: Sie steht in keiner Zeile, auch nicht bei Fehlschlag;
// der Versand gibt nur angenommen oder nicht zurueck, und kein Fehlertext wird ausgegeben.

export const PROBE_LINES = {
  accepted: 'Probe angenommen: Der Waechter hat die Probe-Meldung bestaetigt.',
  rejected:
    'Probe nicht angenommen: Der Waechter hat nicht bestaetigt (Ablehnung, Umleitung, Zeitlimit oder nicht erreichbar).',
  logOnly: 'Kein Meldeweg eingerichtet: Modus Protokoll, keine Probe gesendet.',
  // Nur Feldnamen, nie Werte: die Melde-Adresse ist eines der Felder.
  invalidSettings: (fields: readonly string[]): string =>
    `Meldeweg-Einstellungen ungueltig, keine Probe gesendet (pruefe: ${[...fields].sort().join(', ')}).`,
  unexpected: 'Probe abgebrochen: unerwarteter Fehler, keine Aussage ueber den Waechter.',
} as const;

// Ungueltige Einstellungen haben einen eigenen Code: Sie sind kein Ausfall des Waechters.
export const PROBE_EXIT_CODES = {
  accepted: 0,
  rejected: 1,
  unexpected: 1,
  logOnly: 2,
  invalidSettings: 3,
} as const;

export interface WatcherProbeOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly out: (line: string) => void;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

// Eine Probe meldet keinen Fehler: Anzahl 0, nur Quelle und Fassung, nie eine ID aus dem Betrieb.
export function probeMessage(id: string, at: Date, version: string): WatcherMessage {
  const time = at.toISOString();
  return {
    report_id: id,
    message: 'probe',
    source: 'server',
    version,
    first_at: time,
    last_at: time,
    count: 0,
  };
}

async function probe(options: WatcherProbeOptions): Promise<number> {
  let config;
  try {
    config = parseErrorReportEnv(options.env);
  } catch (error) {
    if (!(error instanceof ErrorReportEnvError)) throw error;
    options.out(PROBE_LINES.invalidSettings(error.fields));
    return PROBE_EXIT_CODES.invalidSettings;
  }
  if (config.mode === 'log') {
    options.out(PROBE_LINES.logOnly);
    return PROBE_EXIT_CODES.logOnly;
  }
  const body = watcherBody(
    probeMessage(options.newId(), options.now(), config.version),
    config.content,
  );
  const send = createWatcherSend({
    url: config.url,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  if (await send(body)) {
    options.out(PROBE_LINES.accepted);
    return PROBE_EXIT_CODES.accepted;
  }
  options.out(PROBE_LINES.rejected);
  return PROBE_EXIT_CODES.rejected;
}

export async function runWatcherProbe(options: WatcherProbeOptions): Promise<number> {
  try {
    return await probe(options);
  } catch {
    // Nur die feste Zeile: ein Fehlertext koennte die Melde-Adresse tragen.
    options.out(PROBE_LINES.unexpected);
    return PROBE_EXIT_CODES.unexpected;
  }
}
