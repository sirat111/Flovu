// Liest die SQL-Vorlagen (`sql\`…\``) aus TypeScript-Quelltext, damit die Formpruefung der Tenant-Bindung jede
// Abfrage eines Pakets sieht, nicht nur die, die ein Test ausfuehrt. `${TENANT}` wird zum Tenant der Sitzung, jeder
// andere Einschub zu einem Platzhalter `$n`. Eingeschobene Bausteine werden nicht eingesetzt: Jede Vorlage steht fuer
// sich, auch eine verschachtelte. Ein Baustein, dessen Bindung erst in der fertigen Abfrage steht, faellt dadurch
// als ungebunden auf und muss beim Aufrufer begruendet werden.

const SESSION_TENANT = "current_setting('app.tenant_id')::uuid";
const BACKSLASH = '\\';

export interface SqlTemplate {
  // 1-basierte Zeile, in der `sql\`` beginnt.
  readonly line: number;
  readonly text: string;
}

interface Scanned {
  readonly text: string;
  readonly end: number;
}

// Ueberspringt einen Einschub `${…}` ab `start` (erstes Zeichen nach `${`) samt Zeichenketten und verschachtelten
// Vorlagen. Liefert den Ausdruck und den Index nach der schliessenden Klammer.
function scanExpression(source: string, start: number): Scanned {
  let depth = 1;
  let index = start;
  while (index < source.length) {
    const char = source[index];
    if (char === '`') {
      index = scanTemplate(source, index + 1).end;
      continue;
    }
    if (char === "'" || char === '"') {
      index = skipString(source, index);
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return { text: source.slice(start, index).trim(), end: index + 1 };
    }
    index += 1;
  }
  throw new Error('sqlTemplatesOf: Einschub ohne Ende');
}

function skipString(source: string, start: number): number {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length && source[index] !== quote) {
    index += source[index] === BACKSLASH ? 2 : 1;
  }
  return index + 1;
}

// Liest eine Vorlage ab `start` (erstes Zeichen nach dem Backtick) bis zum schliessenden Backtick.
function scanTemplate(source: string, start: number): Scanned {
  let text = '';
  let placeholder = 0;
  let index = start;
  while (index < source.length) {
    const char = source[index];
    if (char === BACKSLASH) {
      text += source.slice(index + 1, index + 2);
      index += 2;
      continue;
    }
    if (char === '`') return { text, end: index + 1 };
    if (char === '$' && source[index + 1] === '{') {
      const expression = scanExpression(source, index + 2);
      placeholder += 1;
      text += expression.text === 'TENANT' ? SESSION_TENANT : `$${String(placeholder)}`;
      index = expression.end;
      continue;
    }
    text += char;
    index += 1;
  }
  throw new Error('sqlTemplatesOf: Vorlage ohne Ende');
}

// Jede mit `sql` getaggte Vorlage, auch eine in einem Einschub einer anderen.
export function sqlTemplatesOf(source: string): readonly SqlTemplate[] {
  const templates: SqlTemplate[] = [];
  for (const match of source.matchAll(/(?<![A-Za-z0-9_$.])sql`/g)) {
    const start = match.index + 'sql`'.length;
    templates.push({
      line: source.slice(0, match.index).split('\n').length,
      text: scanTemplate(source, start).text,
    });
  }
  return templates;
}
