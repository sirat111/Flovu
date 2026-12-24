import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOLD_MS, activeReservations, reserveNumber } from './reservations.mjs';

const NOW = Date.UTC(2026, 11, 24, 12);
const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'flovu-reservations-'));
  created.push(dir);
  return join(dir, 'numbers');
}

const reserve = (dir, used, { kind = 'ap', now = NOW, holder = 'here' } = {}) =>
  reserveNumber({ dir, kind, usedNumbers: () => used, holder, now });

// Das Alter einer Reservierung ist die Änderungszeit ihrer Datei.
function age(dir, now) {
  for (const name of readdirSync(dir)) utimesSync(join(dir, name), new Date(now), new Date(now));
}

describe('reserveNumber', () => {
  it('gives two callers in a row different numbers, although no file exists yet', () => {
    const dir = folder();
    expect(reserve(dir, [272])).toBe(273);
    expect(reserve(dir, [272])).toBe(274);
  });

  it('keeps the kinds apart', () => {
    const dir = folder();
    expect(reserve(dir, [80], { kind: 'adr' })).toBe(81);
    expect(reserve(dir, [80], { kind: 'migration' })).toBe(81);
  });

  it('gives an unused number out again once its reservation has expired', () => {
    const dir = folder();
    reserve(dir, [272]);
    age(dir, NOW);
    expect(reserve(dir, [272], { now: NOW + HOLD_MS - 1 })).toBe(274);
    age(dir, NOW);
    expect(reserve(dir, [272], { now: NOW + HOLD_MS + 1 })).toBe(273);
  });

  it('does not give an expired number to two callers', () => {
    const dir = folder();
    reserve(dir, [272]);
    age(dir, NOW - HOLD_MS - 1);
    // Der zweite Aufrufer hat denselben Stand gesehen und ist beim Anlegen einen Augenblick später dran.
    let second;
    const first = reserveNumber({
      dir,
      kind: 'ap',
      holder: 'slow',
      now: NOW,
      usedNumbers: () => {
        if (second === undefined) {
          second = 0;
          second = reserve(dir, [272], { holder: 'fast' });
        }
        return [272];
      },
    });
    expect([second, first]).toEqual([273, 274]);
  });

  it('does not hand out an expired number once its file exists', () => {
    const dir = folder();
    reserve(dir, [272]);
    age(dir, NOW - HOLD_MS - 1);
    expect(reserve(dir, [273])).toBe(274);
    expect(activeReservations(dir, NOW).map((r) => r.number)).toEqual([274]);
  });

  it('never deletes a file, because Windows then fails callers that are reading it', () => {
    const dir = folder();
    reserve(dir, [272]);
    age(dir, NOW - HOLD_MS - 1);
    reserve(dir, [274]);
    expect(readdirSync(dir)).toEqual(['ap-273.1', 'ap-275.1']);
  });

  it('counts a reservation whose content is missing', () => {
    const dir = folder();
    reserve(dir, [272]);
    writeFileSync(join(dir, 'ap-273.1'), '');
    age(dir, NOW);
    expect(reserve(dir, [272])).toBe(274);
  });
});

describe('activeReservations', () => {
  it('lists kind, number, holder and age, without the expired ones', () => {
    const dir = folder();
    reserve(dir, [80], { kind: 'adr', holder: 'C:/old' });
    age(dir, NOW - HOLD_MS - 1);
    reserve(dir, [272], { holder: 'C:/worktree-a' });
    utimesSync(join(dir, 'ap-273.1'), new Date(NOW - 60_000), new Date(NOW - 60_000));
    expect(activeReservations(dir, NOW)).toEqual([
      { kind: 'ap', number: 273, generation: 1, holder: 'C:/worktree-a', at: NOW - 60_000 },
    ]);
  });

  it('is empty before the first reservation', () => {
    expect(activeReservations(folder(), NOW)).toEqual([]);
  });
});
