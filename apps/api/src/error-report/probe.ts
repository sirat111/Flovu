import type { WatcherMessage } from '@fluvo/schemas';
import { ErrorReportEnvError, parseErrorReportEnv } from './env.js';
import { createWatcherReset, createWatcherSend, type WatcherTarget } from './send.js';
import { watcherBody } from './watcher-body.js';

// Probe-Meldung (ADR 0060): schickt mit genau den Einstellungen des Servers eine erkennbare Nachricht `probe`
// ueber denselben Versandweg wie jede Fehlermeldung und sagt in einer festen Zeile, ob der Waechter sie
// angenommen hat. Die Melde-Adresse ist ein Geheimnis: Sie steht in keiner Zeile, auch nicht bei Fehlschlag;
// der Versand gibt nur angenommen oder nicht zurueck, und kein Fehlertext wird ausgegeben.
//
// Ist eine Reset-Adresse eingestellt, folgt nach der angenommenen Probe derselbe Erfolgs-Ping wie nach jeder
// Meldung: Die Probe prueft so auch, dass der Waechter danach wieder scharf ist.

export const PROBE_LINES = {
  acceptedAndArmed:
    'Probe angenommen und Waechter wieder scharf gestellt: Der Waechter hat die Probe-Meldung und den Erfolgs-Ping bestaetigt.',
  acceptedArmingFailed:
    'Probe angenommen, scharf stellen gescheitert: Der Waechter hat die Probe-Meldung bestaetigt, den Erfolgs-Ping nicht; weitere Meldungen kommen bei ihm still an.',
  acceptedNoReset:
    'Probe angenommen, keine Reset-Adresse: Der Waechter hat die Probe-Meldung bestaetigt und bleibt gestoert, bis ihn jemand wieder scharf stellt.',
  rejected:
    'Probe nicht angenommen: Der Waechter hat nicht bestaetigt (Ablehnung, Umleitung, Zeitlimit oder nicht erreichbar).',
  logOnly: 'Kein Meldeweg eingerichtet: Modus Protokoll, keine Probe gesendet.',
  // Nur Feldnamen, nie Werte: die Melde-Adresse ist eines der Felder.
  invalidSettings: (fields: readonly string[]): string =>
    `Meldeweg-Einstellungen ungueltig, keine Probe gesendet (pruefe: ${[...fields].sort().join(', ')}).`,
  unexpected: 'Probe abgebrochen: unerwarteter Fehler, keine Aussage ueber den Waechter.',
} as const;

// Ungueltige Einstellungen haben einen eigenen Code: Sie sind kein Ausfall des Waechters.
// Angenommen, aber nicht wieder scharf, ist ein Fehlschlag: Weitere Meldungen kaemen beim Waechter still an.
export const PROBE_EXIT_CODES = {
  acceptedAndArmed: 0,
  acceptedNoReset: 0,
  acceptedArmingFailed: 1,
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
  const target = (url: string): WatcherTarget => ({
    url,
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  if (!(await createWatcherSend(target(config.url))(body))) {
    options.out(PROBE_LINES.rejected);
    return PROBE_EXIT_CODES.rejected;
  }
  const outcome = await armAgain(config.resetUrl, target);
  options.out(PROBE_LINES[outcome]);
  return PROBE_EXIT_CODES[outcome];
}

// Erst nach der angenommenen Probe, nie davor und nie nach einer nicht angenommenen.
async function armAgain(
  resetUrl: string | undefined,
  target: (url: string) => WatcherTarget,
): Promise<'acceptedAndArmed' | 'acceptedArmingFailed' | 'acceptedNoReset'> {
  if (resetUrl === undefined) return 'acceptedNoReset';
  const armed = await createWatcherReset(target(resetUrl))();
  return armed ? 'acceptedAndArmed' : 'acceptedArmingFailed';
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
