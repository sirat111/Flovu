// Reservierung einer Nummer, bis die Datei dazu geschrieben ist. Je Reservierung eine kleine Datei in einem
// Ordner, den alle Arbeitsordner teilen; ihre Änderungszeit ist der Beginn der Reservierung.
//
// Der Name ist `<Art>-<Nummer>.<Durchgang>`. Vergeben wird nur durch exklusives Anlegen: Von zwei
// gleichzeitigen Aufrufern gelingt es genau einem. Verfallene Dateien bleiben liegen, eine je Nummer mit wenigen
// Byte; wird ihre Nummer wieder frei, folgt der nächste Durchgang. Löschen wäre nicht gefahrlos: Windows
// verweigert Aufrufern, die gerade lesen, den Zugriff, und ein langsamer Aufrufer könnte die frische Datei eines
// schnelleren treffen.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nextFree } from './numbers.mjs';

// Lang genug für ein Wochenende zwischen Planen und Schreiben.
export const HOLD_MS = 3 * 24 * 60 * 60 * 1000;

/** @typedef {{ kind: string, number: number, generation: number, holder: string, at: number }} Reservation */
const FILE_NAME = /^([a-z]+)-(\d+)\.(\d+)$/;
/** @param {Pick<Reservation, 'kind' | 'number' | 'generation'>} reservation */
export const fileName = ({ kind, number, generation }) => `${kind}-${number}.${generation}`;

// Zwischen Auflisten und Lesen kann jemand seine Reservierung von Hand zurückgegeben haben.
/**
 * @template T
 * @param {() => T} read
 * @returns {T | undefined}
 */
function unlessGone(read) {
  try {
    return read();
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * @param {string} dir
 * @returns {Reservation[]}
 */
function readAll(dir) {
  const names = unlessGone(() => readdirSync(dir)) ?? [];
  return names.flatMap((name) => {
    const match = FILE_NAME.exec(name);
    if (match === null) return [];
    const at = unlessGone(() => statSync(join(dir, name)).mtimeMs);
    const holder = unlessGone(() => readFileSync(join(dir, name), 'utf8'));
    if (at === undefined || holder === undefined) return [];
    return [{ kind: match[1], number: Number(match[2]), generation: Number(match[3]), holder, at }];
  });
}

/**
 * @param {Reservation} reservation
 * @param {number} now
 */
const isActive = (reservation, now) => now - reservation.at < HOLD_MS;

/**
 * @param {string} dir
 * @param {number} now
 */
export function activeReservations(dir, now) {
  return readAll(dir)
    .filter((reservation) => isActive(reservation, now))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.number - b.number);
}

// `usedNumbers` liefert die Nummern aller vorhandenen Dateien und läuft erst nach dem Lesen der Reservierungen:
// Ist eine Reservierung schon verfallen oder zurückgegeben, ist eine Datei zu ihrer Nummer dann sicher zu sehen.
/**
 * @param {{ dir: string, kind: string, usedNumbers: () => number[], holder: string, now: number }} options
 * @returns {number}
 */
export function reserveNumber({ dir, kind, usedNumbers, holder, now }) {
  mkdirSync(dir, { recursive: true });
  for (;;) {
    const reservations = readAll(dir).filter((reservation) => reservation.kind === kind);
    const number = nextFree(usedNumbers(), (candidate) =>
      reservations.some((r) => r.number === candidate && isActive(r, now)),
    );
    const generation =
      1 + Math.max(0, ...reservations.filter((r) => r.number === number).map((r) => r.generation));
    try {
      writeFileSync(join(dir, fileName({ kind, number, generation })), holder, { flag: 'wx' });
      return number;
    } catch (error) {
      // Ein anderer Aufrufer war schneller: mit seinem Stand noch einmal rechnen.
      if (error.code !== 'EEXIST') throw error;
    }
  }
}
