import { createHash, timingSafeEqual } from 'node:crypto';

// Dienst-Schluessel der Website (ADR 0081 Punkt 2): `apps/site` schickt ihn serverseitig mit, der Browser des Gastes
// sieht ihn nie. Die Liste nimmt mehrere gueltige Schluessel, damit ein Wechsel ohne Ausfall geht. Ohne Schluessel
// gibt es die Wege der Website nicht.
//
// Ein zu kurzer oder unbrauchbarer Eintrag zaehlt als „kein Schluessel" und haelt den Start nicht auf, anders als bei den
// Schluesseln der Telefon-KI: Telefon und Annahme laufen auch mit einer falschen Website-Einstellung. Damit sie
// auffaellt, nennt die Startzeile die Zahl der uebergangenen Eintraege.

export const SITE_KEYS_ENV = 'FLOVU_SITE_KEYS';
export const SITE_KEY_HEADER = 'x-flovu-site-key';
// Die Internet-Adresse des Gastes, wie die Website sie von ihrem Tuersteher kennt. Fuer `apps/api` kommen alle Anfragen
// der Website von derselben Quelle, darum traegt diese Kopfzeile, wonach je Anschluss gebremst wird. Geglaubt wird sie
// nur mit richtigem Schluessel.
export const GUEST_ADDRESS_HEADER = 'x-flovu-guest-address';

export const SITE_KEY_MIN_LENGTH = 32;
// Sichtbare ASCII-Zeichen ohne Leerzeichen; das Komma trennt die Liste.
const SITE_KEY = /^[!-~]{32,512}$/;

export interface SiteKeys {
  readonly keys: readonly string[];
  // Wie viele Eintraege uebergangen wurden, weil sie zu kurz, zu lang oder unbrauchbar sind.
  readonly ignored: number;
}

export function parseSiteKeys(env: Readonly<Record<string, string | undefined>>): SiteKeys {
  const entries = (env[SITE_KEYS_ENV] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  const keys = entries.filter((entry) => SITE_KEY.test(entry));
  return { keys, ignored: entries.length - keys.length };
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

// Vergleich ueber Hashes und gegen jeden Schluessel, ohne beim ersten Treffer aufzuhoeren: Die Laufzeit verraet weder
// Laenge noch Anfang eines Schluessels noch, welcher passte. Eine mehrfach gesendete Kopfzeile zaehlt als ungueltig.
export function siteKeyMatches(
  presented: string | readonly string[] | undefined,
  keys: readonly string[],
): boolean {
  if (typeof presented !== 'string' || presented === '') return false;
  const given = digest(presented);
  let matches = false;
  for (const key of keys) {
    if (timingSafeEqual(given, digest(key))) matches = true;
  }
  return matches;
}

export interface SiteStartupLog {
  info(fields: Readonly<Record<string, string | number>>, message: string): void;
  warn(fields: Readonly<Record<string, string | number>>, message: string): void;
}

// Eine Startzeile, ob die Wege der Website an sind, ohne Schluessel und ohne ihre Laenge.
export function logSiteStartup(config: SiteKeys, log: SiteStartupLog): void {
  if (config.keys.length === 0) {
    log.info(
      { event: 'site.intake_off' },
      'site: website routes off (no usable entry in FLOVU_SITE_KEYS)',
    );
  } else {
    log.info({ event: 'site.intake_on', keys: config.keys.length }, 'site: website routes on');
  }
  if (config.ignored > 0) {
    log.warn(
      { event: 'site.key_ignored', ignored: config.ignored },
      'site: entries of FLOVU_SITE_KEYS ignored (expected 32 to 512 visible characters each)',
    );
  }
}
