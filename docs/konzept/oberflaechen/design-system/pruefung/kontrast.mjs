// Prüft die WCAG-Kontraste aller Farbpaare, die das Design-System „Fokus“ erlaubt — hell und dunkel,
// gelesen aus ../tokens.css (der einen Quelle). Exit 1, wenn ein Paar den Mindestwert verfehlt.
// Aufruf: node docs/konzept/oberflaechen/design-system/pruefung/kontrast.mjs
// Neue Farbrolle oder neue Kombination in einem Baustein → hier eintragen, bevor sie benutzt wird.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = (s) => process.stdout.write(`${s}\n`);
const css = readFileSync(fileURLToPath(new URL('../tokens.css', import.meta.url)), 'utf8');

const block = (startMarker) => {
  const i = css.indexOf(startMarker);
  if (i < 0) throw new Error(`Block ${startMarker} fehlt in tokens.css`);
  return css.slice(i, css.indexOf('\n}', i));
};
const read = (text, into = {}) => {
  for (const m of text.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)) into[m[1]] = m[2];
  for (const m of text.matchAll(/--([\w-]+):\s*var\(\s*--([\w-]+)\s*\)/g)) if (into[m[2]]) into[m[1]] = into[m[2]];
  return into;
};
const light = read(block(':root {'));
const dark = read(block(":root[data-theme='dark'] {"), { ...light });

// Beide dunklen Blöcke (data-theme und Geräte-Automatik) müssen gleich sein.
const auto = read(block(":root:not([data-theme='light']) {"), { ...light });
const drift = Object.keys(dark).filter((k) => k.startsWith('color-') && dark[k] !== auto[k]);

const lum = (hex) => {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

// [Vordergrund, Hintergrund, Mindestwert, wo es vorkommt] — 4.5 Text, 3 große Schrift/Rahmen/Fokus
const PAIRS = [
  ['color-ink', 'color-bg', 4.5, 'Text auf Seitengrund'],
  ['color-ink', 'color-surface', 4.5, 'Text in Zeile, Blatt'],
  ['color-ink', 'color-surface-2', 4.5, 'Text in Spalte, Nebenknopf'],
  ['color-ink', 'color-surface-3', 4.5, 'gewählter Umschalter, Hover'],
  ['color-ink-2', 'color-bg', 4.5, 'Kopfzeile'],
  ['color-ink-2', 'color-surface', 4.5, 'Nebenzeile in Bestellzeile'],
  ['color-ink-2', 'color-surface-2', 4.5, 'Hinweis in Spalte'],
  ['color-ink-3', 'color-surface-2', 4.5, 'gesperrter Knopf, Meta in Spalte'],
  ['color-ink-3', 'color-surface', 4.5, 'Symbole im Blatt (als Text gewertet)'],
  ['color-on-primary', 'color-primary', 4.5, 'Hauptknopf'],
  ['color-on-primary', 'color-primary-hover', 4.5, 'Hauptknopf Hover'],
  ['color-on-attention', 'color-attention-strong', 4.5, 'Quittier-Knopf, Zähler an der Leiste'],
  ['color-on-attention', 'color-attention-strong-hover', 4.5, 'Quittier-Knopf Hover'],
  ['color-attention', 'color-attention-bg', 4.5, 'Jetzt-Leiste unquittiert, Zeile unquittiert'],
  ['color-ink', 'color-attention-bg', 4.5, 'Text in gelber Zeile'],
  ['color-error', 'color-error-bg', 4.5, 'Jetzt-Leiste über der Zeit, Fehler-Hinweis'],
  ['color-error', 'color-surface', 4.5, '„über der Zeit“ in Zeile'],
  ['color-ink', 'color-error-bg', 4.5, 'Text in roter Leiste'],
  ['color-info', 'color-info-bg', 4.5, 'Info-Fläche'],
  ['color-ink', 'color-info-bg', 4.5, 'Vorbestellung gleich fällig: Name und Nummer, Jetzt-Leiste'],
  ['color-ink-2', 'color-info-bg', 4.5, 'Vorbestellung gleich fällig: Adresse und Zustand'],
  ['color-info', 'color-surface', 4.5, '„Vorbestellung“ in Zeile'],
  ['color-ink', 'color-primary-soft', 4.5, 'ruhige Jetzt-Leiste'],
  ['color-surface', 'color-ink', 4.5, 'Meldung (Toast)'],
  ['color-focus', 'color-bg', 3, 'Fokus-Umriss auf Grund'],
  ['color-focus', 'color-surface', 3, 'Fokus-Umriss auf Zeile'],
  ['color-focus', 'color-surface-2', 3, 'Fokus-Umriss auf Karte (Angebote, Lieferzonen)'],
  ['color-error', 'color-surface', 3, 'Rahmen „über der Zeit“'],
  // Bausteine der Eingabe von Hand (AP-039, aufgenommen 2026-10-18)
  ['color-attention', 'color-surface', 4.5, 'Feldwarnung „… leer“, Positionsnotiz, „Gesamtpreis geändert“'],
  ['color-attention', 'color-surface-2', 4.5, 'Feldwarnung in Formular-Gruppe'],
  ['color-error', 'color-surface-2', 4.5, 'Sperrgrund in Formular-Gruppe'],
  ['color-ink-2', 'color-primary-soft', 4.5, 'Dauer im gewählten Zeit-Knopf, Liefergebiet ok'],
  ['color-ink-2', 'color-surface-3', 4.5, 'Nebentext im gewählten Chip'],
  ['color-ink-3', 'color-surface-3', 3, 'Rahmen des Kästchens auf gewählter Zeile'],
  ['color-ink-2', 'color-attention-bg', 4.5, 'Nebentext in gelber Fläche'],
  ['color-info', 'color-attention-bg', 4.5, 'Info-Marke („Vortag“, „Vorbestellung“) in gelber Zeile'],
  ['color-info', 'color-surface-3', 3, 'Auswahl-Umriss Chip im Zonen-Blatt; Rand des Nebenknopfs im Hinweis, Finger drauf'],
  ['color-attention', 'color-surface-3', 3, 'Rand des Nebenknopfs im gelben Hinweis, Finger drauf'],
  ['color-error', 'color-surface-3', 3, 'Rand des Nebenknopfs im roten Hinweis, Finger drauf'],
  ['color-info', 'color-surface-2', 4.5, 'Gewollte Sperre (blocked--info) in Formular-Gruppe'],
  ['color-info', 'color-bg', 4.5, 'Gewollte Sperre (blocked--info) direkt auf der Seite'],
  ['color-info', 'color-primary-soft', 3, 'Umriss der gewählten Auswahl-Kachel im Blatt „Angebot“'],
  ['color-ink-2', 'color-surface', 3, 'Rand nicht gewählter Chip (Inhaber-Bereich)'],
  // Kombis im Inhaber-Bereich (Blatt „Kombi“, Liste „Angebote“)
  ['color-info', 'color-surface-2', 3, 'Auswahl-Umriss gewählter Chip auf der Bestandteil-Karte (Blatt „Kombi“)'],
  ['color-focus', 'color-attention-bg', 3, 'Fokus-Umriss auf der Hinweiszeile einer Kombi-Karte'],
  // Öffnungszeiten (Woche mit Balken, Zeile „heute“)
  ['color-ink-3', 'color-primary-soft', 3, 'Pfeil in der Zeile „heute“'],
  ['color-success', 'color-surface-3', 3, 'Öffnungszeit-Balken auf seiner Spur'],
  ['color-success', 'color-surface', 3, 'Öffnungszeit-Balken in der Zeile „heute“'],
];

// Markierung der aktiven Zeile in Vorschlagslisten (`.sug__opt[aria-selected='true']`): die Fläche allein
// reicht nicht, die Markierung (Umriss, Rahmen, Balken) muss sich mit 3:1 von der Listenfläche UND von
// der Zeilenfläche abheben (WCAG 1.4.11). Gelesen aus bausteine.css, damit eine Änderung dort geprüft
// wird und nicht nur ein Eintrag hier.
// Kommentare fallen vorab weg, auch in Deklarationen: auskommentierte Werte gelten nicht.
const bausteine = readFileSync(
  fileURLToPath(new URL('../bausteine.css', import.meta.url)),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...bausteine.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: m[1].split(',').map((s) => s.trim()),
  body: m[2],
}));
const decl = (body, props) =>
  [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)]
    .filter((m) => props.test(m[1]))
    .flatMap((m) => [...m[2].matchAll(/var\(\s*--(color-[\w-]+)\s*\)/g)].map((v) => v[1]));
