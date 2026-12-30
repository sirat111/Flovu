import { describe, expect, it } from 'vitest';
import { byLikeness, districtDistance } from '../src/spoken-place.js';

// Wie nah ein Ortsteil, wie ihn die KI schreibt, am Namen einer Zone liegt (ADR 0053, Nachtrag 2026-12-30). Entschieden
// wird damit nur, ob er einer schon bestaetigten Zone widerspricht. Erfundene Namen.

const NORTH = 'Musterdorf/Nord';

describe('districtDistance', () => {
  it('ranks the same name before one that sounds alike, and both before a part of the name', () => {
    const same = districtDistance('musterdorf nord', NORTH);
    const alike = districtDistance('Musterdorf Nort', NORTH);
    const part = districtDistance('Nord', NORTH);
    expect(same).toBe(0);
    if (alike === undefined || part === undefined) throw new Error('beide passen');
    expect(alike).toBeGreaterThan(0);
    expect(part).toBeGreaterThan(alike);
  });

  it('ranks a name closer the fewer words are missing or too many', () => {
    const spoken = 'Musterdorf Süd Ortskern';
    const south = districtDistance(spoken, 'Musterdorf Süd');
    const bare = districtDistance(spoken, 'Musterdorf');
    if (south === undefined || bare === undefined) throw new Error('beide passen');
    expect(south).toBeLessThan(bare);
  });

  it('ranks a misspelt name before the shorter name it contains', () => {
    const south = districtDistance('Musterdorf Suhd', 'Musterdorf Süd');
    const bare = districtDistance('Musterdorf Suhd', 'Musterdorf');
    if (south === undefined || bare === undefined) throw new Error('beide passen');
    expect(south).toBeLessThan(bare);
  });

  it.each([
    ['Musterdorf Ost', 'Musterdorf West'],
    ['Musterdorf Süd', NORTH],
    ['Süd', NORTH],
    ['Beispielheim', NORTH],
    ['Musterdorf Nort Ortskern', NORTH],
    ['–', NORTH],
  ])('contradicts: %s is not %s', (spoken, zone) => {
    expect(districtDistance(spoken, zone)).toBeUndefined();
  });

  // Doppelte Zeichen klingen gleich; bei Ziffern und sehr kurzen Woertern sind sie ein anderer Ort.
  it.each([
    ['Musterbezirk 11', 'Musterbezirk 1'],
    ['Musterbezirk 1', 'Musterbezirk 11'],
    ['Musterdorf II', 'Musterdorf I'],
    ['Musterdorf-I', 'Musterdorf II'],
  ])('tells numbers and very short words apart: %s is not %s', (spoken, zone) => {
    expect(districtDistance(spoken, zone)).toBeUndefined();
    expect(districtDistance(zone.replace(' ', '-'), zone)).toBe(0);
  });

  it('knows a very short word by itself', () => {
    expect(districtDistance('muster-au', 'Muster Au')).toBe(0);
    expect(districtDistance('Au', 'Muster Au')).toBeDefined();
  });
});

describe('byLikeness', () => {
  const PLACES = ['Ahornfeld', 'Musterdorf Süd', 'Musterdorf Nord', 'Zederngrund'];
  const sorted = (spoken: string) => byLikeness(spoken, PLACES, (name) => name);

  it('puts what sounds alike first and keeps the order of the rest', () => {
    expect(sorted('Zedernngrunt')).toEqual([
      'Zederngrund',
      'Ahornfeld',
      'Musterdorf Süd',
      'Musterdorf Nord',
    ]);
    expect(sorted('Musterdorf Nort')[0]).toBe('Musterdorf Nord');
  });

  it('keeps the order when nothing sounds alike', () => {
    expect(sorted('Gibtsnichtviertel')).toEqual(PLACES);
  });
});
