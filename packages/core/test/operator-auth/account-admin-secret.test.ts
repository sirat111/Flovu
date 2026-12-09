import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createOperatorAccount, resetOperatorTotp } from '@fluvo/core/operator-account-admin';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';

// Das Geheimnis des zweiten Faktors hat genau 20 Byte (ADR 0070 Punkt 4). Ein anderes, etwa ein leeres, erzeugt mit
// HMAC trotzdem gueltige Codes; die Konto-Befehle lehnen es deshalb ab, bevor sie die Datenbank beruehren.

const NOW = new Date('2026-12-09T10:00:00.000Z');
const PASSWORD = 'erfundenes Betreiber Passwort 01';
const deps = {
  now: () => NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => Buffer.alloc(size, 0x2a),
  totpKey: Buffer.alloc(32, 0x5a),
};

const codeFor = (secret: Buffer): string => totpCodeAt(secret, totpStepAt(NOW));

describe('operator account commands refuse a secret that is not 20 bytes long', () => {
  it.each([
    ['empty', Buffer.alloc(0)],
    ['19 bytes', Buffer.alloc(19, 7)],
    ['21 bytes', Buffer.alloc(21, 7)],
  ])('create refuses an %s secret', async (_label, secret) => {
    await expect(
      createOperatorAccount(
        { login: 'op.secret', password: PASSWORD, secret, code: codeFor(secret) },
        deps,
      ),
    ).resolves.toEqual({ ok: false, reason: 'invalid_secret' });
  });

  it('reset-totp refuses an empty secret', async () => {
    const secret = Buffer.alloc(0);
    await expect(
      resetOperatorTotp({ login: 'op.secret', secret, code: codeFor(secret) }, deps),
    ).resolves.toEqual({ ok: false, reason: 'invalid_secret' });
  });
});
