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

describe('Töne', () => {
  it('klingelt mit zwei kurzen, aufsteigenden Tönen und dann Stille bis zur Wiederholung', () => {
    const samples = ringSamples(RATE);
    expect(samples).toHaveLength(RING_PERIOD_SECONDS * RATE);
    const [first, second, ...more] = heardIn(samples);
    expect(more).toEqual([]);
    expect(second?.hertz).toBeGreaterThan((first?.hertz ?? Infinity) * 1.1);
    expect(second?.to).toBeLessThan(1);
  });

  it('meldet einen Rückruf mit einem einzelnen, deutlich tieferen Ton', () => {
    const tones = heardIn(callbackSamples(RATE));
    expect(tones).toHaveLength(1);
    const lowest = Math.min(...heardIn(ringSamples(RATE)).map((tone) => tone.hertz));
    expect(tones[0]?.hertz).toBeLessThan(lowest * 0.7);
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
