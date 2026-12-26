// `pnpm number ap|adr|migration` nennt die nächste freie Nummer und hält sie für diesen Arbeitsordner frei.
// Ohne Angabe zeigt der Befehl nur den Stand. Die Nummer steht allein auf der Standardausgabe, Hinweise gehen
// auf die Fehlerausgabe.
//
// Reservierungen liegen im gemeinsamen Git-Ordner aller Arbeitsordner, also nie im Repo, und verfallen von
// selbst. Sitzungen auf anderen Rechnern oder in der Cloud sehen sie nicht; doppelte Nummern von dort meldet
// `pnpm check:docs`.
import { join } from 'node:path';
import { KINDS, formatNumber, nextFree } from './numbers.mjs';
import { HOLD_MS, activeReservations, fileName, reserveNumber } from './reservations.mjs';
import { fetchRemotes, numbersInFolder, placesByNumber, repositoryAt } from './sources.mjs';

/**
 * @param {string} text
 * @import { Kind } from './numbers.mjs'
 * @import { Reservation } from './reservations.mjs'
 */
const note = (text) => process.stderr.write(`${text}\n`);

/** @param {string[]} places */
const placeNames = (places) =>
  places.length > 3
    ? `${places.slice(0, 3).join(', ')} und ${places.length - 3} weitere`
    : places.join(', ');

/**
 * @param {string} cwd
 * @param {string} dir
 * @param {number} now
 */
function showState(cwd, dir, now) {
  const reservations = activeReservations(dir, now);
  for (const [kind, { label }] of /** @type {[Kind, { label: string }][]} */ (
    Object.entries(KINDS)
  )) {
    const own = reservations.filter((r) => r.kind === kind);
    const next = nextFree([...placesByNumber(cwd, kind).keys()], (n) =>
      own.some((r) => r.number === n),
    );
    process.stdout.write(`${label}: nächste freie Nummer ${formatNumber(kind, next)}\n`);
  }
  for (const { kind, number, holder, at } of reservations) {
    const hours = Math.floor((now - at) / 3_600_000);
    process.stdout.write(
      `  ${formatNumber(/** @type {Kind} */ (kind), number)} reserviert seit ${hours} Std. von ${holder}\n`,
    );
  }
  if (reservations.length > 0) process.stdout.write(`Zurückgeben: Datei löschen in ${dir}\n`);
}

// Das Journal der Migrationen ist lückenlos (packages/db/test/migration-journal.test.ts). Fehlt hier eine
// kleinere Nummer, liegt sie in einem anderen Zweig und muss zuerst nach main.
/**
 * @param {string} cwd
 * @param {string} root
 * @param {string} dir
 * @param {number} number
 * @param {number} now
 */
function noteMigrationGap(cwd, root, dir, number, now) {
  const here = new Set(numbersInFolder(root, 'migration'));
  const places = placesByNumber(cwd, 'migration');
  const reservations = activeReservations(dir, now).filter((r) => r.kind === 'migration');
  for (let missing = Math.max(0, ...here) + 1; missing < number; missing += 1) {
    const reservation = reservations.find((r) => r.number === missing);
    if (!places.has(missing) && reservation?.holder === root) {
      const file = join(
        dir,
        fileName(/** @type {Reservation} */ (reservations.find((r) => r.number === number))),
      );
      note(
        `${formatNumber('migration', missing)} ist schon für diesen Ordner reserviert: zuerst diese Nummer nehmen.`,
      );
      note(`Die neue zurückgeben, falls sie zu viel ist: Datei löschen, ${file}`);
      continue;
    }
    const where = places.has(missing)
      ? placeNames(/** @type {string[]} */ (places.get(missing)))
      : `reserviert von ${reservation?.holder ?? 'unbekannt'}`;
    note(`${formatNumber('migration', missing)} fehlt in diesem Ordner (${where}).`);
    note(
      'Migrationen müssen lückenlos sein: erst diesen Stand einmischen, dann `pnpm db:generate`.',
    );
  }
}

/**
 * @param {string[]} args
 * @param {string} cwd
 */
function main([kind, ...rest], cwd) {
  if (rest.length > 0 || (kind !== undefined && !Object.hasOwn(KINDS, kind))) {
    note(`Aufruf: pnpm number [${Object.keys(KINDS).join('|')}]`);
    return 2;
  }
  let repository;
  try {
    repository = repositoryAt(cwd);
  } catch (error) {
    note(`Kein Git-Repo in ${cwd}: ${error.message}`);
    return 1;
  }
  const { root, commonDir } = repository;
  const dir = join(commonDir, 'flovu-numbers');
  if (!fetchRemotes(cwd))
    note(
      'Warnung: Entfernte Zweige nicht abrufbar, gerechnet wird mit dem letzten bekannten Stand.',
    );

  if (kind === undefined) {
    showState(cwd, dir, Date.now());
    return 0;
  }
  const now = Date.now();
  const number = reserveNumber({
    dir,
    kind,
    usedNumbers: () => [...placesByNumber(cwd, /** @type {Kind} */ (kind)).keys()],
    holder: root,
    now,
  });
  process.stdout.write(`${formatNumber(/** @type {Kind} */ (kind), number)}\n`);
  note(
    `Reserviert für diesen Ordner, höchstens ${HOLD_MS / 86_400_000} Tage; danach zählt nur noch die Datei.`,
  );
  if (kind === 'migration') noteMigrationGap(cwd, root, dir, number, now);
  return 0;
}

process.exitCode = main(process.argv.slice(2), process.cwd());
