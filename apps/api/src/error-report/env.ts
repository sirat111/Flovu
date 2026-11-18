import { AppVersionSchema, WatcherContentSchema, type WatcherContent } from '@fluvo/schemas';
import { z } from 'zod';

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
      readonly content: WatcherContent;
      readonly version: string;
      readonly previousVersion?: string;
    };

// Leer gesetzt zaehlt wie nicht gesetzt (wie in server-env.ts).
function blankAsMissing(value: unknown): unknown {
  return value === '' ? undefined : value;
}

// Nur https, ohne Zugangsdaten in der Adresse. Den festen Rechnernamen des Waechters legt dessen Wahl fest.
function isWatcherUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

const ErrorReportEnvSchema = z
  .object({
    FLOVU_ERROR_REPORT_MODE: z.preprocess(blankAsMissing, z.enum(['log', 'watcher']).optional()),
    FLOVU_ERROR_REPORT_URL: z.preprocess(
      blankAsMissing,
      z.string().refine(isWatcherUrl).optional(),
    ),
    FLOVU_ERROR_REPORT_CONTENT: z.preprocess(blankAsMissing, WatcherContentSchema.optional()),
    FLOVU_APP_VERSION: z.preprocess(blankAsMissing, AppVersionSchema.optional()),
    FLOVU_PREVIOUS_APP_VERSION: z.preprocess(blankAsMissing, AppVersionSchema.optional()),
  })
  .superRefine((env, ctx) => {
    if (env.FLOVU_ERROR_REPORT_MODE === 'watcher' && env.FLOVU_ERROR_REPORT_URL === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_ERROR_REPORT_URL'],
        message: 'fehlt',
      });
    }
  });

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
  if (!parsed.success) {
    // Nur Feldnamen — Zods Standardtexte koennen den Eingabewert enthalten.
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))];
    throw new ErrorReportEnvError(fields);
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
    content: e.FLOVU_ERROR_REPORT_CONTENT ?? 'technical',
    ...versions,
  };
}
