import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  GUEST_ADDRESS_HEADER,
  logSiteStartup,
  parseSiteKeys,
  SITE_KEY_HEADER,
  SITE_KEY_MIN_LENGTH,
  SITE_KEYS_ENV,
  siteKeyMatches,
} from '../src/site-key.js';

// Dienst-Schluessel der Website (ADR 0081 Punkt 2): `apps/site` schickt ihn serverseitig mit, `apps/api` nimmt eine
// Liste gueltiger Schluessel, damit ein Wechsel ohne Ausfall geht. Ein zu kurzer oder unbrauchbarer Eintrag zaehlt als
// „kein Schluessel" und haelt den Start nie auf: Telefon und Annahme laufen auch mit einer falschen Website-Einstellung.
// Kein Schluessel, kein Teil davon und keine Laenge steht je in einer Logzeile. Die Schluessel entstehen im Test.

function freshKey(length: number): string {
  // Hex, damit jede Laenge genau trifft und nur sichtbare ASCII-Zeichen vorkommen.
  return randomBytes(Math.ceil(length / 2))
    .toString('hex')
    .slice(0, length);
}

// Laengen, die sonst in keiner Startzeile vorkommen: So faellt auf, wenn eine Zeile die Laenge eines Schluessels nennt.
const KEY_A = freshKey(47);
const KEY_B = freshKey(53);
const SHORT_KEY = freshKey(SITE_KEY_MIN_LENGTH - 1);

interface CapturedLine {
  readonly level: 'info' | 'warn';
  readonly fields: Readonly<Record<string, string | number>>;
  readonly message: string;
}

function capture() {
  const lines: CapturedLine[] = [];
  return {
    lines,
    log: {
      info: (fields: Readonly<Record<string, string | number>>, message: string): void => {
        lines.push({ level: 'info', fields: { ...fields }, message });
      },
      warn: (fields: Readonly<Record<string, string | number>>, message: string): void => {
        lines.push({ level: 'warn', fields: { ...fields }, message });
      },
    },
  };
}

describe('names of the website key', () => {
  it('reads FLOVU_SITE_KEYS and the two headers, and asks for at least 32 characters', () => {
    expect(SITE_KEYS_ENV).toBe('FLOVU_SITE_KEYS');
    expect(SITE_KEY_HEADER).toBe('x-flovu-site-key');
    expect(GUEST_ADDRESS_HEADER).toBe('x-flovu-guest-address');
    expect(SITE_KEY_MIN_LENGTH).toBe(32);
  });
});

describe('parseSiteKeys', () => {
  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['only spaces', '   '],
    ['only commas and spaces', ' , ,, '],
  ])(
    'switches the website off when the list is %s, without counting anything as ignored',
    (_, value) => {
      expect(parseSiteKeys({ [SITE_KEYS_ENV]: value })).toEqual({ keys: [], ignored: 0 });
    },
  );

  it('reads one key and trims the spaces around it', () => {
    expect(parseSiteKeys({ [SITE_KEYS_ENV]: `  ${KEY_A}  ` })).toEqual({
      keys: [KEY_A],
      ignored: 0,
    });
  });

  it('reads two keys for a change without downtime, in their order', () => {
    expect(parseSiteKeys({ [SITE_KEYS_ENV]: ` ${KEY_A} , ${KEY_B} ` })).toEqual({
      keys: [KEY_A, KEY_B],
      ignored: 0,
    });
  });

  it('skips empty pieces between commas without counting them', () => {
    expect(parseSiteKeys({ [SITE_KEYS_ENV]: `${KEY_A},,${KEY_B},` })).toEqual({
      keys: [KEY_A, KEY_B],
      ignored: 0,
    });
  });

  it('accepts exactly 32 and exactly 512 characters', () => {
    const shortest = freshKey(32);
    const longest = freshKey(512);
    expect(parseSiteKeys({ [SITE_KEYS_ENV]: `${shortest},${longest}` })).toEqual({
      keys: [shortest, longest],
      ignored: 0,
    });
  });

  it.each([
    ['31 characters', SHORT_KEY],
    ['513 characters', freshKey(513)],
    ['an inner space', `${freshKey(20)} ${freshKey(20)}`],
    ['a tab', `${freshKey(20)}\t${freshKey(20)}`],
    ['a character outside ASCII', `${freshKey(40)}ä`],
    ['a control character', `${freshKey(40)}\u0007`],
  ])('leaves out an entry with %s and counts it as ignored', (_, entry) => {
    expect(parseSiteKeys({ [SITE_KEYS_ENV]: `${KEY_A},${entry}` })).toEqual({
      keys: [KEY_A],
      ignored: 1,
    });
  });

  it('switches the website off when every entry is unusable, counting each', () => {
    expect(parseSiteKeys({ [SITE_KEYS_ENV]: `${SHORT_KEY}, kurz ,${freshKey(600)}` })).toEqual({
      keys: [],
      ignored: 3,
    });
  });

  it('never throws, whatever the variable holds', () => {
    for (const value of ['kurz', ',', `${KEY_A} ${KEY_B}`, '\u0000'.repeat(40), 'ä'.repeat(64)]) {
      expect(() => parseSiteKeys({ [SITE_KEYS_ENV]: value }), value).not.toThrow();
    }
  });

  it('reads only its own variable', () => {
    expect(parseSiteKeys({ FLOVU_OPERATOR_KEY: KEY_A, FLOVU_RETELL_API_KEYS: KEY_B })).toEqual({
      keys: [],
      ignored: 0,
    });
  });
});

