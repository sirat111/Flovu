// Nummern von Arbeitspaketen, ADRs und Migrationen: aus Dateinamen lesen, die nächste freie bestimmen,
// doppelte finden. Rein, ohne Dateisystem und ohne Git.

// `dirs` sind die Ordner, in denen neue Dateien entstehen. `file` passt auch auf das Archiv (eine Nummer bleibt
// vergeben, wenn ihre Datei dorthin umzieht) und auf falsch benannte Dateien wie `AP-273.md`: Auch deren Nummer
// ist weg. Ein Datum am Anfang (`2026-12-24-…`) ist keine ADR-Nummer.
export const KINDS = {
  ap: {
    label: 'Arbeitspaket',
    dirs: ['docs/arbeitspakete'],
    file: /(?:^|\/)arbeitspakete\/AP-?(\d{1,6})(?!\d)[^/]*\.md$/i,
    /** @param {number} number */
    format: (number) => `AP-${String(number).padStart(3, '0')}`,
  },
  adr: {
    label: 'ADR',
    dirs: ['docs/decisions'],
    file: /(?:^|\/)decisions\/(\d{1,4})(?!\d|-\d\d-\d\d)[^/]*\.md$/,
    /** @param {number} number */
    format: (number) => String(number).padStart(4, '0'),
  },
  migration: {
    label: 'Migration',
    dirs: ['packages/db/migrations'],
    file: /^packages\/db\/migrations\/(\d{4})_[^/]*\.sql$/,
    /** @param {number} number */
    format: (number) => String(number).padStart(4, '0'),
  },
};

/**
 * @typedef {keyof typeof KINDS} Kind
 * @param {Kind} kind
 * @param {string} path
 */
export function numberOf(kind, path) {
  const match = KINDS[kind].file.exec(path);
  return match === null ? null : Number(match[1]);
}

/**
 * @param {Kind} kind
 * @param {number} number
 */
export const formatNumber = (kind, number) => KINDS[kind].format(number);

// Lücken unterhalb der höchsten vergebenen Nummer bleiben Lücken: Dort lagen oft Dateien, auf die ältere
// Texte noch verweisen.
/**
 * @param {number[]} usedNumbers
 * @param {(number: number) => boolean} isHeld
 */
export function nextFree(usedNumbers, isHeld) {
  let number = usedNumbers.reduce((highest, used) => Math.max(highest, used), 0) + 1;
  while (isHeld(number)) number += 1;
  return number;
}

/** @param {string[]} paths */
export function duplicateNumbers(paths) {
  return /** @type {Kind[]} */ (Object.keys(KINDS)).flatMap((kind) => {
    /** @type {Map<number, string[]>} */
    const filesByNumber = new Map();
    for (const path of paths) {
      const number = numberOf(kind, path);
      if (number !== null) filesByNumber.set(number, [...(filesByNumber.get(number) ?? []), path]);
    }
    return [...filesByNumber]
      .filter(([, files]) => files.length > 1)
      .map(([number, files]) => ({ kind, number: formatNumber(kind, number), files }));
  });
}
