// Liest die YAML-Dateien der Server-Aufstellung (compose.yml und die Wege des Türstehers) ohne Fremdpaket. Eigene Datei,
// weil server-check.mjs und proxy-routes-check.mjs denselben Leser und dieselben kleinen Formprüfungen brauchen.

// `#{{` leitet keinen Kommentar ein, sondern einen Template-Befehl, der hinter dem `#` gültiges YAML bleibt.
export const withoutComment = (line) => line.replace(/(^|\s)#(?!\{\{).*$/, '').trimEnd();

function unquote(value) {
  const text = value.trim();
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) return text.slice(1, -1);
  return text;
}

function scalar(value) {
  const text = value.trim();
  if (text === '{}') return {};
  if (text.startsWith('[') && text.endsWith(']')) {
    const inner = text.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map(unquote);
  }
  return unquote(text);
}

const KEY_VALUE = /^('[^']*'|"[^"]*"|[^\s'"-][^:]*?):(?:\s+(.*))?$/;
const LIST_ITEM = /^-(?:\s|$)/;

// Nur der Teil von YAML, den die Einstellungen des Türstehers nutzen: Blöcke nach Einrückung, Listen mit
// `- `, einzeilige Listen `[a, b]`, `{}` und Werte in Anführungszeichen. Kommentare und Leerzeilen zählen
// nicht. Unbekanntes wird übersprungen, nicht geraten — die Prüfungen verlangen das Gesuchte ausdrücklich.
function parseBlock(lines, start, indent) {
  if (LIST_ITEM.test(lines[start]?.text ?? '')) {
    const list = [];
    let i = start;
    while (i < lines.length && lines[i].indent === indent && LIST_ITEM.test(lines[i].text)) {
      const rest = lines[i].text.slice(1).trim();
      if (KEY_VALUE.test(rest)) {
        const inner = [{ indent: indent + 2, text: rest }, ...lines.slice(i + 1)];
        const [value, consumed] = parseBlock(inner, 0, indent + 2);
        list.push(value);
        i += consumed;
      } else {
        list.push(scalar(rest));
        i += 1;
      }
    }
    return [list, i - start];
  }
  const map = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent) {
    const match = KEY_VALUE.exec(lines[i].text);
    if (match === null) break;
    const key = unquote(match[1]);
    const value = match[2];
    i += 1;
    if (value !== undefined && value !== '') {
      map[key] = scalar(value);
    } else if (i < lines.length && lines[i].indent > indent) {
      const [nested, consumed] = parseBlock(lines, i, lines[i].indent);
      map[key] = nested;
      i += consumed;
    } else {
      map[key] = null;
    }
  }
  while (i < lines.length && lines[i].indent > indent) i += 1;
  return [map, Math.max(i - start, 1)];
}

export function parseYaml(text) {
  const lines = text
    .split(/\r?\n/)
    .map(withoutComment)
    .filter((line) => line.trim() !== '')
    .map((line) => ({ indent: line.length - line.trimStart().length, text: line.trim() }));
  const root = {};
  for (let i = 0; i < lines.length;) {
    const [block, consumed] = parseBlock(lines, i, lines[i].indent);
    if (!Array.isArray(block)) Object.assign(root, block);
    i += consumed;
  }
  return root;
}

export const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const listOf = (value) => (Array.isArray(value) ? value : []);
