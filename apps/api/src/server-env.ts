import { fileURLToPath } from 'node:url';
import { VOICE_CREATE_ORDER_DEADLINE_MS } from '@fluvo/schemas';
import { z } from 'zod';
import { isLoopbackHost, isPublicHostName, isSingleProxyAddress } from './proxy.js';

// Umgebung des Server-Einstiegs, einmal beim Start geprueft (ADR 0035 Punkte 3 und 4). Die Meldung nennt
// nur Feldnamen, nie Werte: Pfade und Hosts gehoeren nicht in eine Fehlermeldung, die im Log landet.

const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../web-staff/dist', import.meta.url));
// Gebraucht nur, wenn der Betreiber-Bereich an ist (ADR 0071 Punkt 1).
const DEFAULT_OPERATOR_STATIC_DIR = fileURLToPath(
  new URL('../../web-operator/dist', import.meta.url),
);

// Klartext verlaesst den Rechner nie: ohne TLS darf der Server nur auf Loopback lauschen. Einzige Ausnahme ist
// die Betriebsart `proxy` (ADR 0061 Punkt 1): Klartext nur im internen Netz, angenommen nur vom Tuersteher.
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

// Leer gesetzt zaehlt wie nicht gesetzt — so kann ein Aufrufer (z. B. Playwright) TLS aus `.env`
// abschalten, ohne die Datei zu aendern.
const optionalPath = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);

// Frist des Servers fuer `create_order`, nur fuer Test-Restaurants (`tenants.is_test`): 1 bis 6000 ms. Gesetzt nur zur
// Probe, etwa um mit einem Test-Restaurant zu belegen, dass Retell nach einem 503 wiederholt; darum ist auch 1 ms
// erlaubt. Sie darf die Standardfrist nur verkuerzen, nie verlaengern: Die Pruefliste nimmt eine Wartezeit bei Retell
// schon ab Standardfrist plus Abstand an, mit einer laengeren Frist gaebe Retell womoeglich auf, bevor das 503 ankommt.
const LONGEST_CREATE_ORDER_DEADLINE_MS = VOICE_CREATE_ORDER_DEADLINE_MS;
const createOrderDeadlineMs = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(/^[0-9]+$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(LONGEST_CREATE_ORDER_DEADLINE_MS))
    .default(VOICE_CREATE_ORDER_DEADLINE_MS),
);

const TRANSPORTS = ['direct', 'proxy'] as const;

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

// Grenzen der Anfragebremsen: `standard` ueberall, `e2e` nur fuer den Ende-zu-Ende-Lauf (siehe `throttleOptionsFor`).
const THROTTLE_PROFILES = ['standard', 'e2e'] as const;
export type ThrottleProfile = (typeof THROTTLE_PROFILES)[number];

