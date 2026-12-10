// Obergrenzen in Wörtern. Diese Dateien wuchsen nach jeder Aufräumung wieder zurück, weil jede Sitzung
// etwas anhängt. Wer an eine Grenze stößt, kürzt; die Grenze anzuheben ist die Ausnahme.
export const BUDGETS = {
  'docs/roadmap.md': 600,
  'docs/code-uebersicht.md': 2700,
  'docs/open-questions.md': 10000,
  'docs/architektur/ist.md': 1200,
  'docs/architektur/ziel.md': 1200,
  'CLAUDE.md': 900,
  '.claude/agents/jarvis.md': 3100,
};

export function countWords(text) {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

// `readText` liefert den Inhalt oder undefined, wenn die Datei fehlt.
export function checkBudgets(readText) {
  const violations = [];
  for (const [file, limit] of Object.entries(BUDGETS)) {
    const text = readText(file);
    if (text === undefined) {
      violations.push({ file, words: null, limit });
      continue;
    }
    const words = countWords(text);
    if (words > limit) violations.push({ file, words, limit });
  }
  return violations;
}
