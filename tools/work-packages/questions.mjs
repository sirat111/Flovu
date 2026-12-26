// Liest docs/open-questions.md für Start-Text und Cockpit.

/**
 * Alle Fragen als `{ title, open }`, in der Reihenfolge der Datei. Beantwortet ist eine Frage nur mit dem Haken „✅“ in
 * der Überschrift. Wörter wie „erledigt“ oder „geschlossen“ zählen nicht: Sie gehören oft zur Frage selbst, und eine
 * offene Frage verschwände still aus der Liste.
 */
export function readQuestions(text) {
  return [...text.matchAll(/^###[ \t]+(.*)$/gm)].map(([, title]) => ({
    title,
    open: !title.includes('✅'),
  }));
}
