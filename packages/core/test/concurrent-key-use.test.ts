import { ConcurrentKeyUseError } from '@fluvo/core';
import { describe, expect, it } from 'vitest';
import { assertRecorded } from '../src/sql-helpers.js';

// Ein Befehl hat geschrieben, aber sein Ereignis wurde nicht neu aufgezeichnet, weil derselbe Schluessel im selben
// Augenblick in einer zweiten Anfrage lief — fuer dieselbe Aktion oder eine andere. Beides ist derselbe erkennbare
// Fehler, damit die HTTP-Schicht ihn als wiederholbaren Konflikt melden kann statt als Serverfehler.

describe('assertRecorded', () => {
  it('lets a recorded event pass', () => {
    expect(() =>
      assertRecorded({ status: 'recorded', id: '1', seq: null }, 'testCommand'),
    ).not.toThrow();
  });

  it.each([
    [
      'the same action recorded by the other request',
      { status: 'already_recorded', id: '1', seq: null },
    ],
    ['another action under the same key', { status: 'idempotency_key_reused' }],
  ] as const)('throws a ConcurrentKeyUseError for %s, naming the command', (_label, event) => {
    let thrown: unknown;
    try {
      assertRecorded(event, 'testCommand: Ereignis wurde nicht neu aufgezeichnet');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConcurrentKeyUseError);
    if (!(thrown instanceof Error)) throw new Error('test: nothing was thrown');
    expect(thrown.message).toContain('testCommand');
  });
});
