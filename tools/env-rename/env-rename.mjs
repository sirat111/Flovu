// Stellt eine Umgebungsdatei auf die neuen Einstellungsnamen um (ADR 0063): aus FLUVO_… wird FLOVU_…,
// nur für Namen aus der festen Liste der Startsperre. Die Datei enthält Passwörter, deshalb nennt das
// Skript nur Namen und Anzahl und fasst keinen Wert an. Vor dem Umschreiben legt es eine Sicherungskopie
// `<datei>.bak-flovu` daneben; das nur bei Dateien, deren Name mit `.env` beginnt, weil Git (`.env.*`)
// und die Commit-Sperre genau diese erfassen. Das eingecheckte `.env.example` trägt nur Namen und
// bekommt keine Kopie.
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { LEGACY_ENV_NAMES, newNameOf } from '../legacy-env/legacy-env.mjs';

const LEGACY = new Set(LEGACY_ENV_NAMES);
const BACKUP_SUFFIX = '.bak-flovu';

// Eine Zuweisung: wahlweise `export`, dann der Name, dann `=`. Alles danach ist der Wert.
const ASSIGNMENT = /^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=)/;
const OLD_NAME_IN_COMMENT = /FLUVO_[A-Z0-9_]+/g;

/** @param {string} line */
function keyOf(line) {
  return ASSIGNMENT.exec(line)?.[2];
}

/**
 * Benennt die Schlüssel um und lässt jeden Wert Zeichen für Zeichen stehen. In Kommentarzeilen werden
 * alte Namen aus der Liste ebenfalls ersetzt. Stehen alter und neuer Name einer Einstellung zugleich in
 * der Datei, wird nichts geändert: Welcher Wert gelten soll, entscheidet ein Mensch.
 * @param {string} text
 * @returns {{ ok: true, text: string, renamed: string[] } | { ok: false, conflicts: string[] }}
 */
export function renameEnvText(text) {
  const parts = text.split(/(\r\n|\n|\r)/);
  const keys = new Set(parts.map(keyOf).filter((key) => key !== undefined));
  const conflicts = [...keys].filter((key) => LEGACY.has(key) && keys.has(newNameOf(key))).sort();
  if (conflicts.length > 0) return { ok: false, conflicts };

  /** @type {Set<string>} */
  const renamed = new Set();
  const next = parts.map((part) => {
    if (/^\s*#/.test(part)) {
      return part.replace(OLD_NAME_IN_COMMENT, (name) =>
        LEGACY.has(name) ? newNameOf(name) : name,
      );
    }
    const match = ASSIGNMENT.exec(part);
    if (match === null || !LEGACY.has(match[2])) return part;
    renamed.add(match[2]);
    return `${match[1]}${newNameOf(match[2])}${match[3]}${part.slice(match[0].length)}`;
  });
  return { ok: true, text: next.join(''), renamed: [...renamed].sort() };
}

/**
 * Stellt eine Datei um. Rückgabe ist der Exit-Code; `out` bekommt nur Namen und Anzahl.
 * @param {string} path
 * @param {{ out: (line: string) => void }} options
 */
export function renameEnvFile(path, { out }) {
  const name = basename(path);
  if (!name.startsWith('.env')) {
    out(
      `Abbruch: ${name} beginnt nicht mit .env. Nur solche Dateien schützt Git vor dem Hochladen der Sicherungskopie.`,
    );
    return 1;
  }
  if (!existsSync(path)) {
    out(`Abbruch: ${name} gibt es nicht.`);
    return 1;
  }
  const original = readFileSync(path, 'utf8');
  const result = renameEnvText(original);
  if (!result.ok) {
    out(
      `Abbruch, nichts geändert: In ${name} stehen alter und neuer Name zugleich für ${result.conflicts.join(', ')}. ` +
        'Die Zeile mit dem alten Namen von Hand löschen oder übernehmen, dann erneut starten.',
    );
    return 1;
  }
  if (result.text === original) {
    out(`${name}: nichts umzustellen.`);
    return 0;
  }
  const keepsBackup = name !== '.env.example';
  const backup = `${path}${BACKUP_SUFFIX}`;
  if (keepsBackup && existsSync(backup)) {
    out(
      `Abbruch, nichts geändert: Eine Sicherungskopie ${name}${BACKUP_SUFFIX} gibt es schon. Erst prüfen und wegräumen.`,
    );
    return 1;
  }
  if (keepsBackup) {
    // Die Kopie trägt die Passwörter des Originals und bekommt deshalb auch dessen Rechte.
    const rights = statSync(path).mode & 0o777;
    writeFileSync(backup, original, { flag: 'wx', mode: rights });
    chmodSync(backup, rights);
  }
  writeFileSync(path, result.text);
  out(`${name}: ${result.renamed.length} Einstellung(en) umbenannt.`);
  for (const old of result.renamed) out(`  ${old} → ${newNameOf(old)}`);
  if (keepsBackup)
    out(
      `Sicherungskopie: ${name}${BACKUP_SUFFIX} (enthält die alten Werte; nach dem Prüfen löschen).`,
    );
  return 0;
}
