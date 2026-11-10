import { describe, expect, it, vi } from 'vitest';
import { createSeenOnce } from '../src/seen-once.js';
import { unreadableSourceLogger } from '../src/incomplete-source-log.js';

// Eine nicht lesbare Quelle der unvollständigen Bestellungen (ADR 0041, Ergänzung 2026-11-10) ist ein Fehler, keine
// Warnung: Der Inhaber sieht dann nicht alles. Ins Log kommen nur Quelle und Fehlerart, einmal je Tenant, Quelle und
// Ursache, sonst stünde ein dauerhafter Fehler bei jedem Abruf der Übersicht im Log.

const TENANT_A = '0a0a0a0a-0a0a-4a0a-8a0a-00000000000a';
const TENANT_B = '0b0b0b0b-0b0b-4b0b-8b0b-00000000000b';

function pgError(code: string): Error {
  return Object.assign(new Error('Wert (erfunden) passt nicht'), { code });
}

describe('unreadableSourceLogger', () => {
  it('logs at level error with source and the error object, once per tenant, source and cause', () => {
    const log = { error: vi.fn() };
    const firstTime = createSeenOnce(100);
    const ofA = unreadableSourceLogger(log, firstTime, TENANT_A);

    ofA('day_list', pgError('22012'));
    ofA('day_list', pgError('22012'));
    ofA('day_list', pgError('57014'));
    ofA('outage_stand', pgError('22012'));
    unreadableSourceLogger(log, firstTime, TENANT_B)('day_list', pgError('22012'));

    expect(log.error).toHaveBeenCalledTimes(4);
    expect(log.error).toHaveBeenNthCalledWith(
      1,
      { err: expect.any(Error), source: 'day_list' },
      'owner incomplete orders: source not readable',
    );
  });

  it('treats errors without a code by their type', () => {
    const log = { error: vi.fn() };
    const firstTime = createSeenOnce(100);
    const ofA = unreadableSourceLogger(log, firstTime, TENANT_A);

    ofA('open_list', new TypeError('erfunden'));
    ofA('open_list', new TypeError('erfunden'));
    ofA('open_list', new RangeError('erfunden'));

    expect(log.error).toHaveBeenCalledTimes(2);
  });
});
