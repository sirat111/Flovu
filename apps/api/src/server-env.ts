import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { isLoopbackHost, isSingleProxyAddress } from './proxy.js';

// Umgebung des Server-Einstiegs, einmal beim Start geprueft (ADR 0035 Punkte 3 und 4). Die Meldung nennt
// nur Feldnamen, nie Werte: Pfade und Hosts gehoeren nicht in eine Fehlermeldung, die im Log landet.

const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../web-staff/dist', import.meta.url));

// Klartext verlaesst den Rechner nie: ohne TLS darf der Server nur auf Loopback lauschen. Einzige Ausnahme ist
// die Betriebsart `proxy` (ADR 0061 Punkt 1): Klartext nur im internen Netz, angenommen nur vom Tuersteher.
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

// Leer gesetzt zaehlt wie nicht gesetzt — so kann ein Aufrufer (z. B. Playwright) TLS aus `.env`
// abschalten, ohne die Datei zu aendern.
const optionalPath = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

const TRANSPORTS = ['direct', 'proxy'] as const;

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const ServerEnvSchema = z
  .object({
    FLUVO_HOST: z.string().min(1).default('127.0.0.1'),
    FLUVO_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    FLUVO_TLS_CERT_FILE: optionalPath,
    FLUVO_TLS_KEY_FILE: optionalPath,
    FLUVO_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    FLUVO_STATIC_DIR: z.string().min(1).default(DEFAULT_STATIC_DIR),
    FLUVO_TRANSPORT: z.enum(TRANSPORTS).default('direct'),
    FLUVO_TRUSTED_PROXY: optionalPath,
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
    // Verwechslungen werden abgewiesen statt still korrigiert: Wer eine Tuersteher-Adresse setzt, aber
    // `proxy` vergisst, glaubte sich sonst geschuetzt.
    const proxy = env.FLUVO_TRANSPORT === 'proxy';
    const trustedProxy = env.FLUVO_TRUSTED_PROXY;
    if (!proxy && trustedProxy !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLUVO_TRUSTED_PROXY'],
        message: 'nur mit FLUVO_TRANSPORT=proxy',
      });
    }
    if (proxy && (trustedProxy === undefined || !isSingleProxyAddress(trustedProxy))) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLUVO_TRUSTED_PROXY'],
        message: 'genau eine IP-Adresse',
      });
    }
    // Im Container nur auf Loopback erreichte der Tuersteher fluvo nie, die Sonde bliebe trotzdem gruen.
    if (proxy && isLoopbackHost(env.FLUVO_HOST)) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLUVO_HOST'],
        message: 'proxy nicht auf Loopback',
      });
    }
    if (proxy && hasCert) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLUVO_TRANSPORT'],
        message: 'proxy ohne eigene TLS-Dateien',
      });
    }
    if (!proxy && !hasCert && !LOOPBACK_HOSTS.has(env.FLUVO_HOST)) {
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
  // Gesetzt genau in der Betriebsart `proxy`: die eine Adresse des Tuerstehers (ADR 0061).
  readonly trustedProxy?: string;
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
  if (e.FLUVO_TRANSPORT === 'proxy' && e.FLUVO_TRUSTED_PROXY !== undefined) {
    return { ...base, staticDir, trustedProxy: e.FLUVO_TRUSTED_PROXY };
  }
  if (e.FLUVO_TLS_CERT_FILE === undefined || e.FLUVO_TLS_KEY_FILE === undefined) {
    return { ...base, staticDir };
  }
  return {
    ...base,
    staticDir,
    tls: { certFile: e.FLUVO_TLS_CERT_FILE, keyFile: e.FLUVO_TLS_KEY_FILE },
  };
}
