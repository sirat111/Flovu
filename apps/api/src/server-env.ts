import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Umgebung des Server-Einstiegs, einmal beim Start geprueft (ADR 0035 Punkte 3 und 4). Die Meldung nennt
// nur Feldnamen, nie Werte: Pfade und Hosts gehoeren nicht in eine Fehlermeldung, die im Log landet.

const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../web-staff/dist', import.meta.url));

// Klartext verlaesst den Rechner nie: ohne TLS darf der Server nur auf Loopback lauschen.
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

// Leer gesetzt zaehlt wie nicht gesetzt — so kann ein Aufrufer (z. B. Playwright) TLS aus `.env`
// abschalten, ohne die Datei zu aendern.
const optionalPath = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const ServerEnvSchema = z
  .object({
    FLUVO_HOST: z.string().min(1).default('127.0.0.1'),
    FLUVO_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    FLUVO_TLS_CERT_FILE: optionalPath,
    FLUVO_TLS_KEY_FILE: optionalPath,
    FLUVO_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    FLUVO_STATIC_DIR: z.string().min(1).default(DEFAULT_STATIC_DIR),
  })
  .superRefine((env, ctx) => {
    const hasCert = env.FLUVO_TLS_CERT_FILE !== undefined;
    const hasKey = env.FLUVO_TLS_KEY_FILE !== undefined;
    if (hasCert !== hasKey) {
      ctx.addIssue({
        code: 'custom',
        path: [hasCert ? 'FLUVO_TLS_KEY_FILE' : 'FLUVO_TLS_CERT_FILE'],
        message: 'beide TLS-Dateien oder keine',
      });
    }
    if (!hasCert && !LOOPBACK_HOSTS.has(env.FLUVO_HOST)) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLUVO_HOST'],
        message: 'ohne TLS nur Loopback',
      });
    }
  });

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly tls?: { readonly certFile: string; readonly keyFile: string };
  readonly logLevel: (typeof LOG_LEVELS)[number];
  readonly staticDir: string;
}

export function parseServerEnv(env: NodeJS.ProcessEnv): ServerConfig {
  const parsed = ServerEnvSchema.safeParse(env);
  if (!parsed.success) {
    // Nur Pfad und unsere eigenen Regeltexte — Zods Standardtexte koennen den Eingabewert enthalten.
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join('.') || '(root)'))];
    throw new Error(
      `Server-Umgebung ungueltig (pruefe: ${fields.join(', ')}; Vorlage docs/betrieb-tablet-vorfuehrung.md).`,
    );
  }
  const e = parsed.data;
  const base = { host: e.FLUVO_HOST, port: e.FLUVO_PORT, logLevel: e.FLUVO_LOG_LEVEL };
  const staticDir = e.FLUVO_STATIC_DIR;
  if (e.FLUVO_TLS_CERT_FILE === undefined || e.FLUVO_TLS_KEY_FILE === undefined) {
    return { ...base, staticDir };
  }
  return {
    ...base,
    staticDir,
    tls: { certFile: e.FLUVO_TLS_CERT_FILE, keyFile: e.FLUVO_TLS_KEY_FILE },
  };
}
