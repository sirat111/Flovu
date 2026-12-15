// Woerter, die Gaeste vor einen Namen der Karte setzen („die Margherita“, „einmal eine Cola“). Eine Liste fuer Gerichte
// und Kombis.
export const ARTICLES: ReadonlySet<string> = new Set(
  'das die der den dem ein eine einen einmal'.split(' '),
);

// Schneidet diese Woerter vorn ab, solange danach noch etwas bleibt; erwartet normalisierten Suchtext.
export function withoutLeadingArticles(normalized: string): string {
  const words = normalized.split(' ');
  let first = 0;
  while (first < words.length - 1 && ARTICLES.has(words[first] ?? '')) first += 1;
  return words.slice(first).join(' ');
}
