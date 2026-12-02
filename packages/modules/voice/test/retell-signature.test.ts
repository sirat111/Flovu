import {
  computeRetellSignature,
  createRetellProvider,
  verifyRetellSignature,
} from '@fluvo/module-voice';
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

// Signatur von Retell ueber die rohen Body-Bytes: `x-retell-signature: v=<ts>,d=<hex>`, HMAC-SHA256 mit dem
// API-Schluessel ueber Body und direkt danach `ts`, hoechstens fuenf Minuten Abweichung, gegen eine Liste von
// Schluesseln. Die erwartete Pruefsumme rechnet der Test selbst mit `node:crypto` aus, damit das Format festliegt und
// nicht aus dem Code abgeschrieben ist. Erfundene Schluessel.

const KEY_CURRENT = 'key_unecht_aktuell_0123456789abcdef';
const KEY_NEXT = 'key_unecht_naechster_fedcba9876543210';
const KEY_FOREIGN = 'key_unecht_fremd_00000000000000000';
const KEYS = [KEY_CURRENT, KEY_NEXT] as const;

const NOW = new Date('2026-12-01T10:00:00.000Z');
const TS = NOW.getTime();
const BODY = Buffer.from(
  JSON.stringify({
    event: 'call_started',
    call: { call_id: 'call_unecht_1', agent_id: 'agent_unecht_1' },
  }),
  'utf8',
);

function digest(body: Buffer, key: string, ts: number | string): string {
  return createHmac('sha256', key)
    .update(Buffer.concat([body, Buffer.from(String(ts), 'utf8')]))
    .digest('hex');
}

function header(body: Buffer, key: string, ts: number): string {
  return `v=${ts},d=${digest(body, key, ts)}`;
}

function verify(
  headerValue: string | readonly string[] | undefined,
  opts: { readonly body?: Buffer; readonly keys?: readonly string[]; readonly now?: Date } = {},
): boolean {
  return verifyRetellSignature({
    rawBody: opts.body ?? BODY,
    header: headerValue,
    keys: opts.keys ?? KEYS,
    now: opts.now ?? NOW,
  });
}

describe('computeRetellSignature', () => {
  it('is HMAC-SHA256 over the raw body followed by the timestamp, as `v=<ts>,d=<hex>`', () => {
    expect(computeRetellSignature(BODY, KEY_CURRENT, TS)).toBe(header(BODY, KEY_CURRENT, TS));
  });
});

describe('verifyRetellSignature', () => {
  it('accepts a signature made with the current key', () => {
    expect(verify(header(BODY, KEY_CURRENT, TS))).toBe(true);
  });

  it('accepts a signature made with the next key of the list, for a key rotation', () => {
    expect(verify(header(BODY, KEY_NEXT, TS))).toBe(true);
  });

  it('accepts the digest in upper case', () => {
    expect(verify(`v=${TS},d=${digest(BODY, KEY_CURRENT, TS).toUpperCase()}`)).toBe(true);
  });

  it('accepts a timestamp exactly five minutes old or ahead', () => {
    expect(verify(header(BODY, KEY_CURRENT, TS - 300_000))).toBe(true);
    expect(verify(header(BODY, KEY_CURRENT, TS + 300_000))).toBe(true);
  });

  it('rejects a timestamp more than five minutes old or ahead', () => {
    expect(verify(header(BODY, KEY_CURRENT, TS - 300_001))).toBe(false);
    expect(verify(header(BODY, KEY_CURRENT, TS + 300_001))).toBe(false);
  });

  it('rejects a missing, empty or repeated header', () => {
    expect(verify(undefined)).toBe(false);
    expect(verify('')).toBe(false);
    const valid = header(BODY, KEY_CURRENT, TS);
    expect(verify([valid, valid])).toBe(false);
  });

  it('rejects a malformed header', () => {
    const d = digest(BODY, KEY_CURRENT, TS);
    for (const value of [
      d,
      `v=${TS}`,
      `d=${d}`,
      `d=${d},v=${TS}`,
      `v=${TS}, d=${d}`,
      ` v=${TS},d=${d}`,
      `v=${TS},d=${d} `,
      `v=-${TS},d=${d}`,
      `v=${TS}.5,d=${d}`,
      `v=${TS},d=${d.slice(0, 63)}`,
      `v=${TS},d=${d}0`,
      `v=${TS},d=${d.slice(0, 63)}g`,
      `v=,d=${d}`,
      `v=${TS},d=`,
    ]) {
      expect(verify(value), value.slice(0, 20)).toBe(false);
    }
  });

  it('rejects a timestamp that is no safe integer', () => {
    const ts = '9'.repeat(30);
    expect(verify(`v=${ts},d=${digest(BODY, KEY_CURRENT, ts)}`)).toBe(false);
  });

  it('rejects a signature made with a key that is not in the list', () => {
    expect(verify(header(BODY, KEY_FOREIGN, TS))).toBe(false);
  });

  it('rejects everything when the list of keys is empty', () => {
    expect(verify(header(BODY, KEY_CURRENT, TS), { keys: [] })).toBe(false);
  });

  it('rejects a body changed by one byte after signing', () => {
    const changed = Buffer.from(BODY);
    changed[changed.length - 3] = (changed[changed.length - 3] ?? 0) ^ 0x01;
    expect(verify(header(BODY, KEY_CURRENT, TS), { body: changed })).toBe(false);
  });

  it('rejects a body with one byte more or less', () => {
    const signed = header(BODY, KEY_CURRENT, TS);
    expect(verify(signed, { body: Buffer.concat([BODY, Buffer.from(' ')]) })).toBe(false);
    expect(verify(signed, { body: BODY.subarray(0, BODY.length - 1) })).toBe(false);
  });

  it('rejects a digest that belongs to another timestamp', () => {
    expect(verify(`v=${TS},d=${digest(BODY, KEY_CURRENT, TS - 1)}`)).toBe(false);
  });

  it('rejects a digest computed over the body alone, without the timestamp', () => {
    const bodyOnly = createHmac('sha256', KEY_CURRENT).update(BODY).digest('hex');
    expect(verify(`v=${TS},d=${bodyOnly}`)).toBe(false);
  });
});

describe('createRetellProvider().verifyRequest', () => {
  const provider = () => createRetellProvider({ apiKeys: KEYS });

  it('reads the signature from the lower-case header and checks it against the list', () => {
    expect(provider().name).toBe('retell');
    expect(
      provider().verifyRequest(BODY, { 'x-retell-signature': header(BODY, KEY_NEXT, TS) }, NOW),
    ).toBe(true);
  });

  it('rejects a request without the header or with a foreign key', () => {
    expect(provider().verifyRequest(BODY, {}, NOW)).toBe(false);
    expect(
      provider().verifyRequest(BODY, { 'x-retell-signature': header(BODY, KEY_FOREIGN, TS) }, NOW),
    ).toBe(false);
  });
});

describe('createRetellProvider with an empty list of keys', () => {
  it('refuses to start, as it could never accept a request', () => {
    expect(() => createRetellProvider({ apiKeys: [] })).toThrow(/Schlüssel/);
  });
});
