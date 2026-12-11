import { randomUUID } from 'node:crypto';
import { createEventRegistry, type EventRegistry } from '@fluvo/core';
import { registerVoiceModule, VOICE_MODULE_KEY } from '@fluvo/module-voice';
import { createFakeAgentAdmin } from '@fluvo/module-voice/testing';
import { describe, expect, it } from 'vitest';
import {
  logVoiceStartup,
  logVoiceSyncStartup,
  parseVoiceAdminEnv,
  parseVoiceEnv,
  type VoiceStartupLog,
  type VoiceSyncStartupInputs,
} from '../src/voice-env.js';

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
        lines.push(JSON.stringify({ ...fields, level: 'info', msg: message }));
      },
      warn: (fields, message) => {
        lines.push(JSON.stringify({ ...fields, level: 'warn', msg: message }));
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

// Abgleich der Einrichtung mit Retell: eigener Verwaltungs-Schlüssel, Schalter fürs automatische Veröffentlichen und die
// Adresse des Servers aus `FLOVU_PUBLIC_HOST`. Fehlt Schlüssel oder Rechnername, ist der Abgleich aus; ein gesetzter,
// aber ungültiger Wert verhindert den Start und nennt nur den Namen der Variable. Erfundene Schlüssel und Namen.
describe('parseVoiceAdminEnv', () => {
  const ADMIN_KEY = 'key_unecht_verwaltung_0123456789abcdef';
  const HOST = 'fluvo-test.invalid';

  function messageOf(env: Readonly<Record<string, string | undefined>>): string {
    try {
      parseVoiceAdminEnv(env);
    } catch (error: unknown) {
      return error instanceof Error ? error.message : String(error);
    }
    return '';
  }

  it('is switched off without the key or with an empty key', () => {
    expect(parseVoiceAdminEnv({ FLOVU_PUBLIC_HOST: HOST })).toBeUndefined();
    expect(
      parseVoiceAdminEnv({ FLOVU_RETELL_ADMIN_API_KEY: '', FLOVU_PUBLIC_HOST: HOST }),
    ).toBeUndefined();
    expect(
      parseVoiceAdminEnv({ FLOVU_RETELL_ADMIN_API_KEY: '   ', FLOVU_PUBLIC_HOST: HOST }),
    ).toBeUndefined();
  });

  it('refuses the admin key without the host name, naming only the variables', () => {
    for (const host of [undefined, '', '  ']) {
      const message = messageOf({ FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY, FLOVU_PUBLIC_HOST: host });
      expect(message).toContain('FLOVU_PUBLIC_HOST');
      expect(message).not.toContain(ADMIN_KEY);
    }
  });

  it('the keys of the inputs do not switch the sync on', () => {
    expect(
      parseVoiceAdminEnv({ FLOVU_RETELL_API_KEYS: KEY_A, FLOVU_PUBLIC_HOST: HOST }),
    ).toBeUndefined();
  });

  it('reads the key and the server address, with automatic publishing off by default', () => {
    expect(
      parseVoiceAdminEnv({ FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY, FLOVU_PUBLIC_HOST: HOST }),
    ).toEqual({
      apiKey: ADMIN_KEY,
      autoPublish: 'off',
      serverBaseUrl: 'https://fluvo-test.invalid',
    });
  });

  it('reads the switch for automatic publishing', () => {
    for (const [value, mode] of [
      ['off', 'off'],
      ['data_only', 'data_only'],
      ['', 'off'],
    ]) {
      expect(
        parseVoiceAdminEnv({
          FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY,
          FLOVU_PUBLIC_HOST: HOST,
          FLOVU_VOICE_AUTO_PUBLISH: value,
        }),
      ).toMatchObject({ autoPublish: mode });
    }
  });

  it('refuses an unknown switch value, naming only the variable', () => {
    for (const value of ['on', 'true', 'all', 'DATA_ONLY']) {
      const message = messageOf({
        FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY,
        FLOVU_PUBLIC_HOST: HOST,
        FLOVU_VOICE_AUTO_PUBLISH: value,
      });
      expect(message, value).toContain('FLOVU_VOICE_AUTO_PUBLISH');
      expect(message).not.toContain(ADMIN_KEY);
    }
  });

  it('refuses an unknown switch value also without the admin key, so a typo shows before the key comes', () => {
    for (const env of [
      { FLOVU_PUBLIC_HOST: HOST, FLOVU_VOICE_AUTO_PUBLISH: 'on' },
      { FLOVU_RETELL_ADMIN_API_KEY: '', FLOVU_VOICE_AUTO_PUBLISH: 'DATA_ONLY' },
    ]) {
      expect(messageOf(env)).toContain('FLOVU_VOICE_AUTO_PUBLISH');
    }
    expect(parseVoiceAdminEnv({ FLOVU_VOICE_AUTO_PUBLISH: 'data_only' })).toBeUndefined();
  });

  it('refuses a broken key, naming only the variable and never the value', () => {
    for (const value of [
      'k3y-unecht',
      `${ADMIN_KEY} ${ADMIN_KEY}`,
      `${ADMIN_KEY}
`,
      'ä'.repeat(20),
    ]) {
      const message = messageOf({ FLOVU_RETELL_ADMIN_API_KEY: value, FLOVU_PUBLIC_HOST: HOST });
      expect(message, value).toContain('FLOVU_RETELL_ADMIN_API_KEY');
      expect(message).not.toContain(value.trim());
    }
  });

  it('refuses an admin key that is also a key of the inputs, naming only the variables', () => {
    for (const keys of [ADMIN_KEY, `${KEY_A},${ADMIN_KEY}`, `${KEY_A}, ${ADMIN_KEY} `]) {
      const message = messageOf({
        FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY,
        FLOVU_PUBLIC_HOST: HOST,
        FLOVU_RETELL_API_KEYS: keys,
      });
      expect(message, keys).toContain('FLOVU_RETELL_ADMIN_API_KEY');
      expect(message).toContain('FLOVU_RETELL_API_KEYS');
      expect(message).not.toContain(ADMIN_KEY);
      expect(message).not.toContain(KEY_A);
    }
    expect(
      parseVoiceAdminEnv({
        FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY,
        FLOVU_PUBLIC_HOST: HOST,
        FLOVU_RETELL_API_KEYS: KEY_A,
      }),
    ).toMatchObject({ apiKey: ADMIN_KEY });
  });

  it('refuses a host name that gives no plain https origin', () => {
    for (const host of [
      'https://fluvo-test.invalid',
      'fluvo-test.invalid/pfad',
      'mit leerzeichen',
    ]) {
      const message = messageOf({ FLOVU_RETELL_ADMIN_API_KEY: ADMIN_KEY, FLOVU_PUBLIC_HOST: host });
      expect(message, host).toContain('FLOVU_PUBLIC_HOST');
      expect(message).not.toContain(ADMIN_KEY);
    }
  });
});

// Startzeile des Abgleich-Takts: Sie sagt, ob die App den Takt wirklich angemeldet hat, nicht was die Umgebung
// verspricht. Ist er an, nennt die Zeile den Schalter fürs Veröffentlichen, nie den Schlüssel oder den Rechnernamen. Ist
// er aus, steht der Grund da: Der Verwaltungs-Schlüssel fehlt. Sind dabei die Eingänge von Retell an, ist das eine
// Warnung — Anrufe kommen an, aber die KI erfährt keine Kartenänderung. Markiert wird in jedem Fall weiter.
describe('logVoiceSyncStartup', () => {
  const ADMIN_KEY = 'key_unecht_verwaltung_0123456789abcdef';

  function registryWith(sync: boolean) {
    const registry = createEventRegistry();
    registry.module(VOICE_MODULE_KEY, (ctx) => {
      registerVoiceModule(
        ctx,
        sync
          ? {
              sync: {
                deps: {
                  admin: createFakeAgentAdmin(),
                  serverBaseUrl: 'https://fluvo-test.invalid',
                  autoPublish: 'data_only',
                  now: () => new Date('2026-12-04T09:00:00.000Z'),
                  newLeaseToken: () => randomUUID(),
                },
              },
            }
          : {},
      );
    });
    return registry;
  }

  function lineOf(
    registry: EventRegistry,
    inputs: VoiceSyncStartupInputs,
  ): Record<string, unknown> {
    const { log, lines } = capture();
    logVoiceSyncStartup(registry, inputs, log);
    expect(lines).toHaveLength(1);
    const parsed: unknown = JSON.parse(lines[0] ?? '');
    if (typeof parsed !== 'object' || parsed === null) throw new Error('keine Zeile');
    return Object.fromEntries(Object.entries(parsed));
  }

  it('says the sync is on when the app registered its timer, with the publish switch but never a key', () => {
    const line = lineOf(registryWith(true), { inputsOn: true, autoPublish: 'data_only' });
    expect(line).toMatchObject({
      level: 'info',
      event: 'voice.sync_on',
      auto_publish: 'data_only',
    });
    expect(JSON.stringify(line)).not.toContain(ADMIN_KEY);
  });

  it('says the sync is off when no timer is registered, whatever the settings say', () => {
    expect(
      lineOf(registryWith(false), { inputsOn: false, autoPublish: 'data_only' }),
    ).toMatchObject({
      level: 'info',
      event: 'voice.sync_off',
      reason: 'admin_key_missing',
    });
  });

  it('warns that the sync is off while the Retell inputs are on', () => {
    expect(lineOf(registryWith(false), { inputsOn: true })).toMatchObject({
      level: 'warn',
      event: 'voice.sync_off',
      reason: 'admin_key_missing',
    });
  });

  it('names what else stays off without the admin key: the call audit and the drift check', () => {
    for (const inputsOn of [true, false]) {
      const message = String(lineOf(registryWith(false), { inputsOn })['msg']);
      expect(message).toContain('call audit');
      expect(message).toContain('drift check');
    }
  });
});
