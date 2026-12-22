import { parseTotpKey } from '@fluvo/core/operator-auth';
import { assertOperatorDatabaseEnv } from '@fluvo/db/operator';
import { z } from 'zod';
import { isPublicHostName } from '../proxy.js';
import { isLocalOperatorName } from './host-split.js';

// Schalter des Betreiber-Bereichs (ADR 0071 Punkt 1 „Schalter“), einmal beim Start geprueft. An ist er nur, wenn
// Rechnername, Datenbank-Zugang und Schluessel des zweiten Faktors vollstaendig sind; fehlen alle, laeuft fluvo wie
// bisher ohne Betreiber-Wege und ohne Betreiber-Pool. Ist nur ein Teil gesetzt oder ein Wert ungueltig, startet der
// Server nicht. Das Ergebnis nennt nur Feldnamen, nie Werte: darunter sind Rollen-Passwort und Schluessel.

const FIELDS = [
  'FLOVU_OPERATOR_HOST',
  'FLOVU_OPERATOR_USER',
  'FLOVU_OPERATOR_PASSWORD',
  'FLOVU_OPERATOR_TOTP_KEY',
] as const;
type Field = (typeof FIELDS)[number];

// Die Policies der Betreiber-Tabellen nennen die Rolle woertlich (Migration 0055); jeder andere Name ist ein Fehler.
const OPERATOR_ROLE = 'fluvo_operator';

const OperatorAreaEnvSchema = z.object({
  FLOVU_OPERATOR_HOST: z.string().refine(isPublicHostName),
  FLOVU_OPERATOR_USER: z.literal(OPERATOR_ROLE),
  FLOVU_OPERATOR_PASSWORD: z.string().min(1),
  FLOVU_OPERATOR_TOTP_KEY: z.string().refine((text) => parseTotpKey(text) !== null),
});

// Der oeffentliche Rechnername der Restaurants (Tuersteher-Einstellung des Servers).
const PUBLIC_HOST = 'FLOVU_PUBLIC_HOST';
const NODE_ENV = 'NODE_ENV';

export type OperatorArea =
  | { readonly kind: 'off' }
  | { readonly kind: 'on'; readonly host: string; readonly totpKey: Buffer }
  | {
      readonly kind: 'invalid';
      readonly fields: readonly (Field | typeof PUBLIC_HOST | typeof NODE_ENV)[];
    };

type Env = Readonly<Record<string, string | undefined>>;

// Leer gesetzt zaehlt wie nicht gesetzt, wie bei den uebrigen Einstellungen des Servers.
const isSet = (env: Env, field: Field): boolean => (env[field] ?? '') !== '';

function isField(value: unknown): value is Field {
  return FIELDS.some((field) => field === value);
}

export function resolveOperatorArea(env: Env): OperatorArea {
  const missing = FIELDS.filter((field) => !isSet(env, field));
  if (missing.length === FIELDS.length) return { kind: 'off' };
  if (missing.length > 0) return { kind: 'invalid', fields: missing };
  const parsed = OperatorAreaEnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path[0]))].filter(isField);
    return { kind: 'invalid', fields };
  }
  // Unter dem Betreiber-Namen gibt es nur `/api/operator/*`; traege er den Namen der Restaurants, bekaeme jeder
  // Restaurant-Weg 404. Rechnernamen unterscheiden keine Gross- und Kleinschreibung.
  const publicHost = env[PUBLIC_HOST];
  if (
    publicHost !== undefined &&
    publicHost.toLowerCase() === parsed.data.FLOVU_OPERATOR_HOST.toLowerCase()
  ) {
    return { kind: 'invalid', fields: ['FLOVU_OPERATOR_HOST', PUBLIC_HOST] };
  }
  // Ein lokaler Name taugt nur fuer den lokalen Weg ohne TLS (ADR 0071 Nachtrag 2026-12-09). In `production` gilt
  // ausnahmslos `https`, und kein Zertifikat traegt diesen Namen: Jede Anmeldung scheiterte erst im Browser.
  if (env[NODE_ENV] === 'production' && isLocalOperatorName(parsed.data.FLOVU_OPERATOR_HOST)) {
    return { kind: 'invalid', fields: ['FLOVU_OPERATOR_HOST', NODE_ENV] };
  }
  const totpKey = parseTotpKey(parsed.data.FLOVU_OPERATOR_TOTP_KEY);
  if (totpKey === null) return { kind: 'invalid', fields: ['FLOVU_OPERATOR_TOTP_KEY'] };
  return { kind: 'on', host: parsed.data.FLOVU_OPERATOR_HOST, totpKey };
}

