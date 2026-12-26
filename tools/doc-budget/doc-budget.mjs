// Obergrenzen in Wörtern. Diese Dateien wuchsen nach jeder Aufräumung wieder zurück, weil jede Sitzung
// etwas anhängt. Wer an eine Grenze stößt, kürzt; die Grenze anzuheben ist die Ausnahme.
const FILE_LIMITS = {
  'docs/roadmap.md': 600,
  'docs/code-uebersicht.md': 2700,
  'docs/open-questions.md': 8500,
  'docs/architektur/ist.md': 1200,
  'docs/architektur/ziel.md': 1200,
  'CLAUDE.md': 600,
  '.claude/agents/jarvis.md': 1250,
};

// Was jede Sitzung liest, bevor sie anfängt, zählt zusammen: Sonst wandert Text nur von einer Datei in die nächste.
// Claude Code lädt alles unter `.claude/rules/`, deshalb zählt auch eine neue Datei dort sofort mit.
export const RULE_FILES = 'Pflichttext jeder Sitzung (CLAUDE.md, jarvis.md, .claude/rules/)';
export const RULES_LIMIT = 3000;
const READ_BY_EVERY_SESSION = ['CLAUDE.md', '.claude/agents/jarvis.md'];
const RULES_DIR = '.claude/rules/';
const isRule = (file) => file.startsWith(RULES_DIR) && file.endsWith('.md');

// Ein Skill lädt als Ganzes. Was nur manchmal zählt, gehört in seinen Ordner `referenz/`; der hat keine Grenze.
const SKILLS_DIR = '.claude/skills/';
const isSkill = (file) =>
  /^[^/]+\/SKILL\.md$/.test(file.startsWith(SKILLS_DIR) ? file.slice(SKILLS_DIR.length) : '');
export const SKILL_LIMIT = 2000;
export const SKILL_LIMITS = {
  // Prüfliste gegen Datenlecks zwischen Restaurants: Wer sie braucht, braucht sie ganz.
  '.claude/skills/fluvo-multi-tenant/SKILL.md': 3000,
  // Fremder Skill, wird mit seinem Werkzeug erneuert und hier nicht gekürzt.
  '.claude/skills/graphify/SKILL.md': 6500,
};

/** Alle Grenzen als `{ name, files, limit }`; `files` sind die Dateien des Repos, aus denen Regeln und Skills kommen. */
export function budgets(files) {
  const single = (file, limit) => ({ name: file, files: [file], limit });
  // Ohne einen einzigen Treffer wurde der Ordner verschoben: Dann steht er selbst hier und wird als fehlend gemeldet.
  const found = (matches, dir) => {
    const matching = files.filter(matches);
    return matching.length > 0 ? matching : [dir];
  };
  return [
    ...Object.entries(FILE_LIMITS).map(([file, limit]) => single(file, limit)),
    {
      name: RULE_FILES,
      files: [...READ_BY_EVERY_SESSION, ...found(isRule, RULES_DIR)],
      limit: RULES_LIMIT,
    },
    ...found(isSkill, SKILLS_DIR).map((file) => single(file, SKILL_LIMITS[file] ?? SKILL_LIMIT)),
  ];
}

export function countWords(text) {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/).length;
}

// `readText` liefert den Inhalt oder undefined, wenn die Datei fehlt; dann sind auch die Wörter unbekannt (null).
function measure({ name, files, limit }, readText) {
  const texts = files.map(readText);
  const words = texts.includes(undefined)
    ? null
    : texts.reduce((sum, text) => sum + countWords(text), 0);
  return { name, words, limit };
}

export function checkBudgets(all, readText) {
  return all
    .map((budget) => measure(budget, readText))
    .filter(({ words, limit }) => words === null || words > limit);
}

// Ab hier wird gewarnt: Zwei Zweige, die beide knapp unter einer Grenze liegen, reißen sie erst zusammen in main.
const WARN_FROM = 0.9;

export function nearLimit(all, readText) {
  return all
    .map((budget) => measure(budget, readText))
    .filter(({ words, limit }) => words >= limit * WARN_FROM && words <= limit);
}
