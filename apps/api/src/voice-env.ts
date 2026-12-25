import { isIP } from 'node:net';
import type { EventRegistry } from '@fluvo/core';
import { VOICE_MODULE_KEY } from '@fluvo/module-voice';
import {
  VOICE_CREATE_ORDER_DEADLINE_MS,
  VoiceAutoPublishSchema,
  type VoiceAutoPublish,
} from '@fluvo/schemas';
import { z } from 'zod';
import { isPublicHostName } from './proxy.js';
import type { VoiceOptions } from './routes/voice-retell.js';
import type { ServerConfig } from './server-env.js';
import { voiceInboundPorts } from './voice-inbound-ports.js';

// Einstellungen der Telefon-KI, einmal beim Start geprueft. `FLOVU_RETELL_API_KEYS` ist eine Liste von API-Schluesseln
// von Retell, durch Komma getrennt; mehrere waehrend eines Schluesselwechsels. Fehlt sie oder ist sie leer, sind die
// Eingaenge von Retell abgeschaltet (404). Die Schluessel sind Geheimnisse: Eine Meldung nennt nur den Namen der
// Variable, nie einen Wert, und keine Logzeile enthaelt sie.
//
// `FLOVU_RETELL_SOURCE_IPS` nennt die Adressen oder Netze, von denen Retell sendet, durch Komma getrennt, und ist
// Pflicht, sobald Schluessel gesetzt sind: Jede andere Quelle bekommt 403, bevor ihr Body gelesen wird. Retell sendet
// fuer alle seine Kunden von denselben Adressen; eine Sperre je Quelle wuerde Retell selbst aussperren, darum gibt es
// nur diese Liste. Ein Netz darf nicht weiter sein als /16 (IPv4) bzw. /32 (IPv6), damit die Liste nicht versehentlich
// alles zulaesst.

export const RETELL_API_KEYS_ENV = 'FLOVU_RETELL_API_KEYS';
export const RETELL_SOURCE_IPS_ENV = 'FLOVU_RETELL_SOURCE_IPS';

// Ein Schluessel: sichtbare ASCII-Zeichen ohne Leerzeichen, lang genug, dass ein Bruchstueck oder ein Platzhalter
// auffaellt.
const API_KEY = /^[!-~]{16,512}$/;

const PREFIX = /^\d{1,3}$/;
// Kuerzeste und laengste erlaubte Praefixe je Familie: weiter gefasste Netze waeren keine Liste von Absendern mehr.
const PREFIX_RANGE = { 4: { min: 16, max: 32 }, 6: { min: 32, max: 128 } } as const;

// Eine Adresse oder ein Netz in CIDR-Schreibweise, IPv4 oder IPv6.
const SourceIpSchema = z.string().refine((entry) => {
  const [address = '', prefix, ...rest] = entry.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  const range = family === 4 ? PREFIX_RANGE[4] : PREFIX_RANGE[6];
  const bits = Number(prefix);
  return PREFIX.test(prefix) && bits >= range.min && bits <= range.max;
});
const SourceIpsSchema = z.array(SourceIpSchema).min(1);

// Was die Startzeilen brauchen; der Logger der App erfuellt es.
export interface VoiceStartupLog {
  info(fields: Readonly<Record<string, string | number>>, message: string): void;
  warn(fields: Readonly<Record<string, string | number>>, message: string): void;
}

export interface VoiceConfig {
  readonly retellApiKeys: readonly string[];
  readonly retellSourceIps: readonly string[];
}

function listOf(raw: string | undefined): readonly string[] | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  return raw.split(',').map((entry) => entry.trim());
}

// `undefined`: abgeschaltet. Wirft bei einer gesetzten, aber ungueltigen Liste und bei Schluesseln ohne Absender-Liste,
// damit eine falsche Einstellung den Start verhindert, statt die Eingaenge still abzuschalten oder offen zu lassen.
export function parseVoiceEnv(
  env: Readonly<Record<string, string | undefined>>,
): VoiceConfig | undefined {
  const keys = listOf(env[RETELL_API_KEYS_ENV]);
  const sources = listOf(env[RETELL_SOURCE_IPS_ENV]);
  if (keys === undefined) {
    if (sources !== undefined) {
      throw new Error(
        `${RETELL_SOURCE_IPS_ENV} ist gesetzt, ${RETELL_API_KEYS_ENV} aber nicht: Ohne Schlüssel bleiben die Eingänge aus.`,
      );
    }
    return undefined;
  }
  if (!keys.every((key) => API_KEY.test(key))) {
    throw new Error(
      `${RETELL_API_KEYS_ENV} ist ungültig: erwartet sind Schlüssel durch Komma getrennt, je 16 bis 512 sichtbare Zeichen ohne Leerzeichen.`,
    );
  }
  if (sources === undefined) {
    throw new Error(
      `${RETELL_SOURCE_IPS_ENV} fehlt: Mit ${RETELL_API_KEYS_ENV} muss auch die Liste der Absender von Retell gesetzt sein.`,
    );
  }
  const checked = SourceIpsSchema.safeParse(sources);
  if (!checked.success) {
    throw new Error(
      `${RETELL_SOURCE_IPS_ENV} ist ungültig: erwartet sind IPv4- oder IPv6-Adressen oder Netze in CIDR-Schreibweise (höchstens /16 bzw. /32 weit), durch Komma getrennt.`,
    );
  }
  return { retellApiKeys: keys, retellSourceIps: checked.data };
}