// Fuer den Server-Start: der Bereich mit dem HTTPS-Port, unter dem der Browser ihn erreicht, oder `undefined`, wenn er
// aus ist. Unvollstaendig oder ungueltig bricht den Start ab; die Meldung nennt nur Feldnamen. Ist er an, muss auch
// die Datenbank-Umgebung des Betreiber-Pools stimmen.
export function operatorAreaFromEnv(
  env: Env,
  browserPort: number,
): { readonly host: string; readonly port: number; readonly totpKey: Buffer } | undefined {
  const area = resolveOperatorArea(env);
  if (area.kind === 'off') return undefined;
  if (area.kind === 'invalid') {
    throw new Error(
      `Betreiber-Bereich unvollstaendig oder ungueltig (pruefe: ${area.fields.join(', ')}).`,
    );
  }
  assertOperatorDatabaseEnv(env);
  return { host: area.host, port: browserPort, totpKey: area.totpKey };
}

// Schalter einzelner Teile des Betreiber-Bereichs: genau `on` oder `off`, fehlend oder leer ist aus. Alles andere bricht
// den Start ab, statt still aus oder an zu sein; ebenso `on` ohne Betreiber-Bereich, denn dann gaebe es die Wege dazu
// nicht. Die Meldung nennt nur Namen von Einstellungen, nie den Wert.
const SwitchSchema = z.enum(['off', 'on']);

function operatorSwitchFromEnv(name: string, env: Env, operatorAreaOn: boolean): boolean {
  const value = env[name];
  const parsed = SwitchSchema.safeParse(value === undefined || value === '' ? 'off' : value);
  if (!parsed.success) {
    throw new Error(`${name} ist ungueltig: erlaubt sind off oder on.`);
  }
  if (parsed.data === 'off') return false;
  if (!operatorAreaOn) {
    throw new Error(
      `${name} ist an, aber der Betreiber-Bereich ist aus (pruefe: ${FIELDS.join(', ')}).`,
    );
  }
  return true;
}

// Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Nachtrag 2026-12-14 Punkt 4).
const CUSTOMER_ACCESS = 'FLOVU_OPERATOR_CUSTOMER_ACCESS';

export function operatorCustomerAccessFromEnv(env: Env, operatorAreaOn: boolean): boolean {
  return operatorSwitchFromEnv(CUSTOMER_ACCESS, env, operatorAreaOn);
}

// Rechnungsdaten je Kunde (ADR 0069, Nachtrag 2026-12-16).
export function operatorBillingDetailsFromEnv(env: Env, operatorAreaOn: boolean): boolean {
  return operatorSwitchFromEnv('FLOVU_OPERATOR_BILLING_DETAILS', env, operatorAreaOn);
}

// Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22).
export function operatorContractFromEnv(env: Env, operatorAreaOn: boolean): boolean {
  return operatorSwitchFromEnv('FLOVU_OPERATOR_CONTRACT', env, operatorAreaOn);
}

// Adresse der Restaurant-App aus Sicht des Browsers (Schema, Name, Port): Dorthin schickt die Betreiber-App das
// Formular mit dem Einmal-Ticket, und nur diese Herkunft erlaubt ihre Content-Security-Policy dafuer. Hinter dem
// Tuersteher ist es der oeffentliche Name. Ohne ihn kennt der Server seinen Namen nur auf dem eigenen Rechner; lauscht
// er woanders, bricht der Start ab, statt eine Adresse zu raten. Die Meldung nennt nur Namen von Einstellungen.
const LOCAL_RESTAURANT_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost']);

export interface RestaurantOriginSetting {
  readonly host: string;
  readonly port: number;
  readonly tls?: unknown;
  readonly publicHost?: string;
}

export function restaurantOriginFor(setting: RestaurantOriginSetting): string {
  if (setting.publicHost !== undefined) return `https://${setting.publicHost}`;
  if (!LOCAL_RESTAURANT_HOSTS.has(setting.host)) {
    throw new Error(
      `${CUSTOMER_ACCESS} ist an, aber die Adresse der Restaurant-App ist unbekannt: Der Zugriff geht nur hinter dem Türsteher (${PUBLIC_HOST}) oder auf 127.0.0.1 und localhost.`,
    );
  }
  const scheme = setting.tls === undefined ? 'http' : 'https';
  // `origin` laesst den Standard-Port des Schemas weg, wie der Browser.
  return new URL(`${scheme}://${setting.host}:${setting.port}`).origin;
}
