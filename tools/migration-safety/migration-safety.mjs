// Umbauten der Datenbank nur hinzufügend (ADR 0064 §2, ADR 0059 §10): Eine Auslieferung tauscht erst die
// Datenbank, dann das Programm; ein Rückroll tauscht nur das Programm. Die vorige Fassung muss deshalb mit
// der umgebauten Datenbank weiterlaufen. Diese Prüfung liest die Migrationen als Text, ohne Datenbank, und
// meldet jede Anweisung, die das brechen kann. Sie kennt eine Positivliste harmloser Formen; was sie nicht
// einordnen kann, meldet sie, statt es durchzulassen. Den Text zerlegt sql-reader.mjs, die Stellen findet
// statement-scan.mjs; hier stehen die Regeln, die Ausnahmen und das Urteil.
import { splitStatements, tokenize } from './sql-reader.mjs';
import { Scan } from './statement-scan.mjs';

export const MIGRATIONS_DIR = 'packages/db/migrations';
export const MARKER = 'rueckroll-ausnahme';
export const MIN_REASON_LENGTH = 20;
// Die Liste alter Ausnahmen gilt nur bis zu dieser Migration. Jede spätere begründet ihre Ausnahme in der
// Migration selbst, direkt über der Anweisung: Dort fällt sie im Review auf.
export const LAST_LEGACY_MIGRATION = 73;

/**
 * @import { Token } from './sql-reader.mjs'
 * @import { Constraints } from './statement-scan.mjs'
 * @typedef {{ line: number, rule: string, reason: string }} Marker
 * @typedef {{ line: number, rule: string, target: string, marker?: Marker, unused?: undefined }} Finding
 * @typedef {{ file: string, rule: string, target: string, reason: string }} LegacyException
 * @typedef {{
 *   kind: 'unused-marker' | 'risk' | 'weak-reason' | 'late-exception' | 'stale-exception', file: string,
 *   rule: string, line?: number, target?: string
 * }} Violation
 * @param {string} first
 * @param {string} second
 */
const TWO_STEPS = (first, second) => `Erste Auslieferung: ${first} Zweite Auslieferung: ${second}`;