const lastToken = (selector, props) =>
  rules
    .filter((r) => r.selectors.includes(selector))
    .flatMap((r) => decl(r.body, props))
    .at(-1);
const ACTIVE = ".sug__opt[aria-selected='true']";
const listBg = lastToken('.sug', /^background(-color)?$/);
const rowBg = lastToken(ACTIVE, /^background(-color)?$/);
const marks = [
  ...new Set(
    rules
      .filter((r) => r.selectors.includes(ACTIVE))
      .flatMap((r) => decl(r.body, /^(outline(-color)?|border(-[\w-]+)?|box-shadow)$/)),
  ),
];
const MARK_PAIRS = [];
if (listBg === undefined || rowBg === undefined || marks.length === 0) {
  out(`\nNEIN: ${ACTIVE} — Listenfläche, Zeilenfläche oder Markierung in bausteine.css nicht gefunden`);
} else {
  for (const mark of marks) {
    MARK_PAIRS.push([mark, listBg, 3, 'Markierung aktive Vorschlagszeile gegen Listenfläche']);
    MARK_PAIRS.push([mark, rowBg, 3, 'Markierung aktive Vorschlagszeile gegen Zeilenfläche']);
  }
}

let failed = listBg === undefined || rowBg === undefined || marks.length === 0 ? 1 : 0;
for (const [name, t] of [['hell', light], ['dunkel', dark]]) {
  out(`\n${name}`);
  for (const [fg, bg, min, why] of [...PAIRS, ...MARK_PAIRS]) {
    const r = ratio(t[fg], t[bg]);
    const ok = r >= min;
    if (!ok) failed++;
    out(`  ${ok ? 'ok  ' : 'NEIN'} ${r.toFixed(2).padStart(5)}:1  (min ${min})  ${why}  ${t[fg]} auf ${t[bg]}`);
  }
}
if (drift.length) {
  failed += drift.length;
  out(`\nNEIN: dunkle Blöcke weichen voneinander ab bei ${drift.join(', ')}`);
}
out(failed ? `\n${failed} Befunde` : '\nAlle Paare erfüllen WCAG AA, beide dunklen Blöcke sind gleich.');
process.exit(failed ? 1 : 0);
