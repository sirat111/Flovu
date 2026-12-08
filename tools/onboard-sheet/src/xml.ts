// Kleiner XML-Leser für die Teile einer .xlsx, ohne fremde Bibliothek. Er kennt Elemente, Attribute, Text, die fünf
// festen Entities, Zeichenreferenzen und CDATA. Präfixe von Namensräumen fallen weg (`x:row` wird `row`), damit auch
// „Strict Open XML“ und andere Schreiber gelesen werden. Eine Dokumenttyp-Deklaration lehnt er ab: Über sie ließen
// sich Entities definieren, die sich beim Lesen vervielfachen. Alles, was er nicht sicher versteht, ergibt `null` —
// geraten wird nie.

export interface XmlElement {
  readonly name: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly children: readonly (XmlElement | string)[];
}

interface OpenElement {
  readonly name: string;
  readonly rawName: string;
  readonly attrs: Map<string, string>;
  readonly children: (XmlElement | string)[];
}

// Eine Tabelle braucht kaum zehn Ebenen; die Grenze hält bösartig tief verschachtelte Dateien klein.
const MAX_DEPTH = 64;
// Eine Vorlage hat einige tausend Knoten; die Grenze hält eine präparierte Datei vom Speicher fern.
const MAX_NODES = 500_000;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

class XmlFailure extends Error {}

function localName(raw: string): string {
  const colon = raw.indexOf(':');
  return colon === -1 ? raw : raw.slice(colon + 1);
}

function decodeEntities(raw: string): string {
  return raw.replace(/&([^;&\s]{1,10});/g, (_match, ref: string) => {
    const named = NAMED_ENTITIES[ref];
    if (named !== undefined) return named;
    const code = ref.startsWith('#x')
      ? Number.parseInt(ref.slice(2), 16)
      : ref.startsWith('#')
        ? Number.parseInt(ref.slice(1), 10)
        : Number.NaN;
    if (!Number.isInteger(code) || code < 1 || code > 0x10ffff) throw new XmlFailure('entity');
    return String.fromCodePoint(code);
  });
}

function checkedText(raw: string): string {
  // Ein einzelnes `&`, das keine Entity einleitet, ist kein gültiges XML.
  if (/&(?![^;&\s]{1,10};)/.test(raw)) throw new XmlFailure('ampersand');
  if (raw.includes('<')) throw new XmlFailure('lt');
  return decodeEntities(raw);
}

const ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

function parseTag(body: string): { rawName: string; attrs: Map<string, string> } {
  const nameMatch = /^[^\s/>]+/.exec(body);
  if (nameMatch === null) throw new XmlFailure('name');
  const rawName = nameMatch[0];
  const attrs = new Map<string, string>();
  let at = rawName.length;
  while (at < body.length) {
    if (/^\s*$/.test(body.slice(at))) break;
    ATTRIBUTE.lastIndex = at;
    const match = ATTRIBUTE.exec(body);
    if (match === null) throw new XmlFailure('attribute');
    const key = match[1] ?? '';
    const value = match[2] ?? match[3] ?? '';
    at = ATTRIBUTE.lastIndex;
    if (key === 'xmlns' || key.startsWith('xmlns:')) continue;
    attrs.set(localName(key), checkedText(value));
  }
  return { rawName, attrs };
}

// Kommentar, CDATA oder Verarbeitungsanweisung ab `lt` überspringen; `null`, wenn dort ein Tag beginnt. Eine
// Dokumenttyp-Angabe wird abgelehnt, denn sie könnte Entitäten ohne Ende vervielfachen.
function markupAt(text: string, lt: number): { next: number; cdata?: string } | null {
  const closeOf = (marker: string, from: number, what: string): number => {
    const close = text.indexOf(marker, from);
    if (close === -1) throw new XmlFailure(what);
    return close;
  };
  if (text.startsWith('<!--', lt)) return { next: closeOf('-->', lt + 4, 'comment') + 3 };
  if (text.startsWith('<![CDATA[', lt)) {
    const close = closeOf(']]>', lt + 9, 'cdata');
    return { next: close + 3, cdata: text.slice(lt + 9, close) };
  }
  if (text.startsWith('<?', lt)) return { next: closeOf('?>', lt + 2, 'pi') + 2 };
  if (text.startsWith('<!', lt)) throw new XmlFailure('doctype');
  return null;
}

function parse(text: string): XmlElement {
  const stack: OpenElement[] = [];
  let root: XmlElement | undefined;
  let at = 0;
  let nodes = 0;

  const addChild = (child: XmlElement | string): void => {
    nodes += 1;
    if (nodes > MAX_NODES) throw new XmlFailure('nodes');
    const parent = stack[stack.length - 1];
    if (parent !== undefined) {
      parent.children.push(child);
      return;
    }
    if (typeof child === 'string') {
      if (child.trim() !== '') throw new XmlFailure('text outside root');
      return;
    }
    if (root !== undefined) throw new XmlFailure('second root');
    root = child;
  };

  while (at < text.length) {
    const lt = text.indexOf('<', at);
    if (lt === -1) {
      addChild(checkedText(text.slice(at)));
      break;
    }
    if (lt > at) addChild(checkedText(text.slice(at, lt)));

    const markup = markupAt(text, lt);
    if (markup !== null) {
      if (markup.cdata !== undefined) {
        if (stack.length === 0) throw new XmlFailure('cdata');
        addChild(markup.cdata);
      }
      at = markup.next;
    } else if (text.startsWith('</', lt)) {
      const close = text.indexOf('>', lt);
      if (close === -1) throw new XmlFailure('end tag');
      const rawName = text.slice(lt + 2, close).trim();
      const open = stack.pop();
      if (open?.rawName !== rawName) throw new XmlFailure('mismatch');
      at = close + 1;
      addChild({ name: open.name, attrs: open.attrs, children: open.children });
    } else {
      const close = findTagEnd(text, lt + 1);
      const selfClosing = text[close - 1] === '/';
      const { rawName, attrs } = parseTag(text.slice(lt + 1, selfClosing ? close - 1 : close));
      at = close + 1;
      if (selfClosing) {
        addChild({ name: localName(rawName), attrs, children: [] });
      } else {
        if (stack.length >= MAX_DEPTH) throw new XmlFailure('depth');
        stack.push({ name: localName(rawName), rawName, attrs, children: [] });
      }
    }
  }
  if (stack.length > 0 || root === undefined) throw new XmlFailure('unclosed');
  return root;
}

// Ende eines Start-Tags; `>` in einem Attributwert in Anführungszeichen zählt nicht.
function findTagEnd(text: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '<') {
      break;
    } else if (ch === '>') {
      return i;
    }
  }
  throw new XmlFailure('tag');
}

export function parseXml(text: string): XmlElement | null {
  try {
    return parse(text);
  } catch (error) {
    if (error instanceof XmlFailure || error instanceof RangeError) return null;
    throw error;
  }
}

export function childrenNamed(element: XmlElement, name: string): readonly XmlElement[] {
  return element.children.filter((c): c is XmlElement => typeof c !== 'string' && c.name === name);
}

// Der ganze Text eines Elements samt aller Kinder.
export function textOf(element: XmlElement | undefined): string {
  if (element === undefined) return '';
  return element.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
}
