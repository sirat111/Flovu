import { readFileSync } from 'node:fs';
import { assertDatabaseEnv, checkDatabaseReady } from '@fluvo/db';
import { buildApp, operatorSignInLimitsFor } from './app.js';
import { parseErrorReportEnv } from './error-report/env.js';
import { installProcessErrorHandlers } from './error-report/process-handlers.js';
import {
  createWatcherHeartbeatPing,
  createWatcherReset,
  createWatcherSend,
} from './error-report/send.js';
import { warnIfLogOnlyBehindProxy, warnIfWatcherNotRearmed } from './error-report/startup.js';
import { createWatcherReporter } from './error-report/watcher-reporter.js';
import { createModuleRegistry } from './modules.js';
import { probeOperatorDatabaseOnStart, queryOperatorDatabase } from './operator/db-probe.js';
import {
  operatorAreaFromEnv,
  operatorBillingDetailsFromEnv,
  operatorContractFromEnv,
  operatorCustomerAccessFromEnv,
  restaurantOriginFor,
} from './operator/env.js';
import { parseServerEnv } from './server-env.js';
import { logSiteStartup, parseSiteKeys } from './site-key.js';
import { assertBuiltApps } from './static-dir.js';
import { throttleOptionsFor } from './throttle-defaults.js';
import {
  logVoiceDeadlineStartup,
  logVoiceStartup,
  logVoiceSyncStartup,
  parseVoiceAdminEnv,
  parseVoiceEnv,
  voiceInputsOf,
} from './voice-env.js';
import { voiceBackgroundOf } from './voice-sync-deps.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Server-Einstieg (`pnpm serve`, ADR 0035). Alles, was fehlen kann, wird VOR dem Lauschen geprueft,
// damit ein Fehlstart sofort und laut endet statt erst beim ersten Seitenaufruf.

const config = parseServerEnv(process.env);
const errorReportConfig = parseErrorReportEnv(process.env);
const voiceConfig = parseVoiceEnv(process.env);
const voiceAdminConfig = parseVoiceAdminEnv(process.env);
const siteKeys = parseSiteKeys(process.env);
assertDatabaseEnv(process.env);
// Betreiber-Bereich (ADR 0071 Punkt 1): hinter dem Tuersteher erreicht der Browser ihn ueber 443, sonst ueber den Port
// dieses Servers. Seine gebaute App braucht der Server nur, wenn der Bereich an ist.
const operatorArea = operatorAreaFromEnv(
  process.env,
  config.trustedProxy === undefined ? config.port : 443,
);
// Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Nachtrag 2026-12-14 Punkt 4): eigener Schalter,
// Standard aus, nur mit Betreiber-Bereich.
const customerAccess = operatorCustomerAccessFromEnv(process.env, operatorArea !== undefined)
  ? { restaurantOrigin: restaurantOriginFor(config) }
  : undefined;
// Rechnungsdaten je Kunde (ADR 0069, Nachtrag 2026-12-16): ebenso eigener Schalter, Standard aus.
const operatorBillingDetails = operatorBillingDetailsFromEnv(
  process.env,
  operatorArea !== undefined,
);
// Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22): ebenso eigener Schalter, Standard aus.
const operatorContract = operatorContractFromEnv(process.env, operatorArea !== undefined);
assertBuiltApps({
  staff: config.staticDir,
  ...(operatorArea === undefined ? {} : { operator: config.operatorStaticDir }),
});

// Ohne erreichbare Datenbank oder mit fehlenden Migrationen startet der Server nicht (ADR 0059 Fragen 9
// und 10): eine feste Logzeile nur mit der Art des Problems (und der Zahl fehlender Migrationen), nie mit
// Werten, dann Exit-Code 1 — Docker startet ihn neu, bis die Datenbank bereit ist.
type StartRefusal = Readonly<Record<string, string | number>>;

async function startRefusal(): Promise<StartRefusal | undefined> {
  try {
    const readiness = await checkDatabaseReady();
    if (readiness.ok) return undefined;
    return readiness.reason === 'migrations_missing'
      ? { reason: readiness.reason, missing: readiness.missing }
      : { reason: readiness.reason };
  } catch {
    // Das Journal der Migrationen fehlt oder ist unlesbar: ein Fehler im Image, nicht in der Datenbank.
    return { reason: 'journal_unreadable' };
  }
}