/** @type {Record<string, { title: string, why: string, safe: string }>} */
export const RULES = {
  'drop-object': {
    title: 'Objekt entfernt',
    why: 'Sie liest oder schreibt das Objekt noch und scheitert an jeder Abfrage darauf; ein entfernter eindeutiger Index bricht außerdem jedes ON CONFLICT, das sich auf ihn stützt.',
    safe: TWO_STEPS(
      'nur das Programm ändern, sodass es das Objekt nicht mehr benutzt.',
      'das Objekt entfernen, sobald keine Fassung mehr zurückgerollt wird, die es braucht.',
    ),
  },
  'drop-column': {
    title: 'Spalte entfernt',
    why: 'Sie nennt die Spalte noch in SELECT, INSERT und UPDATE und scheitert an jeder dieser Abfragen.',
    safe: TWO_STEPS(
      'nur das Programm ändern, sodass es die Spalte nicht mehr liest und schreibt.',
      'die Spalte entfernen.',
    ),
  },
  rename: {
    title: 'umbenannt oder verschoben',
    why: 'Sie kennt nur den alten Namen und findet das Objekt nicht mehr.',
    safe: TWO_STEPS(
      'das Neue unter dem neuen Namen zusätzlich anlegen, beides befüllen, das Programm auf den neuen Namen umstellen.',
      'das Alte entfernen.',
    ),
  },
  'column-type': {
    title: 'Spaltentyp geändert',
    why: 'Sie schreibt und liest Werte im alten Typ; Vergleiche, Einfügen und das Lesen im Programm können scheitern.',
    safe: TWO_STEPS(
      'eine neue Spalte im neuen Typ anlegen, beide befüllen, das Programm auf die neue umstellen.',
      'die alte Spalte entfernen.',
    ),
  },
  'required-column': {
    title: 'neue Pflichtspalte ohne Vorgabewert',
    why: 'Sie kennt die Spalte nicht, lässt sie beim Einfügen weg und scheitert an NOT NULL.',
    safe: TWO_STEPS(
      'die Spalte mit Vorgabewert oder ohne NOT NULL anlegen; das Programm füllt sie.',
      'NOT NULL setzen oder den Vorgabewert entfernen.',
    ),
  },
  'set-not-null': {
    title: 'bestehende Spalte wird Pflicht',
    why: 'Sie darf die Spalte bisher leer lassen und scheitert danach beim Schreiben.',
    safe: TWO_STEPS(
      'das Programm füllt die Spalte immer, Altbestand nachtragen.',
      'NOT NULL setzen.',
    ),
  },
  'drop-default': {
    title: 'Vorgabewert entfernt',
    why: 'Sie verlässt sich beim Einfügen auf den Vorgabewert und schreibt danach einen leeren Wert oder scheitert an NOT NULL.',
    safe: TWO_STEPS('das Programm setzt den Wert immer selbst.', 'den Vorgabewert entfernen.'),
  },
  'new-constraint': {
    title: 'neue oder ersetzte Prüfregel auf bestehender Tabelle',
    why: 'Sie schreibt weiter Zeilen nach den alten Regeln; eine neue CHECK-, UNIQUE-, Schlüssel- oder Fremdschlüssel-Regel weist sie ab. Ob eine ersetzte Regel wirklich weiter gefasst ist, lässt sich am Text nicht sicher erkennen.',
    safe: TWO_STEPS(
      'das Programm schreibt nur noch Zeilen, die die Regel erfüllen, Altbestand bereinigen.',
      'die Regel anlegen.',
    ),
  },
  'drop-constraint': {
    title: 'Regel entfernt',
    why: 'Ein entfernter UNIQUE- oder Primärschlüssel bricht jedes ON CONFLICT und jeden Fremdschlüssel darauf; fehlt eine Regel, auf die sie sich verlässt, schreibt sie unbemerkt falsche Daten.',
    safe: TWO_STEPS('das Programm verlässt sich nicht mehr auf die Regel.', 'die Regel entfernen.'),
  },
  revoke: {
    title: 'Recht entzogen',
    why: 'Sie benutzt das Recht noch und scheitert mit „permission denied“.',
    safe: TWO_STEPS('das Programm braucht das Recht nicht mehr.', 'das Recht entziehen.'),
  },
  'rls-stricter': {
    title: 'Zeilen-Regel (RLS) entfernt, geändert oder verschärft',
    why: 'Sie sieht oder schreibt Zeilen nach der alten Regel und bekommt danach weniger Zeilen oder einen Fehler. Ob eine geänderte Regel strenger ist, lässt sich am Text nicht sicher erkennen.',
    safe: TWO_STEPS(
      'die neue Regel zusätzlich anlegen und das Programm darauf umstellen.',
      'die alte Regel entfernen oder verschärfen.',
    ),
  },
  replace: {
    title: 'Funktion oder Sicht ersetzt',
    why: 'Sie läuft danach mit dem neuen Verhalten der Funktion oder Sicht, das sie nicht kennt.',
    safe: TWO_STEPS(
      'das Neue unter eigenem Namen anlegen und das Programm darauf umstellen.',
      'das Alte entfernen.',
    ),
  },
  'new-trigger': {
    title: 'neuer Auslöser auf bestehender Tabelle',
    why: 'Ein Auslöser kann Schreibzugriffe abweisen oder verändern, die sie bisher ungehindert machen durfte.',
    safe: TWO_STEPS(
      'das Programm schreibt nur noch, was der Auslöser zulässt.',
      'den Auslöser anlegen.',
    ),
  },
  'dynamic-sql': {
    title: 'zusammengesetztes SQL (EXECUTE) nicht lesbar',
    why: 'Die Prüfung kann nicht erkennen, was hier umgebaut wird.',
    safe: TWO_STEPS(
      'die Anweisung fest ausschreiben, damit sie prüfbar ist, und nur hinzufügen.',
      'entfernen, was keine Fassung mehr braucht.',
    ),
  },
  unknown: {
    title: 'Anweisung nicht einzuordnen',
    why: 'Die Prüfung kennt diese Form nicht und lässt sie deshalb nicht ungesehen durch.',
    safe: TWO_STEPS(
      'nur hinzufügen und beides bedienen.',
      'entfernen, was keine Fassung mehr braucht. Ist die Form immer harmlos, gehört sie in die Positivliste der Prüfung.',
    ),
  },
};

// ---------------------------------------------------------------------------------------------------------
// Ausnahmen
// ---------------------------------------------------------------------------------------------------------

const MARKER_LINE = new RegExp(`^[\\s*]*${MARKER}\\b[ \\t]*([a-z-]*)[ \\t]*:?(.*)$`, 'i');

/** @param {Token[]} lead */
function markersOf(lead) {
  /** @type {Marker[]} */
  const markers = [];
  for (const comment of lead) {
    comment.v.split('\n').forEach((text, offset) => {
      const match = MARKER_LINE.exec(text.trimEnd());
      if (match !== null)
        markers.push({
          line: comment.line + offset,
          rule: match[1].toLowerCase(),
          reason: match[2],
        });
    });
  }
  return markers;
}

/** @param {unknown} reason */
export function isReason(reason) {
  if (typeof reason !== 'string') return false;
  const trimmed = reason.trim();
  return trimmed.length >= MIN_REASON_LENGTH && (trimmed.match(/\p{L}{2,}/gu) ?? []).length >= 3;
}

/**
 * @param {string} text
 * @param {Constraints} constraints
 * @returns {(Finding | Marker & { unused: true })[]}
 */