// Was die Eingaenge von Retell beim Start bekommen: Schluessel und Absender aus dieser Datei, die echten Naehte des
// Eingangs vor dem Abheben (`voiceInboundPorts`) — damit es die Route `POST /api/voice/retell/call-inbound` gibt, sobald
// Schluessel gesetzt sind — und eine abweichende Frist von `create_order` aus der Server-Umgebung
// (`FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS`). Sie gilt nur fuer Test-Restaurants: Auf dem einen Produktionsserver liesse
// eine versehentlich gesetzte kurze Frist sonst echte Bestellungen mit 503 enden. Alle anderen Restaurants behalten
// immer den Standard.
export function voiceInputsOf(
  config: VoiceConfig,
  server: Pick<ServerConfig, 'voiceCreateOrderDeadlineMs'>,
): VoiceOptions {
  const base = { ...config, inbound: voiceInboundPorts };
  if (server.voiceCreateOrderDeadlineMs === VOICE_CREATE_ORDER_DEADLINE_MS) return base;
  return { ...base, testCreateOrderDeadlineMs: server.voiceCreateOrderDeadlineMs };
}

// Eine abweichende Frist ist nur zur Probe gedacht und trifft nur Test-Restaurants; sie soll trotzdem im Protokoll
// auffallen. Darum eine Warnung beim Start, nur mit der Zahl, und nur, wenn die Telefon-KI an ist: Ohne sie gilt die
// Frist fuer niemanden.
export function logVoiceDeadlineStartup(
  voice: VoiceConfig | undefined,
  server: Pick<ServerConfig, 'voiceCreateOrderDeadlineMs'>,
  log: VoiceStartupLog,
): void {
  if (voice === undefined) return;
  if (server.voiceCreateOrderDeadlineMs === VOICE_CREATE_ORDER_DEADLINE_MS) return;
  log.warn(
    {
      event: 'voice.create_order_deadline',
      deadline_ms: server.voiceCreateOrderDeadlineMs,
      applies_to: 'test_tenants',
    },
    'voice: create_order deadline differs from the default, for test restaurants only',
  );
}

// Eine Startzeile, ob die Eingaenge von Retell an sind, ohne Schluessel und ohne Adressen.
export function logVoiceStartup(config: VoiceConfig | undefined, log: VoiceStartupLog): void {
  if (config === undefined) {
    log.info(
      // fluvo-pii-ok: im Text steht nur der Name der Umgebungsvariable, kein Wert
      { event: 'voice.retell_off' },
      `voice: Retell inputs off (${RETELL_API_KEYS_ENV} unset)`,
    );
    return;
  }
  log.info(
    // fluvo-pii-ok: nur die Anzahl der Schlüssel und Adressen, keine Werte
    {
      event: 'voice.retell_on',
      keys: config.retellApiKeys.length,
      source_ips: config.retellSourceIps.length,
    },
    'voice: Retell inputs on',
  );
}

// Abgleich der Einrichtung mit Retell. `FLOVU_RETELL_ADMIN_API_KEY` ist der Verwaltungs-Schlüssel, getrennt von den
// Schlüsseln der Eingänge; fehlt er oder ist er leer, ist der Abgleich aus. `FLOVU_VOICE_AUTO_PUBLISH` (`off` oder
// `data_only`, Standard `off`) erlaubt das Veröffentlichen nach Kartenänderungen. Die Adresse des Servers für die KI ist
// `https://` und `FLOVU_PUBLIC_HOST`; fehlt der Name zum gesetzten Schlüssel, startet der Server nicht.
export const RETELL_ADMIN_API_KEY_ENV = 'FLOVU_RETELL_ADMIN_API_KEY';
export const VOICE_AUTO_PUBLISH_ENV = 'FLOVU_VOICE_AUTO_PUBLISH';
const PUBLIC_HOST_ENV = 'FLOVU_PUBLIC_HOST';

export interface VoiceAdminConfig {
  readonly apiKey: string;
  readonly autoPublish: VoiceAutoPublish;
  readonly serverBaseUrl: string;
}