const ServerEnvSchema = z
  .object({
    FLOVU_HOST: z.string().min(1).default('127.0.0.1'),
    FLOVU_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    FLOVU_TLS_CERT_FILE: optionalPath,
    FLOVU_TLS_KEY_FILE: optionalPath,
    FLOVU_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    FLOVU_STATIC_DIR: z.string().min(1).default(DEFAULT_STATIC_DIR),
    FLOVU_OPERATOR_STATIC_DIR: z.string().min(1).default(DEFAULT_OPERATOR_STATIC_DIR),
    FLOVU_TRANSPORT: z.enum(TRANSPORTS).default('direct'),
    FLOVU_TRUSTED_PROXY: optionalPath,
    // Rechnername, unter dem der Tuersteher fluvo erreichbar macht; nur in der Betriebsart `proxy`.
    FLOVU_PUBLIC_HOST: optionalPath,
    FLOVU_THROTTLE_PROFILE: z.enum(THROTTLE_PROFILES).default('standard'),
    FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS: createOrderDeadlineMs,
    // Nur gelesen, um im Produktions-Image (das `production` setzt) das Profil `e2e` und die unverschluesselte Herkunft
    // des Betreiber-Bereichs auszuschliessen.
    NODE_ENV: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const hasCert = env.FLOVU_TLS_CERT_FILE !== undefined;
    const hasKey = env.FLOVU_TLS_KEY_FILE !== undefined;
    if (hasCert !== hasKey) {
      ctx.addIssue({
        code: 'custom',
        path: [hasCert ? 'FLOVU_TLS_KEY_FILE' : 'FLOVU_TLS_CERT_FILE'],
        message: 'beide TLS-Dateien oder keine',
      });
    }
    // Verwechslungen werden abgewiesen statt still korrigiert: Wer eine Tuersteher-Adresse setzt, aber
    // `proxy` vergisst, glaubte sich sonst geschuetzt.
    const proxy = env.FLOVU_TRANSPORT === 'proxy';
    const trustedProxy = env.FLOVU_TRUSTED_PROXY;
    if (!proxy && trustedProxy !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_TRUSTED_PROXY'],
        message: 'nur mit FLOVU_TRANSPORT=proxy',
      });
    }
    if (proxy && (trustedProxy === undefined || !isSingleProxyAddress(trustedProxy))) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_TRUSTED_PROXY'],
        message: 'genau eine IP-Adresse',
      });
    }
    // Test- und Produktions-Adresse liegen unter derselben Domain: fluvo beantwortet nur Anfragen an genau
    // seinen Namen, und ohne Namen gaebe es nichts zu vergleichen.
    const publicHost = env.FLOVU_PUBLIC_HOST;
    if (!proxy && publicHost !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_PUBLIC_HOST'],
        message: 'nur mit FLOVU_TRANSPORT=proxy',
      });
    }
    if (proxy && (publicHost === undefined || !isPublicHostName(publicHost))) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_PUBLIC_HOST'],
        message: 'genau ein Rechnername in Kleinschreibung',
      });
    }
    // Im Container nur auf Loopback erreichte der Tuersteher fluvo nie, die Sonde bliebe trotzdem gruen.
    if (proxy && isLoopbackHost(env.FLOVU_HOST)) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_HOST'],
        message: 'proxy nicht auf Loopback',
      });
    }
    if (proxy && hasCert) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_TRANSPORT'],
        message: 'proxy ohne eigene TLS-Dateien',
      });
    }
    if (!proxy && !hasCert && !LOOPBACK_HOSTS.has(env.FLOVU_HOST)) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_HOST'],
        message: 'ohne TLS nur Loopback',
      });
    }
  })
  .superRefine((env, ctx) => {
    // Die weiten Grenzen nur, wo kein anderer Rechner den Server erreicht: Klartext auf Loopback. Ein Server mit TLS
    // oder hinter dem Tuersteher startet damit nicht, statt still schwaecher gebremst zu laufen. Das Produktions-Image
    // ist zusaetzlich ausgeschlossen: Eine Weiterleitung auf Loopback (Tunnel, Proxy auf demselben Rechner) sieht
    // der Server selbst nicht.
    const reachable =
      env.NODE_ENV === 'production' ||
      env.FLOVU_TRANSPORT === 'proxy' ||
      env.FLOVU_TLS_CERT_FILE !== undefined ||
      env.FLOVU_TLS_KEY_FILE !== undefined ||
      !LOOPBACK_HOSTS.has(env.FLOVU_HOST);
    if (env.FLOVU_THROTTLE_PROFILE === 'e2e' && reachable) {
      ctx.addIssue({
        code: 'custom',
        path: ['FLOVU_THROTTLE_PROFILE'],
        message: 'e2e nur ohne TLS auf Loopback',
      });
    }
  });

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly tls?: { readonly certFile: string; readonly keyFile: string };
  readonly logLevel: (typeof LOG_LEVELS)[number];
  readonly staticDir: string;
  // Ordner der gebauten Betreiber-App; ausgeliefert nur, wenn der Betreiber-Bereich an ist.
  readonly operatorStaticDir: string;
  readonly nodeEnv?: string;
  // Gesetzt genau in der Betriebsart `proxy`: die eine Adresse des Tuerstehers (ADR 0061).
  readonly trustedProxy?: string;
  // Gesetzt genau in der Betriebsart `proxy`: der eine Rechnername, auf den fluvo antwortet.
  readonly publicHost?: string;
  readonly throttleProfile: ThrottleProfile;
  // Frist des Servers fuer `create_order` in Millisekunden, nur fuer Test-Restaurants; ohne Einstellung der Standard
  // aus `@fluvo/schemas`.
  readonly voiceCreateOrderDeadlineMs: number;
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
  const base = {
    host: e.FLOVU_HOST,
    port: e.FLOVU_PORT,
    logLevel: e.FLOVU_LOG_LEVEL,
    throttleProfile: e.FLOVU_THROTTLE_PROFILE,
    operatorStaticDir: e.FLOVU_OPERATOR_STATIC_DIR,
    voiceCreateOrderDeadlineMs: e.FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS,
    ...(e.NODE_ENV === undefined ? {} : { nodeEnv: e.NODE_ENV }),
  };
  const staticDir = e.FLOVU_STATIC_DIR;
  if (
    e.FLOVU_TRANSPORT === 'proxy' &&
    e.FLOVU_TRUSTED_PROXY !== undefined &&
    e.FLOVU_PUBLIC_HOST !== undefined
  ) {
    return {
      ...base,
      staticDir,
      trustedProxy: e.FLOVU_TRUSTED_PROXY,
      publicHost: e.FLOVU_PUBLIC_HOST,
    };
  }
  if (e.FLOVU_TLS_CERT_FILE === undefined || e.FLOVU_TLS_KEY_FILE === undefined) {
    return { ...base, staticDir };
  }
  return {
    ...base,
    staticDir,
    tls: { certFile: e.FLOVU_TLS_CERT_FILE, keyFile: e.FLOVU_TLS_KEY_FILE },
  };
}
