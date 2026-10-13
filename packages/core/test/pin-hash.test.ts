import { hashPin, verifyPin, type RandomBytes } from '@fluvo/core';
import { describe, expect, it } from 'vitest';

// AP-026, Plan B3: reine PIN-Helfer (ADR 0025 Punkt 3). `hashPin` nutzt scrypt + zufaelligen Salt JE
// PIN (Salt aus `deps.randomBytes`), `verifyPin` prueft dagegen. Reiner Einheitstest, kein Netz/DB.
//
// ROT AUS DEM RICHTIGEN GRUND: `hashPin`/`verifyPin` sind in Phase 2 Stubs (werfen `not implemented`).

// Deterministische, aber JE AUFRUF VERSCHIEDENE Zufallsquelle (Salt soll unterschiedlich sein, sonst
// waeren zwei Hashes desselben PINs gleich). Zaehler statt echtem Zufall → reproduzierbar.
function countingRandom(): RandomBytes {
  let counter = 1;
  return {
    randomBytes: (size: number) => {
      const buf = Buffer.alloc(size);
      if (size >= 4) buf.writeUInt32BE(counter >>> 0, 0);
      counter += 1;
      return buf;
    },
  };
}

describe('hashPin / verifyPin — scrypt with a per-PIN salt', () => {
  it('produces DIFFERENT hashes for two equal PINs (random salt)', async () => {
    const rnd = countingRandom();
    const h1 = await hashPin('1357', rnd);
    const h2 = await hashPin('1357', rnd);
    expect(h1).not.toBe(h2);
  });

  it('verifies the correct PIN and rejects a wrong one', async () => {
    const stored = await hashPin('1357', countingRandom());
    expect(await verifyPin('1357', stored)).toBe(true);
    expect(await verifyPin('2468', stored)).toBe(false);
  });

  it('never stores the PIN plaintext inside the hash string', async () => {
    const stored = await hashPin('1357', countingRandom());
    expect(stored.includes('1357')).toBe(false);
  });
});
