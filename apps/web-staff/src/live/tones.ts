// Töne als Zahlenreihen, im Gerät erzeugt: keine Datei, keine Aufzeichnung (ADR 0076 Punkt 5). Das Klingeln ist eine
// ganze Periode samt Stille, damit der Browser sie ohne Zeitgeber der Seite wiederholen kann; den drosselt er, wenn der
// Tab verborgen ist.

export const RING_PERIOD_SECONDS = 3;

interface Tone {
  readonly hertz: number;
  readonly from: number;
  readonly seconds: number;
}

// Zwei kurze, aufsteigende Töne.
const RING: readonly Tone[] = [
  { hertz: 880, from: 0, seconds: 0.2 },
  { hertz: 1175, from: 0.28, seconds: 0.28 },
];
// Ein einzelner, tieferer Ton: ohne hinzusehen vom Klingeln zu unterscheiden.
const CALLBACK: readonly Tone[] = [{ hertz: 440, from: 0, seconds: 0.45 }];

const PEAK = 0.8;
const FADE_SECONDS = 0.02;
// Ein Anteil der dreifachen Frequenz trägt auf kleinen Lautsprechern weiter als ein reiner Ton.
const OVERTONE = 0.3;

function samplesOf(tones: readonly Tone[], seconds: number, sampleRate: number) {
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  for (const { hertz, from, seconds: length } of tones) {
    const start = Math.round(from * sampleRate);
    const count = Math.round(length * sampleRate);
    for (let i = 0; i < count; i += 1) {
      const at = i / sampleRate;
      // Weich ein- und ausgeblendet, sonst knackt es.
      const fade = Math.min(1, at / FADE_SECONDS, (length - at) / FADE_SECONDS);
      const angle = 2 * Math.PI * hertz * at;
      samples[start + i] =
        (PEAK / (1 + OVERTONE)) * fade * (Math.sin(angle) + OVERTONE * Math.sin(3 * angle));
    }
  }
  return samples;
}

export function ringSamples(sampleRate: number): Float32Array<ArrayBuffer> {
  return samplesOf(RING, RING_PERIOD_SECONDS, sampleRate);
}

export function callbackSamples(sampleRate: number): Float32Array<ArrayBuffer> {
  return samplesOf(CALLBACK, 0.5, sampleRate);
}
