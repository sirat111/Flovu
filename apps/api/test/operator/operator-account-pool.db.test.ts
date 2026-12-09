import { describe, expect, it } from 'vitest';
import { operatorPoolMax } from '@fluvo/db/operator';
import {
  OPERATOR_COMMAND_POOL_MAX,
  operatorAccountPorts,
  prepareOperatorCommand,
} from '../../ops/operator-account-ports.js';

// Der Konto-Befehl laeuft als eigener Prozess neben dem Server, der bis zu zwei Verbindungen als `fluvo_operator` haelt.
// Die Rolle erlaubt drei (`CONNECTION LIMIT 3`); der Befehl haelt deshalb hoechstens eine (ADR 0070 Punkt 7). Vitest
// gibt dieser Datei ein eigenes Modul, der Pool ist hier also noch nicht entstanden.

const TOTP_KEY = Buffer.alloc(32, 0x5a).toString('base64url');

describe('operator account command connection', () => {
  it('holds at most one connection as fluvo_operator', async () => {
    expect(OPERATOR_COMMAND_POOL_MAX).toBe(1);
    expect(operatorPoolMax()).toBe(2);
    const { totpKey } = prepareOperatorCommand({
      ...process.env,
      FLOVU_OPERATOR_TOTP_KEY: TOTP_KEY,
    });
    expect(operatorPoolMax()).toBe(1);
    const ports = operatorAccountPorts(totpKey);
    const [first, second] = await Promise.all([
      ports.status({ login: 'op.unbekannt-1' }),
      ports.status({ login: 'op.unbekannt-2' }),
    ]);
    expect(first).toEqual({ ok: false, reason: 'unknown_login' });
    expect(second).toEqual({ ok: false, reason: 'unknown_login' });
    // Der Pool ist entstanden und bleibt bei einer Verbindung.
    expect(operatorPoolMax()).toBe(1);
  });

  it('refuses to start without a valid key and names only the field', () => {
    const key = 'kein gueltiger Schluessel';
    expect(() => prepareOperatorCommand({ ...process.env, FLOVU_OPERATOR_TOTP_KEY: key })).toThrow(
      /FLOVU_OPERATOR_TOTP_KEY/,
    );
  });
});