const refusal = await startRefusal();
if (refusal !== undefined) {
  // An Pipes schreibt Node unter Windows asynchron; die Zeile soll vor dem Ende ankommen.
  await new Promise<void>((resolve) => {
    process.stderr.write(
      `${JSON.stringify({ event: 'server_start_refused', ...refusal })}\n`,
      () => {
        resolve();
      },
    );
  });
  process.exit(1);
}

// Verwaltung und Anrufliste beim Telefon-Anbieter: nur mit eigenem Schlüssel.
const voiceBackground =
  voiceAdminConfig === undefined ? undefined : voiceBackgroundOf(voiceAdminConfig);

// Das eine Modulverzeichnis für Verteiler und Takte; die Takte der Telefon-KI (Abgleich, Drift-Abgleich, Abgleich der
// Anrufe) nur mit Verwaltungs-Schlüssel und Rechnernamen, sonst markiert das Modul nur. Die Module melden über den
// Meldeweg der App (ADR 0060); den gibt es erst mit der App, gemeldet wird aber erst, wenn die Schleifen nach `ready`
// laufen.
const registry = createModuleRegistry({
  report: {
    server: (...args) => {
      app.errorReport.server(...args);
    },
  },
  ...(voiceBackground === undefined ? {} : { voice: voiceBackground.module }),
});

const tls =
  config.tls === undefined
    ? undefined
    : { cert: readFileSync(config.tls.certFile), key: readFileSync(config.tls.keyFile) };

const app = buildApp({
  staticDir: config.staticDir,
  log: { level: config.logLevel, stream: process.stdout },
  // Outbox-Verteiler im Sekundentakt (ADR 0056 Punkt 2).
  dispatch: { intervalMs: 1_000 },
  // Loeschfrist-Durchsicht (ADR 0066 Abschnitt 6): eine Minute nach dem Start, danach taeglich.
  retention: { initialDelayMs: 60_000, intervalMs: 24 * 60 * 60 * 1_000 },
  // Aufraeum-Takt der Angebote (ADR 0070): gleich nach dem Start, danach jede Minute.
  quoteCleanup: { initialDelayMs: 0, intervalMs: 60_000 },
  // Waechter-Takt des Drucks (ADR 0060): alle halbe Minute; ein Bon wartet ab zwei Minuten auf eine Meldung.
  printWatch: { initialDelayMs: 30_000, intervalMs: 30_000 },
  // Waechter ueber den Telefon-Anbieter (ADR 0060): eine Probe alle fuenf Minuten, Meldung ab drei Fehlschlaegen in Folge.
  ...(voiceBackground === undefined
    ? {}
    : {
        voiceProviderWatch: {
          initialDelayMs: 60_000,
          intervalMs: 5 * 60_000,
          probe: voiceBackground.probe,
        },
      }),
  // Live-Meldung (ADR 0076): lauscht auf einer eigenen Datenbank-Verbindung und nimmt offene Leitungen der Tablets an.
  live: {},
  // Fehler-Meldeweg (ADR 0060): „nur Protokoll“ ohne Einstellung, sonst Protokoll plus Nachricht an den Waechter.
  appVersion: {
    current: errorReportConfig.version,
    ...(errorReportConfig.previousVersion === undefined
      ? {}
      : { previous: errorReportConfig.previousVersion }),
  },
  ...(errorReportConfig.mode === 'watcher'
    ? {
        errorReporter: (log) =>
          createWatcherReporter({
            log,
            now: () => new Date(),
            send: createWatcherSend({ url: errorReportConfig.url }),
            ...(errorReportConfig.resetUrl === undefined
              ? {}
              : { reset: createWatcherReset({ url: errorReportConfig.resetUrl }) }),
            ...(errorReportConfig.heartbeatUrl === undefined
              ? {}
              : { heartbeat: createWatcherHeartbeatPing({ url: errorReportConfig.heartbeatUrl }) }),
            content: errorReportConfig.content,
          }),
      }
    : {}),
  // Eingaenge der Telefon-KI von Retell: nur mit Schluesseln in der Umgebung, sonst abgeschaltet.
  ...(voiceConfig === undefined ? {} : { voice: voiceInputsOf(voiceConfig, config) }),
  // Vorschau und Bestellen der Website: nur mit Dienst-Schluessel in der Umgebung, sonst abgeschaltet.
  site: siteKeys,
  // Takte der Module (ADR 0056 Punkt 5).
  timers: {},
  // Das eine Modulverzeichnis fuer Verteiler und Takte.
  registry,
  ...(tls === undefined ? {} : { tls }),
  ...(config.trustedProxy === undefined ? {} : { trustedProxy: config.trustedProxy }),
  ...(config.publicHost === undefined ? {} : { publicHost: config.publicHost }),
  ...(operatorArea === undefined
    ? {}
    : {
        operator: {
          ...operatorArea,
          staticDir: config.operatorStaticDir,
          ...(customerAccess === undefined ? {} : { customerAccess }),
          billingDetails: operatorBillingDetails,
          contract: operatorContract,
          signInLimits: operatorSignInLimitsFor(config.throttleProfile),
        },
      }),
  ...(config.nodeEnv === undefined ? {} : { nodeEnv: config.nodeEnv }),
  // Nur im Ende-zu-Ende-Lauf weitere Grenzen; im Standard setzt das nichts.
  ...throttleOptionsFor(config.throttleProfile),
});

