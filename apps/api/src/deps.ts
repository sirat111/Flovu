import type { Clock, IdSource, RandomBytes } from '@fluvo/core';
import { randomBytes, randomUUID } from 'node:crypto';

// Hereingereichte Umwelt der HTTP-Grenze: Uhr, ID-Erzeuger und Zufall (ADR 0020-Muster der Kern-Befehle).
// `buildApp` nimmt sie optional entgegen, damit Tests Zeit und Zufall deterministisch setzen koennen; im
// Betrieb gelten die Plattform-Quellen.
export interface ApiDeps extends Clock, IdSource, RandomBytes {}

export function defaultDeps(): ApiDeps {
  return {
    now: () => new Date(),
    newId: () => randomUUID(),
    randomBytes: (size) => randomBytes(size),
  };
}
