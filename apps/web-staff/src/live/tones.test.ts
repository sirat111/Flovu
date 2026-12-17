import { describe, expect, it } from 'vitest';
import { RING_PERIOD_SECONDS, callbackSamples, ringSamples } from './tones';

// Die Töne entstehen im Gerät (ADR 0076). Geprüft wird, was man hört: wie viele Töne, wie hoch, wie lang.

const RATE = 8_000;

interface Heard {
  readonly from: number;
  readonly to: number;
  readonly hertz: number;
}

// Abschnitte, in denen etwas klingt (getrennt durch mindestens 30 ms Stille), und ihre Grundfrequenz.
function heardIn(samples: Float32Array): Heard[] {
  const gap = RATE * 0.03;
  const parts: { from: number; to: number }[] = [];
  samples.forEach((value, i) => {
    if (Math.abs(value) < 0.01) return;
    const last = parts[parts.length - 1];
    if (last !== undefined && i - last.to < gap) last.to = i;
    else parts.push({ from: i, to: i });
  });
  return parts.map(({ from, to }) => {
    let rising = 0;
    for (let i = from + 1; i <= to; i += 1) {
      if ((samples[i - 1] ?? 0) < 0 && (samples[i] ?? 0) >= 0) rising += 1;
    }
    return { from: from / RATE, to: to / RATE, hertz: rising / ((to - from) / RATE) };
  });
}

// Ab wann ein Ton dieser Frequenz deutlich klingt: Energie je 20-ms-Fenster (Goertzel), erstes Fenster über einem Fünftel
// des Höchstwerts.
function onsetOf(samples: Float32Array, hertz: number): number {
  const size = RATE * 0.02;
  const energies: number[] = [];
  for (let from = 0; from + size <= samples.length; from += size) {
    const coeff = 2 * Math.cos((2 * Math.PI * hertz) / RATE);
    let [prev, prev2] = [0, 0];
    for (let i = from; i < from + size; i += 1) {
      const next = (samples[i] ?? 0) + coeff * prev - prev2;
      prev2 = prev;
      prev = next;
    }
    energies.push(prev * prev + prev2 * prev2 - coeff * prev * prev2);
  }
  const peak = Math.max(...energies);
  return (energies.findIndex((energy) => energy > peak / 5) * size) / RATE;
}

describe('Töne', () => {
  it('klingelt mit einem Dreiklang: drei Töne setzen nacheinander ein, jeder höher, dann Stille bis zur Wiederholung', () => {
    const samples = ringSamples(RATE);
    expect(samples).toHaveLength(RING_PERIOD_SECONDS * RATE);
    const onsets = [523, 659, 784].map((hertz) => onsetOf(samples, hertz));
    expect(onsets[0]).toBeLessThan(0.05);
    expect(onsets[1]).toBeGreaterThan((onsets[0] ?? Infinity) + 0.1);
    expect(onsets[2]).toBeGreaterThan((onsets[1] ?? Infinity) + 0.1);
    const parts = heardIn(samples);
    expect(parts).toHaveLength(1);
    expect(parts[0]?.to).toBeLessThan(1.2);
  });

  it('meldet einen Rückruf mit einem einzelnen Ton, tiefer als jeder Ton des Klingelns', () => {
    const tones = heardIn(callbackSamples(RATE));
    expect(tones).toHaveLength(1);
    expect(tones[0]?.hertz).toBeLessThan(523 * 0.9);
    expect((tones[0]?.to ?? 0) - (tones[0]?.from ?? 0)).toBeLessThan(0.6);
  });

  it('bleibt im Pegel und beginnt und endet ohne Knacken', () => {
    for (const samples of [ringSamples(RATE), callbackSamples(RATE)]) {
      expect(Math.max(...samples.map(Math.abs))).toBeGreaterThan(0.5);
      expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(1);
      expect(Math.abs(samples[0] ?? 1)).toBeLessThan(0.01);
      expect(Math.abs(samples[samples.length - 1] ?? 1)).toBeLessThan(0.01);
    }
  });
});
