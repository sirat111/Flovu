import { isIP } from 'node:net';
import { z } from 'zod';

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

// Was die Startzeile braucht; der Logger der App erfuellt es.
export interface VoiceStartupLog {
  info(fields: Readonly<Record<string, string | number>>, message: string): void;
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

// Eine Startzeile, ob die Eingaenge von Retell an sind, ohne Schluessel und ohne Adressen.
export function logVoiceStartup(config: VoiceConfig | undefined, log: VoiceStartupLog): void {
  if (config === undefined) {
    log.info(
      { event: 'voice.retell_off' },
      `voice: Retell inputs off (${RETELL_API_KEYS_ENV} unset)`,
    );
    return;
  }
  log.info(
    {
      event: 'voice.retell_on',
      keys: config.retellApiKeys.length,
      source_ips: config.retellSourceIps.length,
    },
    'voice: Retell inputs on',
  );
}