// Weite Grenzen fallen im Protokoll auf, auch wenn sie nur auf Loopback gelten.
if (config.throttleProfile !== 'standard') {
  app.log.warn(
    { event: 'throttle_profile', profile: config.throttleProfile },
    'throttle limits widened',
  );
}
// Der Zugriff auf den Betrieb eines Restaurants hat ausser dieser Einstellung keinen Riegel (ADR 0075): Ist er an, soll
// es auffallen.
if (customerAccess !== undefined) {
  app.log.warn({ event: 'operator.customer_access_on' }, 'operator access to restaurants is on');
}
warnIfLogOnlyBehindProxy(config, errorReportConfig, app.log);
warnIfWatcherNotRearmed(errorReportConfig, app.log);
logVoiceStartup(voiceConfig, app.log);
logVoiceDeadlineStartup(voiceConfig, config, app.log);
logVoiceSyncStartup(
  registry,
  {
    inputsOn: voiceConfig !== undefined,
    ...(voiceAdminConfig === undefined ? {} : { autoPublish: voiceAdminConfig.autoPublish }),
  },
  app.log,
);

logSiteStartup(siteKeys, app.log);

// Unbehandelte Fehler: Logzeile, Meldung, danach endet der Prozess wie bisher mit Exit-Code ungleich 0.
installProcessErrorHandlers({
  process,
  log: app.log,
  report: (error) => app.errorReport.server('server.process_unhandled', error),
  exit: (code) => process.exit(code),
});

// Laufende Anfragen duerfen zu Ende laufen; danach endet der Prozess, auch wenn der DB-Pool noch
// Verbindungen offen haelt.
// Haengt eine Anfrage oder der Pool, endet der Prozess nach der Frist trotzdem — mit Exit-Code 1.
const SHUTDOWN_TIMEOUT_MS = 10_000;
let closing = false;
function shutdown(): void {
  if (closing) return;
  closing = true;
  setTimeout(() => {
    app.log.error('shutdown timed out');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  app.close().then(
    () => process.exit(0),
    (error: unknown) => {
      app.log.error({ event: 'shutdown_failed', err: error }, 'shutdown failed');
      process.exit(1);
    },
  );
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

// Fastify kennt das https der serverFactory nicht und meldete sonst „http://" — die Startzeile ist aber
// die Adresse, die am Geraet geoeffnet wird.
const scheme = tls === undefined ? 'http' : 'https';
await app.listen({
  host: config.host,
  port: config.port,
  listenTextResolver: (address) =>
    `Server listening at ${address.replace(/^https?:/, `${scheme}:`)}`,
});

// Betreiber-Zugang zur Datenbank einmal pruefen, wenn der Bereich an ist; ein Fehlschlag steht im Protokoll und geht
// an den Fehler-Meldeweg, der Server laeuft fuer die Restaurants weiter.
await probeOperatorDatabaseOnStart(operatorArea !== undefined, {
  query: queryOperatorDatabase,
  log: app.log,
  report: (...args) => {
    app.errorReport.server(...args);
  },
});
