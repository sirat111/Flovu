import { AppVersionSchema, WatcherContentSchema, type WatcherContent } from '@fluvo/schemas';
import { z } from 'zod';
import { isPublicHostName } from '../proxy.js';

// Einstellungen des Meldewegs aus der Umgebung, einmal beim Start geprueft (ADR 0060 Abschnitte 1 und 6).
// Fehlermeldungen nennen nur Feldnamen, nie Werte: die Melde-Adresse ist ein Geheimnis.

export type ErrorReportConfig =
  | {
      readonly mode: 'log';
      readonly version: string;
      readonly previousVersion?: string;
    }
  | {
      readonly mode: 'watcher';
      readonly url: string;
      // Erfolgs-Ping nach jeder angenommenen Meldung: stellt den Waechter wieder scharf.
      readonly resetUrl?: string;
      readonly content: WatcherContent;
      readonly version: string;
      readonly previousVersion?: string;
    };

// Leer gesetzt zaehlt wie nicht gesetzt (wie in server-env.ts).
function blankAsMissing(value: unknown): unknown {
  return value === '' ? undefined : value;
}

// Rechnername der Ping-Adressen des Waechters (Healthchecks.io). Fuer Tests und lokale Attrappen laesst sich die
// Liste ueber `FLOVU_ERROR_REPORT_HOSTS` ersetzen; verglichen wird immer der ganze Name, nie ein Teil davon.
export const DEFAULT_WATCHER_HOSTS: readonly string[] = ['hc-ping.com'];

// Kommagetrennt, ohne Leerzeichen; jeder Eintrag ein Rechnername in Kleinschreibung (kein Platzhalter, keine
// IP-Adresse, kein Port).
const WatcherHostsSchema = z
  .string()
  .transform((value) => value.split(','))
  .refine((hosts) => hosts.every(isPublicHostName));

function parsedUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

// Nur https, ohne Zugangsdaten, ohne eigenen Port und nur auf einem erlaubten Rechner. Die URL liest den
// Rechnernamen klein geschrieben; ein Name mit Punkt am Ende oder weiteren Teilen ist ein anderer Rechner.
// Ist die Liste ungueltig (`null`), ist kein Rechner erlaubt: Die Pruefung bleibt geschlossen.
function isWatcherUrl(value: string, hosts: readonly string[] | null): boolean {
  if (hosts === null) return false;
  const url = parsedUrl(value);
  return (
    url !== undefined &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    hosts.includes(url.hostname)
  );
}

// Eine Adresse, die selbst eine Fehlermeldung ist, stellte den Waechter nie wieder scharf.
function isFailUrl(value: string, reportUrl: string | undefined): boolean {
  const url = parsedUrl(value);
  return value === reportUrl || (url !== undefined && /\/fail\/?$/.test(url.pathname));
}

const optionalText = z.preprocess(blankAsMissing, z.string().optional());

const ErrorReportEnvSchema = z.object({
  FLOVU_ERROR_REPORT_MODE: z.preprocess(blankAsMissing, z.enum(['log', 'watcher']).optional()),
  FLOVU_ERROR_REPORT_URL: optionalText,
  FLOVU_ERROR_REPORT_RESET_URL: optionalText,
  FLOVU_ERROR_REPORT_HOSTS: z.preprocess(blankAsMissing, WatcherHostsSchema.optional()),
  FLOVU_ERROR_REPORT_CONTENT: z.preprocess(blankAsMissing, WatcherContentSchema.optional()),
  FLOVU_APP_VERSION: z.preprocess(blankAsMissing, AppVersionSchema.optional()),
  FLOVU_PREVIOUS_APP_VERSION: z.preprocess(blankAsMissing, AppVersionSchema.optional()),
});

function setting(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

// Die Adressen haengen von Modus und Rechnerliste ab. Geprueft wird unabhaengig davon, ob andere Felder
// ungueltig sind, damit eine Fehlermeldung alle betroffenen Felder auf einmal nennt.
function addressIssues(env: NodeJS.ProcessEnv): string[] {
  const rawHosts = setting(env, 'FLOVU_ERROR_REPORT_HOSTS');
  const parsedHosts = WatcherHostsSchema.safeParse(rawHosts ?? DEFAULT_WATCHER_HOSTS.join(','));
  const hosts = parsedHosts.success ? parsedHosts.data : null;
  const reportUrl = setting(env, 'FLOVU_ERROR_REPORT_URL');
  const resetUrl = setting(env, 'FLOVU_ERROR_REPORT_RESET_URL');
  const watcher = setting(env, 'FLOVU_ERROR_REPORT_MODE') === 'watcher';
  const issues: string[] = [];
  if (reportUrl === undefined ? watcher : !isWatcherUrl(reportUrl, hosts)) {
    issues.push('FLOVU_ERROR_REPORT_URL');
  }
  // Nur zusammen mit einer Melde-Adresse im Modus `watcher`: sonst gaebe es nichts wieder scharf zu stellen,
  // und wer die Adresse setzt, glaubte sich sonst benachrichtigt.
  if (
    resetUrl !== undefined &&
    (!watcher ||
      reportUrl === undefined ||
      !isWatcherUrl(resetUrl, hosts) ||
      isFailUrl(resetUrl, reportUrl))
  ) {
    issues.push('FLOVU_ERROR_REPORT_RESET_URL');
  }
  return issues;
}

// Ungueltige Einstellungen: traegt nur die Namen der betroffenen Felder, nie Werte.
export class ErrorReportEnvError extends Error {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super(`Meldeweg-Umgebung ungueltig (pruefe: ${fields.join(', ')}).`);
    this.name = 'ErrorReportEnvError';
    this.fields = fields;
  }
}

export function parseErrorReportEnv(env: NodeJS.ProcessEnv): ErrorReportConfig {
  const parsed = ErrorReportEnvSchema.safeParse(env);
  const addresses = addressIssues(env);
  if (!parsed.success || addresses.length > 0) {
    // Nur Feldnamen — Zods Standardtexte koennen den Eingabewert enthalten.
    const fieldIssues = parsed.success
      ? []
      : parsed.error.issues.map((i) => i.path.join('.') || '(root)');
    throw new ErrorReportEnvError(
      // fluvo-pii-ok: nur Namen der Umgebungsvariablen, nie ihre Werte
      [...new Set([...fieldIssues, ...addresses])],
    );
  }
  const e = parsed.data;
  const versions = {
    version: e.FLOVU_APP_VERSION ?? 'dev',
    ...(e.FLOVU_PREVIOUS_APP_VERSION === undefined
      ? {}
      : { previousVersion: e.FLOVU_PREVIOUS_APP_VERSION }),
  };
  if (e.FLOVU_ERROR_REPORT_MODE !== 'watcher' || e.FLOVU_ERROR_REPORT_URL === undefined) {
    return { mode: 'log', ...versions };
  }
  return {
    mode: 'watcher',
    url: e.FLOVU_ERROR_REPORT_URL,
    ...(e.FLOVU_ERROR_REPORT_RESET_URL === undefined
      ? {}
      : { resetUrl: e.FLOVU_ERROR_REPORT_RESET_URL }),
    content: e.FLOVU_ERROR_REPORT_CONTENT ?? 'technical',
    ...versions,
  };
}
