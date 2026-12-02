import { describe, expect, it } from 'vitest';
import { logVoiceStartup, parseVoiceEnv, type VoiceStartupLog } from '../src/voice-env.js';

// Einstellungen der Telefon-KI beim Start: `FLOVU_RETELL_API_KEYS` ist eine Liste von Schluesseln, durch Komma
// getrennt. Fehlt sie oder ist sie leer, sind die Eingaenge abgeschaltet, mit einer Startzeile im Log. Eine gesetzte,
// aber kaputte Liste verhindert den Start. Kein Schluessel steht je in einer Meldung oder Logzeile. Erfundene
// Schluessel.

const KEY_A = 'key_unecht_eins_0123456789abcdef';
const KEY_B = 'key_unecht_zwei_fedcba9876543210';
const SOURCE = '198.51.100.7';

function capture(): { readonly log: VoiceStartupLog; readonly lines: string[] } {
  const lines: string[] = [];
  return {
    log: {
      info: (fields, message) => {
        lines.push(JSON.stringify({ ...fields, msg: message }));
      },
    },
    lines,
  };
}

describe('parseVoiceEnv', () => {
  it('is switched off without the variable or with an empty one', () => {
    expect(parseVoiceEnv({})).toBeUndefined();
    expect(parseVoiceEnv({ FLOVU_RETELL_API_KEYS: '' })).toBeUndefined();
    expect(parseVoiceEnv({ FLOVU_RETELL_API_KEYS: '   ' })).toBeUndefined();
  });

  it('reads one key', () => {
    expect(
      parseVoiceEnv({ FLOVU_RETELL_API_KEYS: KEY_A, FLOVU_RETELL_SOURCE_IPS: SOURCE }),
    ).toEqual({ retellApiKeys: [KEY_A], retellSourceIps: [SOURCE] });
  });

  it('reads a list of keys for a rotation, trimming the spaces around each', () => {
    expect(
      parseVoiceEnv({
        FLOVU_RETELL_API_KEYS: ` ${KEY_A} , ${KEY_B} `,
        FLOVU_RETELL_SOURCE_IPS: SOURCE,
      }),
    ).toEqual({ retellApiKeys: [KEY_A, KEY_B], retellSourceIps: [SOURCE] });
  });

  it('refuses a broken list, naming only the variable and never a key', () => {
    for (const value of [
      `${KEY_A},,${KEY_B}`,
      `${KEY_A},`,
      'zu kurz',
      `${KEY_A} ${KEY_B}`,
      'kurz',
    ]) {
      let message = '';
      try {
        parseVoiceEnv({ FLOVU_RETELL_API_KEYS: value });
      } catch (error: unknown) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message, value).toContain('FLOVU_RETELL_API_KEYS');
      expect(message).not.toContain(KEY_A);
      expect(message).not.toContain(KEY_B);
      expect(message).not.toContain(value);
    }
  });
});

describe('logVoiceStartup', () => {
  it('says in one line that the Retell inputs are off', () => {
    const { log, lines } = capture();
    logVoiceStartup(undefined, log);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ event: 'voice.retell_off' });
  });

  it('says that they are on, with the number of keys but never a key', () => {
    const { log, lines } = capture();
    logVoiceStartup({ retellApiKeys: [KEY_A, KEY_B], retellSourceIps: [SOURCE] }, log);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ event: 'voice.retell_on', keys: 2 });
    expect(lines.join('\n')).not.toContain(KEY_A);
    expect(lines.join('\n')).not.toContain(KEY_B);
  });
});

describe('parseVoiceEnv: the sources Retell sends from', () => {
  it('reads a list of addresses and networks, trimming the spaces around each', () => {
    expect(
      parseVoiceEnv({
        FLOVU_RETELL_API_KEYS: KEY_A,
        FLOVU_RETELL_SOURCE_IPS: ' 198.51.100.7 , 203.0.113.0/24,2001:db8::/32 ',
      }),
    ).toEqual({
      retellApiKeys: [KEY_A],
      retellSourceIps: ['198.51.100.7', '203.0.113.0/24', '2001:db8::/32'],
    });
  });

  // Ohne Liste koennte ein fremder Retell-Kunde ueber die gemeinsamen Absender-Adressen von Retell Anfragen schicken,
  // die keine Sperre je Quelle abwehren kann, ohne Retell selbst auszusperren. Darum ist die Liste Pflicht.
  it('refuses keys without the sources, naming only the variable', () => {
    for (const value of [undefined, '', '  ']) {
      let message = '';
      try {
        parseVoiceEnv({ FLOVU_RETELL_API_KEYS: KEY_A, FLOVU_RETELL_SOURCE_IPS: value });
      } catch (error: unknown) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toContain('FLOVU_RETELL_SOURCE_IPS');
      expect(message).not.toContain(KEY_A);
    }
  });

  it('accepts networks down to /16 for IPv4 and /32 for IPv6', () => {
    expect(
      parseVoiceEnv({
        FLOVU_RETELL_API_KEYS: KEY_A,
        FLOVU_RETELL_SOURCE_IPS: '198.51.0.0/16,2001:db8::/32',
      }),
    ).toMatchObject({ retellSourceIps: ['198.51.0.0/16', '2001:db8::/32'] });
  });

  it('refuses a broken entry, naming only the variable', () => {
    for (const value of [
      '198.51.100.7,',
      '198.51.100.256',
      '198.51.100.0/33',
      '2001:db8::/129',
      'retell.example.invalid',
      '198.51.100.0/-1',
      '198.51.100.7 203.0.113.1',
      '0.0.0.0/0',
      '::/0',
      '10.0.0.0/8',
      '198.0.0.0/15',
      '2001:db8::/31',
    ]) {
      let message = '';
      try {
        parseVoiceEnv({ FLOVU_RETELL_API_KEYS: KEY_A, FLOVU_RETELL_SOURCE_IPS: value });
      } catch (error: unknown) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message, value).toContain('FLOVU_RETELL_SOURCE_IPS');
      expect(message).not.toContain(value);
      expect(message).not.toContain(KEY_A);
    }
  });

  it('refuses sources without keys, as the inputs would stay off', () => {
    expect(() => parseVoiceEnv({ FLOVU_RETELL_SOURCE_IPS: '198.51.100.7' })).toThrow(
      /FLOVU_RETELL_SOURCE_IPS/,
    );
  });

  it('the start line names the number of sources, never an address', () => {
    const { log, lines } = capture();
    logVoiceStartup(
      { retellApiKeys: [KEY_A], retellSourceIps: ['198.51.100.7', '203.0.113.0/24'] },
      log,
    );
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      event: 'voice.retell_on',
      keys: 1,
      source_ips: 2,
    });
    expect(lines.join('\n')).not.toContain('198.51.100.7');
  });
});
