import { ErasureOvertakenError } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import { retryErasure } from '../src/retry-erasure.js';

// Eine Loeschung, die der Betrieb ueberholt, laeuft genau einmal neu; alles andere wirft sofort.

function failing(errors: readonly unknown[]) {
  let calls = 0;
  return {
    run: async () => {
      const error = errors[calls];
      calls += 1;
      if (error !== undefined) throw error;
      return 'erased';
    },
    calls: () => calls,
  };
}

const deadlock = Object.assign(new Error('deadlock (erfunden)'), { code: '40P01' });

describe('retryErasure', () => {
  it.each([
    ['an order that came onto the ticket', new ErasureOvertakenError()],
    ['a deadlock', deadlock],
  ])('tries once more after %s', async (_label, error) => {
    const erasure = failing([error]);
    expect(await retryErasure(erasure.run)).toBe('erased');
    expect(erasure.calls()).toBe(2);
  });

  it('gives up after the second attempt', async () => {
    const erasure = failing([deadlock, new ErasureOvertakenError(), undefined]);
    expect(await retryErasure(erasure.run)).toBeUndefined();
    expect(erasure.calls()).toBe(2);
  });

  it('throws anything else at once', async () => {
    const broken = new Error('kaputt (erfunden)');
    const erasure = failing([broken]);
    await expect(retryErasure(erasure.run)).rejects.toBe(broken);
    expect(erasure.calls()).toBe(1);
  });
});
