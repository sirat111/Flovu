import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import { buildApp } from '../../src/app.js';
import { defaultDeps } from '../../src/deps.js';

// Hilfen fuer die Tests des Loggers (Regel 8): Gepruefte Zeilen kommen immer vom Logger, wie `buildApp` ihn
// einrichtet, ohne Datenbank, weil die Erreichbarkeitspruefung am Adapter ersetzt ist. Die Tests sehen nur
// die geschriebenen Zeilen, nie das Innere des Loggers.

// Obergrenze einer Zeile: Die Bereinigung begrenzt einen Aufruf auf etwa 8 KB, die Zeile mit Zeit, Stufe und
// Meldung bleibt deutlich darunter.
export const MAX_LINE_BYTES = 16 * 1024;

// Marke, an der die Tests ihre eigene Zeile unter den Zeilen von Fastify erkennen.
export const PROBE_EVENT = 'log.probe';

const reachableDatabase = { ...defaultDeps(), checkDatabase: async () => undefined };

export async function appLogLines(
  write: (app: FastifyInstance) => void | Promise<void>,
): Promise<string[]> {
  const lines: string[] = [];
  await appLogTo((line) => {
    lines.push(line);
  }, write);
  return lines;
}

// Wie `appLogLines`, aber mit einem eigenen Log-Ziel, etwa einem, das beim Schreiben wirft.
export async function appLogTo(
  target: (line: string) => void,
  write: (app: FastifyInstance) => void | Promise<void>,
): Promise<void> {
  const app = buildApp({
    deps: reachableDatabase,
    log: { level: 'info', stream: { write: target } },
  });
  try {
    await write(app);
  } finally {
    await app.close();
  }
}

// Jede Zeile hoechstens 16 KB in UTF-8 und fuer sich gueltiges JSON; ein Zeilenumbruch mitten in einer Zeile
// ergaebe eine zweite, gefaelschte Zeile.
export function expectBoundedLines(lines: readonly string[]): void {
  for (const line of lines) {
    expect(byteLength(line)).toBeLessThan(MAX_LINE_BYTES);
    expect(line.trimEnd().includes('\n')).toBe(false);
    expect(() => parseLine(line)).not.toThrow();
  }
}

// Wie oft ein Schluessel als `"key":` in der Rohzeile steht; JSON.parse wuerde Doppelte still zusammenlegen.
export function keyCount(line: string, key: string): number {
  return line.split(`"${key}":`).length - 1;
}

// Ein Objekt mit etwa 9 KB Text unter harmlosen Namen.
export function bigObject(prefix: string): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [`${prefix}${index}`, `${prefix}-`.padEnd(450, 'x')]),
  );
}

export function parseLine(line: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(line);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Logzeile ist kein Objekt');
  }
  return Object.fromEntries(Object.entries(parsed));
}

// Die eine Zeile, die der Test mit `event: PROBE_EVENT` geschrieben hat; fehlt sie oder gibt es sie doppelt,
// schlaegt der Test hier fehl.
export function probeLine(lines: readonly string[], event: string = PROBE_EVENT): string {
  const matching = lines.filter((line) => line.includes(`"event":"${event}"`));
  if (matching.length !== 1) {
    throw new Error(`erwartet genau eine Zeile mit dem Ereignis, gefunden: ${matching.length}`);
  }
  const [line] = matching;
  if (line === undefined) throw new Error('Zeile fehlt');
  return line;
}

// Wert unter einem Pfad aus Schluesseln und Listenpositionen; `undefined`, wenn es den Pfad nicht gibt.
export function valueAt(root: unknown, ...path: readonly (string | number)[]): unknown {
  let current: unknown = root;
  for (const step of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = Reflect.get(current, step);
  }
  return current;
}

// Legt die Schluessel von `leaf` auf die angegebene Ebene; die Schluessel des Logobjekts sind Ebene 1.
// Die Zwischenschluessel `l1`, `l2`, … sind keine geschwaerzten Feldnamen.
export function atLevel(level: number, leaf: Record<string, unknown>): Record<string, unknown> {
  let current: Record<string, unknown> = leaf;
  for (let depth = level - 1; depth >= 1; depth -= 1) current = { [`l${depth}`]: current };
  return current;
}

// Zeitstempel und Antwortdauer bestehen aus beliebigen Ziffern und koennten eine gesuchte Ziffernfolge
// zufaellig enthalten.
export function withoutClock(text: string): string {
  return text.replace(/"time":\d+,?/g, '').replace(/"responseTime":[\d.e+-]+,?/g, '');
}

// Eine Rufnummer darf weder mit noch ohne Leerzeichen im Log stehen.
export function phoneForms(phone: string): readonly string[] {
  const compact = phone.replace(/\s/g, '');
  return [phone, compact, compact.replace('+', '')];
}

export function byteLength(line: string): number {
  return Buffer.byteLength(line, 'utf8');
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Reflect.ownKeys(value)) deepFreeze(Reflect.get(value, key));
  }
  return value;
}

// Schluessel ganz oben, die wie ein Feld von `Object.prototype` heissen; ein Logger, der `obj.hasOwnProperty(…)`
// oder ein Serializer-Verzeichnis nach dem Schluessel fragt, stolpert darueber.
// Ein Objekt aus `JSON.parse` kann `__proto__` als eigenen Schluessel tragen; ein Objekt-Literal nicht.
export function withOwnProtoKey(): Record<string, unknown> {
  const parsed: unknown = JSON.parse('{"__proto__":{"x":1}}');
  if (typeof parsed !== 'object' || parsed === null) throw new Error('kein Objekt');
  return Object.fromEntries(Object.entries(parsed));
}

export const PROTOTYPE_NAMED_KEYS = [
  ['hasOwnProperty', () => ({ hasOwnProperty: 'Wert unter hasOwnProperty' })],
  ['valueOf', () => ({ valueOf: 'Wert unter valueOf' })],
  ['toString', () => ({ toString: 'Wert unter toString' })],
  ['constructor', () => ({ constructor: 'Wert unter constructor' })],
  ['__proto__', withOwnProtoKey],
] as const;