// `undefined`: Abgleich aus. Wirft bei gesetzten, aber ungültigen Werten und beim Schlüssel ohne Rechnernamen und nennt
// dabei nur den Namen der Variable: Wer den Schlüssel setzt, will den Abgleich, und soll nicht still ohne ihn starten.
// Der Schalter wird immer geprüft, auch ohne Schlüssel: Ein Tippfehler fällt beim Start auf, nicht erst, wenn der
// Schlüssel dazukommt.
export function parseVoiceAdminEnv(
  env: Readonly<Record<string, string | undefined>>,
): VoiceAdminConfig | undefined {
  const apiKey = env[RETELL_ADMIN_API_KEY_ENV];
  const host = env[PUBLIC_HOST_ENV];
  const mode = env[VOICE_AUTO_PUBLISH_ENV];
  const autoPublish = VoiceAutoPublishSchema.safeParse(
    mode === undefined || mode === '' ? 'off' : mode,
  );
  if (!autoPublish.success) {
    throw new Error(`${VOICE_AUTO_PUBLISH_ENV} ist ungültig: erlaubt sind off oder data_only.`);
  }
  if (apiKey === undefined || apiKey.trim() === '') return undefined;
  if (host === undefined || host.trim() === '') {
    throw new Error(
      `${PUBLIC_HOST_ENV} fehlt: Mit ${RETELL_ADMIN_API_KEY_ENV} muss auch der Rechnername gesetzt sein, sonst kennt die KI die Adresse des Servers nicht.`,
    );
  }
  // Der Schlüssel wird nicht getrimmt: Ein angehängter Zeilenumbruch ist ein Kopierfehler, kein Teil des Schlüssels.
  if (!API_KEY.test(apiKey)) {
    throw new Error(
      `${RETELL_ADMIN_API_KEY_ENV} ist ungültig: erwartet ist ein Schlüssel aus 16 bis 512 sichtbaren Zeichen ohne Leerzeichen.`,
    );
  }
  // Getrennte Schlüssel je Zweck: Der Server braucht für die Eingänge nur deren Schlüssel; wer an sie kommt, soll damit
  // nicht zugleich die Agenten bei Retell ändern können.
  if ((listOf(env[RETELL_API_KEYS_ENV]) ?? []).includes(apiKey)) {
    throw new Error(
      `${RETELL_ADMIN_API_KEY_ENV} ist ungültig: Derselbe Schlüssel steht auch in ${RETELL_API_KEYS_ENV}; für die Verwaltung einen eigenen Schlüssel nehmen.`,
    );
  }
  if (!isPublicHostName(host)) {
    throw new Error(
      `${PUBLIC_HOST_ENV} ist ungültig: erwartet ist genau ein Rechnername in Kleinschreibung, ohne Schema, Port oder Pfad.`,
    );
  }
  return { apiKey, autoPublish: autoPublish.data, serverBaseUrl: `https://${host}` };
}

export interface VoiceSyncStartupInputs {
  // Ob die Eingänge von Retell an sind.
  readonly inputsOn: boolean;
  readonly autoPublish?: VoiceAutoPublish;
}

// Eine Startzeile, ob die Takte der Telefon-KI laufen, ohne Werte. Maßgeblich ist, ob die App einen Takt des Moduls
// `voice` wirklich angemeldet hat. Aus sind sie nur ohne Verwaltungs-Schlüssel (ein Schlüssel ohne Rechnernamen bricht
// den Start ab), und mit ihnen der Abgleich der Anrufe und die Drift-Prüfung; sind dabei die Eingänge von Retell an,
// ist das eine Warnung, weil die KI dann keine Kartenänderung erfährt und verlorene Anruf-Enden unbemerkt bleiben.
// Markiert wird in jedem Fall.
export function logVoiceSyncStartup(
  registry: EventRegistry,
  inputs: VoiceSyncStartupInputs,
  log: VoiceStartupLog,
): void {
  if (registry.timers().some((timer) => timer.moduleKey === VOICE_MODULE_KEY)) {
    log.info(
      { event: 'voice.sync_on', auto_publish: inputs.autoPublish ?? 'off' },
      'voice: sync with Retell on',
    );
    return;
  }
  const fields = { event: 'voice.sync_off', reason: 'admin_key_missing' };
  const message =
    `voice: sync, call audit and drift check with Retell off (${RETELL_ADMIN_API_KEY_ENV} unset), ` +
    'menu changes are still marked';
  if (inputs.inputsOn) {
    log.warn(
      fields,
      // fluvo-pii-ok: fester Text mit dem Namen der Umgebungsvariable, kein Wert
      `${message}; Retell inputs are on, so the AI hears no menu change, and lost call ends and a provider outage go unnoticed`,
    );
    return;
  }
  log.info(fields, message);
}
