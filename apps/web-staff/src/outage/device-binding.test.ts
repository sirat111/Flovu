import { describe, expect, it } from 'vitest';
import { hashDeviceCode } from './device-binding';

// Der Stand ist an das Gerät gebunden, ohne den Geräte-Code ein zweites Mal abzulegen: gespeichert wird nur
// sein Hash. Erfundener Code.

describe('hashDeviceCode', () => {
  it('gives the SHA-256 hash in hex, not the code', async () => {
    const hash = await hashDeviceCode('erfundener-code');

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('erfundener-code');
  });

  it('is the same for the same code and differs for another', async () => {
    expect(await hashDeviceCode('erfundener-code')).toBe(await hashDeviceCode('erfundener-code'));
    expect(await hashDeviceCode('erfundener-code')).not.toBe(await hashDeviceCode('anderer-code'));
  });
});