describe('siteKeyMatches', () => {
  const keys = [KEY_A, KEY_B];

  it.each<[string, string | readonly string[] | undefined, boolean]>([
    ['the first key', KEY_A, true],
    ['the second key', KEY_B, true],
    ['a missing header', undefined, false],
    ['an empty header', '', false],
    ['a wrong key', freshKey(47), false],
    ['the key with one character more', `${KEY_A}x`, false],
    ['the key with one character less', KEY_A.slice(0, -1), false],
    ['the key with a space in front', ` ${KEY_A}`, false],
    ['both keys joined', `${KEY_A},${KEY_B}`, false],
    ['the header sent twice with the right key', [KEY_A, KEY_A], false],
    ['the header sent twice with both keys', [KEY_A, KEY_B], false],
  ])('%s → %s', (_, presented, expected) => {
    expect(siteKeyMatches(presented, keys)).toBe(expected);
  });

  it('opens nothing without keys', () => {
    expect(siteKeyMatches(KEY_A, [])).toBe(false);
    expect(siteKeyMatches('', [])).toBe(false);
    expect(siteKeyMatches(undefined, [])).toBe(false);
  });
});

describe('logSiteStartup', () => {
  function everything(lines: readonly CapturedLine[]): string {
    return JSON.stringify(lines);
  }

  it('says in one info line that the website intake is off', () => {
    const { log, lines } = capture();
    logSiteStartup({ keys: [], ignored: 0 }, log);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe('info');
    expect(lines[0]?.fields).toEqual({ event: 'site.intake_off' });
  });

  it('says in one info line that it is on, with the number of keys only', () => {
    const { log, lines } = capture();
    logSiteStartup({ keys: [KEY_A, KEY_B], ignored: 0 }, log);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.level).toBe('info');
    expect(lines[0]?.fields).toEqual({ event: 'site.intake_on', keys: 2 });
  });

  it('warns with the number of ignored entries, next to the line that it is on', () => {
    const { log, lines } = capture();
    logSiteStartup({ keys: [KEY_A], ignored: 2 }, log);
    expect(lines.map((line) => [line.level, line.fields])).toEqual([
      ['info', { event: 'site.intake_on', keys: 1 }],
      ['warn', { event: 'site.key_ignored', ignored: 2 }],
    ]);
  });

  it('warns about ignored entries also when they leave the website off', () => {
    const { log, lines } = capture();
    logSiteStartup({ keys: [], ignored: 1 }, log);
    expect(lines.map((line) => [line.level, line.fields])).toEqual([
      ['info', { event: 'site.intake_off' }],
      ['warn', { event: 'site.key_ignored', ignored: 1 }],
    ]);
  });

  it('never names a key, a part of it or its length', () => {
    const { log, lines } = capture();
    const config = parseSiteKeys({ [SITE_KEYS_ENV]: `${KEY_A},${SHORT_KEY},${KEY_B}` });
    logSiteStartup(config, log);
    const text = everything(lines);
    for (const key of [KEY_A, KEY_B, SHORT_KEY]) {
      expect(text).not.toContain(key.slice(0, 8));
      expect(text).not.toContain(key.slice(-8));
    }
    for (const length of [KEY_A.length, KEY_B.length, SHORT_KEY.length]) {
      expect(text).not.toContain(String(length));
    }
  });
});
