import { z } from '@fluvo/schemas/zod';

// Einstellungen der Website aus Umgebungsvariablen, einmal geprüft (Regel „Validierung an jeder Systemgrenze“):
// - `FLOVU_SITE_API_URL` beim Start des Servers: der Ursprung der API, deren öffentlichen Leseweg die Website ruft.
// - `FLOVU_SITE_AUFTRITTE_DIR` beim Bau: der Ordner der Auftritte. Ohne Angabe sind es die öffentlichen Beispiele;
//   im privaten Bau zeigt er auf die echten Auftritte (ADR 0078 Punkt 3). Er wirkt nur beim Bau, weil die Auftritte
//   Code sind, der mitgebaut wird.
// Eine Ablehnung nennt nur Feldnamen, nie Werte.

type Env = Readonly<Record<string, string | undefined>>;

const API_FIELD = 'FLOVU_SITE_API_URL';
const DIR_FIELD = 'FLOVU_SITE_AUFTRITTE_DIR';
const DEFAULT_AUFTRITTE_DIR = 'auftritte';

// Nur ein Ursprung: kein Nutzerteil, kein Pfad, keine Abfrage, kein Anker. So kann die Einstellung den Leseweg nicht
// umlenken, und kein Zugang steht in einer Adresse.
const ApiBaseUrlSchema = z
  .string()
  .min(1)
  .transform((text, ctx) => {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'not a URL' });
      return z.NEVER;
    }
    const plain =
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.username === '' &&
      url.password === '' &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === '' &&
      !text.includes('?') &&
      !text.includes('#');
    if (!plain) {
      ctx.addIssue({ code: 'custom', message: 'not a plain origin' });
      return z.NEVER;
    }
    return new URL(url.origin);
  });

const AuftritteDirSchema = z
  .string()
  .min(1)
  .refine((path) => !path.includes('\u0000'));

export type RuntimeSettingsResult =
  | { readonly ok: true; readonly settings: { readonly apiBaseUrl: URL } }
  | { readonly ok: false; readonly fields: readonly string[] };

export type BuildSettingsResult =
  | { readonly ok: true; readonly auftritteDir: string }
  | { readonly ok: false; readonly fields: readonly string[] };

export interface BuildSettingsDeps {
  readonly appRoot: string;
  readonly isDirectory: (path: string) => boolean;
  readonly resolvePath: (base: string, path: string) => string;
}

export function parseRuntimeSettings(env: Env): RuntimeSettingsResult {
  const parsed = ApiBaseUrlSchema.safeParse(env[API_FIELD]);
  if (!parsed.success) return { ok: false, fields: [API_FIELD] };
  return { ok: true, settings: { apiBaseUrl: parsed.data } };
}

export function parseBuildSettings(env: Env, deps: BuildSettingsDeps): BuildSettingsResult {
  const raw = env[DIR_FIELD];
  // Leer gesetzt zählt wie nicht gesetzt, wie bei den übrigen Einstellungen.
  const value = raw === undefined || raw === '' ? DEFAULT_AUFTRITTE_DIR : raw;
  const parsed = AuftritteDirSchema.safeParse(value);
  if (!parsed.success) return { ok: false, fields: [DIR_FIELD] };
  const dir = deps.resolvePath(deps.appRoot, parsed.data);
  if (!deps.isDirectory(dir)) return { ok: false, fields: [DIR_FIELD] };
  return { ok: true, auftritteDir: dir };
}