function scan(text, constraints) {
  const run = new Scan(constraints);
  /** @type {(Finding | Marker & { unused: true })[]} */
  const findings = [];
  /** @type {Marker[]} */
  const unusedMarkers = [];
  for (const { lead, tokens } of splitStatements(tokenize(text))) {
    const from = run.findings.length;
    run.statement(tokens, false);
    const own = run.findings.slice(from);
    const markers = markersOf(lead);
    for (const finding of own) {
      const marker = markers.find((m) => m.rule === finding.rule);
      findings.push(marker === undefined ? finding : { ...finding, marker });
    }
    for (const marker of markers) {
      if (!own.some((finding) => finding.rule === marker.rule)) unusedMarkers.push(marker);
    }
    findings.push(
      ...unusedMarkers
        .splice(0)
        .map((marker) => ({ unused: /** @type {const} */ (true), ...marker })),
    );
  }
  return findings;
}

/**
 * Jede Stelle einer Migration, die die vorige Fassung brechen kann: `{ line, rule, target }`. `constraints`
 * trägt die benannten Regeln von einer Migration zur nächsten und wird dabei fortgeschrieben.
 * @param {string} text
 * @param {Constraints} [constraints]
 */
export function scanMigration(text, constraints = new Map()) {
  return scan(text, constraints)
    .filter((entry) => entry.unused !== true)
    .map(({ line, rule, target }) => ({ line, rule, target }));
}

/** @param {string} file */
const numberOf = (file) => Number.parseInt(file.slice(0, 4), 10);

/**
 * Prüft alle Migrationen. `files`: `{ file, text }`; `legacy`: `{ file, rule, target, reason }` für Migrationen
 * bis `LAST_LEGACY_MIGRATION`. Liefert die Verstöße; leer heißt: alles nur hinzufügend oder begründet.
 * @param {{ file: string, text: string }[]} files
 * @param {LegacyException[]} legacy
 */
export function checkMigrations(files, legacy) {
  /** @type {Violation[]} */
  const violations = [];
  const used = new Set();
  const constraints = new Map();
  for (const { file, text } of [...files].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    for (const entry of scan(text, constraints)) {
      if (entry.unused === true) {
        violations.push({ kind: 'unused-marker', file, line: entry.line, rule: entry.rule });
        continue;
      }
      const { line, rule, target, marker } = entry;
      const listed = legacy.find(
        (e) =>
          e.file === file &&
          e.rule === rule &&
          e.target === target &&
          numberOf(file) <= LAST_LEGACY_MIGRATION,
      );
      if (listed !== undefined) used.add(listed);
      const reason = marker?.reason ?? listed?.reason;
      if (marker === undefined && listed === undefined)
        violations.push({ kind: 'risk', file, line, rule, target });
      else if (!isReason(reason))
        violations.push({ kind: 'weak-reason', file, line, rule, target });
    }
  }
  for (const entry of legacy) {
    if (!(numberOf(entry.file) <= LAST_LEGACY_MIGRATION))
      violations.push({
        kind: 'late-exception',
        file: entry.file,
        rule: entry.rule,
        target: entry.target,
      });
    else if (!used.has(entry))
      violations.push({
        kind: 'stale-exception',
        file: entry.file,
        rule: entry.rule,
        target: entry.target,
      });
  }
  return violations;
}

/** @param {Violation} violation */
export function describeViolation(violation) {
  const { kind, file, line, rule, target } = violation;
  const where = `${MIGRATIONS_DIR}/${file}${line === undefined ? '' : `:${line}`}`;
  const marker = `-- ${MARKER} ${rule}: <Begründung>`;
  const known = RULES[rule];
  if (kind === 'unused-marker')
    return `${where}  Ausnahme „${rule}“ ohne passende Stelle. Sie gilt nur direkt über der Anweisung, die sie begründet, und nur für eine Regel aus: ${Object.keys(RULES).join(', ')}.`;
  if (kind === 'stale-exception')
    return `${where}  Eintrag ${rule} ${target} in tools/migration-safety/legacy-exceptions.mjs passt auf keine Stelle mehr. Eintrag entfernen oder berichtigen.`;
  if (kind === 'late-exception')
    return `${where}  Eintrag ${rule} ${target} in tools/migration-safety/legacy-exceptions.mjs: Die Liste gilt nur für Migrationen bis ${String(LAST_LEGACY_MIGRATION).padStart(4, '0')}. Neuere begründen die Ausnahme in der Migration selbst: ${marker}`;
  const lines = [
    `${where}  ${known?.title ?? rule}: ${target}  [${rule}]`,
    `  Gefahr: Nach einem Rückroll läuft die vorige Fassung des Programms mit dieser Datenbank. ${known?.why ?? ''}`,
    `  Sicherer Weg in zwei Auslieferungen: ${known?.safe ?? ''}`,
  ];
  if (kind === 'weak-reason')
    lines.push(
      `  Die Ausnahme ist da, aber ohne tragfähige Begründung (mindestens ${MIN_REASON_LENGTH} Zeichen, in Worten): ${marker}`,
    );
  else
    lines.push(
      `  Ausnahme nur ausdrücklich und mit Freigabe vor dem Merge, als Kommentar direkt über der Anweisung: ${marker}`,
    );
  return lines.join('\n');
}
