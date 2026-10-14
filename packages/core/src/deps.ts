// Hereingereichte Abhaengigkeiten der Kern-Befehle (ADR 0020): Uhr, ID-Erzeuger und Zufallsquelle
// kommen als Parameter, damit der Kern ohne echte Zeit und echten Zufall testbar bleibt.

export interface Clock {
  readonly now: () => Date;
}
export interface IdSource {
  readonly newId: () => string;
}

// Node `crypto.randomBytes` erfuellt diese Form; im Test wird sie deterministisch ersetzt.
export interface RandomBytes {
  randomBytes(size: number): Buffer;
}
