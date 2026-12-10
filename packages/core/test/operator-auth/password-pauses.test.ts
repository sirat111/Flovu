import { describe, expect, it } from 'vitest';
import {
  createPasswordPauses,
  OPERATOR_PASSWORD_PAUSE_MS,
  OPERATOR_PASSWORD_PAUSE_THRESHOLD,
} from '@fluvo/core/operator-auth';

// Weiche Sperre (ADR 0071 Punkt 4): 10 falsche Passwörter in Folge je Konto und je Herkunft pausieren genau
// diese Herkunft für dieses Konto 15 Minuten. Wer von woanders falsche Passwörter schickt, sperrt nur sich selbst. Der
// Zähler liegt nur im Arbeitsspeicher; die Herkunft ist dort nur Schlüssel. Die Uhr wird hereingereicht. Den Schlüssel
// der Herkunft (IPv6 als /64) bildet der Aufrufer; hier ist er ein undurchsichtiger Text.

const START = new Date('2026-12-09T10:00:00.000Z');
const LOGIN = 'betrieb.test';
const SOURCE = '198.51.100.7';
const OTHER_SOURCE = '198.51.100.8';
const later = (ms: number): Date => new Date(START.getTime() + ms);

function failTimes(
  pauses: ReturnType<typeof createPasswordPauses>,
  times: number,
  login = LOGIN,
  source = SOURCE,
): void {
  for (let i = 0; i < times; i += 1) pauses.recordWrongPassword(login, source, START);
}

describe('createPasswordPauses', () => {
  it('uses the numbers of ADR 0071', () => {
    expect(OPERATOR_PASSWORD_PAUSE_THRESHOLD).toBe(10);
    expect(OPERATOR_PASSWORD_PAUSE_MS).toBe(15 * 60 * 1000);
  });

  it('does not pause after nine wrong passwords', () => {
    const pauses = createPasswordPauses();
    failTimes(pauses, 9);
    expect(pauses.isPaused(LOGIN, SOURCE, START)).toBe(false);
  });

  it('pauses this source for this account after ten wrong passwords', () => {
    const pauses = createPasswordPauses();
    failTimes(pauses, 10);
    expect(pauses.isPaused(LOGIN, SOURCE, START)).toBe(true);
  });

  it('does not pause another source for the same account', () => {
    const pauses = createPasswordPauses();
    failTimes(pauses, 10);
    expect(pauses.isPaused(LOGIN, OTHER_SOURCE, START)).toBe(false);
  });

  it('does not pause another account from the same source', () => {
    const pauses = createPasswordPauses();
    failTimes(pauses, 10);
    expect(pauses.isPaused('anderes.konto', SOURCE, START)).toBe(false);
  });

  it('ends the pause after 15 minutes, not before', () => {
    const pauses = createPasswordPauses();
    failTimes(pauses, 10);
    expect(pauses.isPaused(LOGIN, SOURCE, later(15 * 60 * 1000 - 1))).toBe(true);
    expect(pauses.isPaused(LOGIN, SOURCE, later(15 * 60 * 1000))).toBe(false);
  });

  it('counts only wrong passwords in a row: a success starts again', () => {
    const pauses = createPasswordPauses();
    failTimes(pauses, 9);
    pauses.recordSuccess(LOGIN, SOURCE);
    failTimes(pauses, 1);
    expect(pauses.isPaused(LOGIN, SOURCE, START)).toBe(false);
  });

  // Ein neuer Prozess beginnt mit leerem Speicher: Die weiche Sperre übersteht keinen Neustart, die harte schon.
  it('starts empty in a new process', () => {
    const before = createPasswordPauses();
    failTimes(before, 10);
    const after = createPasswordPauses();
    expect(after.isPaused(LOGIN, SOURCE, START)).toBe(false);
  });

  it('keeps no more entries than its limit', () => {
    const pauses = createPasswordPauses({ maxEntries: 3 });
    for (let i = 0; i < 10; i += 1) pauses.recordWrongPassword(LOGIN, `198.51.100.${i}`, START);
    expect(pauses.size()).toBeLessThanOrEqual(3);
  });

  it('forgets entries whose time is over', () => {
    const pauses = createPasswordPauses();
    failTimes(pauses, 10);
    pauses.recordWrongPassword(LOGIN, OTHER_SOURCE, later(16 * 60 * 1000));
    expect(pauses.size()).toBe(1);
  });
});
