import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_CSV_BYTES } from '@fluvo/schemas';
import {
  FIRST_BYTE_TIMEOUT_MS,
  MAX_CUSTOMER_STREAM_BYTES,
  readCustomerFolderStream,
  type CustomerStream,
  type StdinWait,
} from '../ops/customer-folder-stream.js';
import { CUSTOMER_FILES } from '../ops/read-customer-folder.js';
import { NO_WAIT } from './helpers/onboard-folder.js';

// Liest den Kunden-Ordner von `pnpm onboard --stdin` aus der einen Zeile, die `pnpm onboard:pack` schreibt:
// `{"v":1,"files":{"<name>":"<base64>", …}}`, nur ASCII (ADR 0057). Am Rand sind ein Byte-Order-Mark, Leerraum und
// ein Zeilenende (LF oder CRLF) erlaubt, weil Windows PowerShell 5.1 sie beim Weiterleiten hinzufügt. Was nicht
// taugt, ist ein typisiertes Ergebnis ohne jeden Inhalt des Stroms. Erfundene Inhalte.

const FILES = [
  'restaurant.csv',
  'kategorien.csv',
  'gerichte.csv',
  'extras.csv',
  'pflichtauswahl.csv',
] as const;

// Liefergebiet und Öffnungszeiten: optional, nach den fünf Dateien von Restaurant und Karte. Eine Zeile ohne sie
// bleibt gültig.
const ZONE_FILES = ['lieferzonen.csv', 'oeffnungszeiten.csv'] as const;
const ALL_FILES = [...FILES, ...ZONE_FILES] as const;

// Sieben Dateien an der Importgrenze, Base64-kodiert, dazu der Platz für Hülle, Zeilenende und Byte-Order-Mark.
const SEVEN_FILES_LIMIT = 7 * Math.ceil(MAX_IMPORT_CSV_BYTES / 3) * 4 + 1024;

const MALFORMED = { kind: 'invalid', problem: 'malformed' } as const;
const EMPTY = { kind: 'invalid', problem: 'empty' } as const;
const TOO_LARGE = { kind: 'invalid', problem: 'too_large' } as const;

const encoder = new TextEncoder();
const bytesOf = (text: string): Uint8Array => encoder.encode(text);
const base64 = (content: string | Uint8Array): string =>
  Buffer.from(typeof content === 'string' ? bytesOf(content) : content).toString('base64');

// Die Zeile, wie der Packer sie schreibt, ohne Zeilenende.
function lineOf(files: Readonly<Record<string, string | Uint8Array>>): string {
  return JSON.stringify({
    v: 1,
    files: Object.fromEntries(
      Object.entries(files).map(([name, content]) => [name, base64(content)]),
    ),
  });
}

async function* chunks(parts: readonly (string | Uint8Array)[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield typeof part === 'string' ? bytesOf(part) : part;
}

const read = (...parts: (string | Uint8Array)[]): Promise<CustomerStream> =>
  readCustomerFolderStream(chunks(parts), NO_WAIT);

// Inhalte erkennbar unecht; jeder Name hat einen eigenen.
const CONTENT: Readonly<Record<(typeof FILES)[number], string>> = {
  'restaurant.csv':
    'Name;Zeitzone;Tagesgrenze\r\nTestlokal Strom (erfunden);Europe/Berlin;04:00\r\n',
  'kategorien.csv': 'Kategorie\r\nTestgerichte\r\n',
  'gerichte.csv': 'Kategorie;Name\r\nTestgerichte;Käsespätzle (erfunden)\r\n',
  'extras.csv': 'Name;Preis\r\nTestextra;0,50\r\n',
  'pflichtauswahl.csv': 'Gruppe;Auswahl\r\nTestsoße;Grün\r\n',
};

const ZONE_CONTENT: Readonly<Record<(typeof ZONE_FILES)[number], string>> = {
  'lieferzonen.csv':
    'Ortsteil;PLZ;Mindestbestellwert;Gebühr;Lieferzeit\r\nTestviertel (erfunden);99999;15,00;2,50;40\r\n',
  'oeffnungszeiten.csv': 'Tag;Von;Bis\r\nMontag;11:00;22:00\r\n',
};

const ALL_CONTENT: Readonly<Record<(typeof ALL_FILES)[number], string>> = {
  ...CONTENT,
  ...ZONE_CONTENT,
};

function okFiles(result: CustomerStream) {
  if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind} (${result.problem})`);
  return result.files;
}

// Bytes als Zahlenliste, damit der Vergleich nicht an der Art der Byte-Ansicht hängt.
function bytesIn(result: CustomerStream, name: (typeof ALL_FILES)[number]): number[] {
  const file = okFiles(result)[name];
  if (file.kind !== 'ok') throw new Error(`${name}: expected ok, got ${file.kind}`);
  return [...file.bytes];
}

describe('readCustomerFolderStream — a valid line', () => {
  it('delivers the bytes of all seven files', async () => {
    const result = await read(lineOf(ALL_CONTENT), '\n');
    expect(Object.keys(okFiles(result)).sort()).toEqual([...ALL_FILES].sort());
    for (const name of ALL_FILES) {
      expect(bytesIn(result, name)).toEqual([...bytesOf(ALL_CONTENT[name])]);
    }
  });

  // So sieht die Zeile eines Ordners ohne Liefergebiet und Öffnungszeiten aus, und so schrieb sie der Packer, bevor er
  // die beiden Dateien kannte.
  it('delivers the bytes of the five files of a line without delivery zones and opening hours and marks those two missing', async () => {
    const result = await read(lineOf(CONTENT), '\n');
    const files = okFiles(result);
    expect(Object.keys(files).sort()).toEqual([...ALL_FILES].sort());
    for (const name of FILES) expect(bytesIn(result, name)).toEqual([...bytesOf(CONTENT[name])]);
    expect(files['lieferzonen.csv']).toEqual({ kind: 'missing' });
    expect(files['oeffnungszeiten.csv']).toEqual({ kind: 'missing' });
  });

  it('takes delivery zones or opening hours alone, in any place of the line', async () => {
    const zones = lineOf({ 'lieferzonen.csv': ZONE_CONTENT['lieferzonen.csv'] });
    expect(bytesIn(await read(zones), 'lieferzonen.csv')).toEqual([
      ...bytesOf(ZONE_CONTENT['lieferzonen.csv']),
    ]);
    const hoursFirst = lineOf({
      'oeffnungszeiten.csv': ZONE_CONTENT['oeffnungszeiten.csv'],
      'restaurant.csv': CONTENT['restaurant.csv'],
    });
    const result = await read(hoursFirst, '\r\n');
    expect(bytesIn(result, 'oeffnungszeiten.csv')).toEqual([
      ...bytesOf(ZONE_CONTENT['oeffnungszeiten.csv']),
    ]);
    expect(okFiles(result)['lieferzonen.csv']).toEqual({ kind: 'missing' });
  });

  it('marks a name that is not in the line as missing, as a missing file in a folder', async () => {
    const result = await read(
      lineOf({ 'kategorien.csv': CONTENT['kategorien.csv'], 'gerichte.csv': '' }),
    );
    const files = okFiles(result);
    expect(files['restaurant.csv']).toEqual({ kind: 'missing' });
    expect(files['extras.csv']).toEqual({ kind: 'missing' });
    expect(files['pflichtauswahl.csv']).toEqual({ kind: 'missing' });
    expect(bytesIn(result, 'kategorien.csv')).toEqual([...bytesOf(CONTENT['kategorien.csv'])]);
    // Eine leere Datei ist da, nur leer.
    expect(bytesIn(result, 'gerichte.csv')).toEqual([]);
  });

  it('keeps the bytes of a file as they are, including its BOM and umlauts', async () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...bytesOf('Kategorie\r\nGrüße\r\n')]);
    expect(bytesIn(await read(lineOf({ 'kategorien.csv': withBom })), 'kategorien.csv')).toEqual([
      ...withBom,
    ]);
  });

  it('takes the line with LF, with CRLF, without a line end, and with the keys in any order', async () => {
    const line = lineOf({ 'gerichte.csv': CONTENT['gerichte.csv'] });
    const swapped = `{"files":{"gerichte.csv":"${base64(CONTENT['gerichte.csv'])}"},"v":1}`;
    for (const parts of [[line, '\n'], [line, '\r\n'], [line], [swapped, '\r\n']]) {
      expect(bytesIn(await read(...parts), 'gerichte.csv')).toEqual([
        ...bytesOf(CONTENT['gerichte.csv']),
      ]);
    }
  });

  // Windows PowerShell 5.1 stellt beim Weiterleiten ein Byte-Order-Mark voran und hängt CRLF an.
  it('takes a byte order mark and white space at the edges', async () => {
    const line = lineOf({ 'extras.csv': CONTENT['extras.csv'] });
    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    for (const parts of [
      [bom, line, '\r\n'],
      ['  ', line, ' \t\r\n'],
      [bom, ' ', line, '\n'],
    ]) {
      expect(bytesIn(await read(...parts), 'extras.csv')).toEqual([
        ...bytesOf(CONTENT['extras.csv']),
      ]);
    }
  });

  it('puts the line together across any chunk borders, also inside the byte order mark', async () => {
    const whole = new Uint8Array([0xef, 0xbb, 0xbf, ...bytesOf(`${lineOf(CONTENT)}\r\n`)]);
    for (const size of [1, 2, 7]) {
      const parts: Uint8Array[] = [];
      for (let at = 0; at < whole.byteLength; at += size) parts.push(whole.subarray(at, at + size));
      const result = await read(...parts);
      for (const name of FILES) expect(bytesIn(result, name)).toEqual([...bytesOf(CONTENT[name])]);
    }
  });
});

describe('readCustomerFolderStream — file size', () => {
  it('takes a file exactly at the import limit and marks one byte more as too large', async () => {
    const result = await read(
      lineOf({
        'kategorien.csv': new Uint8Array(MAX_IMPORT_CSV_BYTES),
        'gerichte.csv': new Uint8Array(MAX_IMPORT_CSV_BYTES + 1),
        'extras.csv': CONTENT['extras.csv'],
      }),
    );
    const files = okFiles(result);
    const atLimit = files['kategorien.csv'];
    if (atLimit.kind !== 'ok') throw new Error(`expected ok, got ${atLimit.kind}`);
    expect(atLimit.bytes.byteLength).toBe(MAX_IMPORT_CSV_BYTES);
    expect(files['gerichte.csv']).toEqual({ kind: 'too_large' });
    // Die übrigen Dateien bleiben lesbar; die Meldung dazu kommt aus dem Plan wie bei einem Ordner.
    expect(bytesIn(result, 'extras.csv')).toEqual([...bytesOf(CONTENT['extras.csv'])]);
  });

  it('takes all five files at the import limit at once', async () => {
    const result = await read(
      lineOf(Object.fromEntries(FILES.map((name) => [name, new Uint8Array(MAX_IMPORT_CSV_BYTES)]))),
      '\r\n',
    );
    const files = okFiles(result);
    for (const name of FILES) {
      const file = files[name];
      if (file.kind !== 'ok') throw new Error(`${name}: expected ok, got ${file.kind}`);
      expect(file.bytes.byteLength).toBe(MAX_IMPORT_CSV_BYTES);
    }
  });

  it('takes all seven files at the import limit at once', async () => {
    const result = await read(
      lineOf(
        Object.fromEntries(ALL_FILES.map((name) => [name, new Uint8Array(MAX_IMPORT_CSV_BYTES)])),
      ),
      '\r\n',
    );
    const files = okFiles(result);
    for (const name of ALL_FILES) {
      const file = files[name];
      if (file.kind !== 'ok') throw new Error(`${name}: expected ok, got ${file.kind}`);
      expect(file.bytes.byteLength).toBe(MAX_IMPORT_CSV_BYTES);
    }
  });

  it('marks delivery zones one byte above the import limit as too large and keeps the other files', async () => {
    const result = await read(
      lineOf({
        'lieferzonen.csv': new Uint8Array(MAX_IMPORT_CSV_BYTES + 1),
        'oeffnungszeiten.csv': ZONE_CONTENT['oeffnungszeiten.csv'],
      }),
    );
    expect(okFiles(result)['lieferzonen.csv']).toEqual({ kind: 'too_large' });
    expect(bytesIn(result, 'oeffnungszeiten.csv')).toEqual([
      ...bytesOf(ZONE_CONTENT['oeffnungszeiten.csv']),
    ]);
  });
});

// Ein einzelner Wert darf fast den ganzen Strom füllen. Die Prüfung von Hülle und Base64 muss ihn in jeder Länge bis
// zur Stromgrenze mit einem Ergebnis beantworten, nie mit einer Ausnahme (etwa einem Überlauf des Aufrufstapels).
describe('readCustomerFolderStream — one very long value', () => {
  const HEAD = '{"v":1,"files":{"gerichte.csv":"';
  const TAIL = '"}}';
  // Base64 aus lauter `A`, auf ein Vielfaches von vier gekürzt.
  const zeros = (length: number): string => 'A'.repeat(length - (length % 4));
  const longest = (): string => zeros(MAX_CUSTOMER_STREAM_BYTES - HEAD.length - TAIL.length);

  it('marks a value of about 10 MB within the stream limit as too large for its file', async () => {
    const result = await read(
      lineOf({
        'gerichte.csv': new Uint8Array(7_500_000),
        'extras.csv': CONTENT['extras.csv'],
      }),
      '\n',
    );
    expect(okFiles(result)['gerichte.csv']).toEqual({ kind: 'too_large' });
    expect(bytesIn(result, 'extras.csv')).toEqual([...bytesOf(CONTENT['extras.csv'])]);
  });

  it('marks the longest value the stream limit allows as too large for its file', async () => {
    const value = longest();
    expect(HEAD.length + value.length + TAIL.length).toBeLessThanOrEqual(MAX_CUSTOMER_STREAM_BYTES);
    expect(okFiles(await read(HEAD, value, TAIL))['gerichte.csv']).toEqual({ kind: 'too_large' });
  });

  it('refuses a long value with a broken end or padding inside as malformed', async () => {
    const big = zeros(10_000_000);
    const middle = big.length / 2;
    for (const [label, value] of [
      ['one character too many', `${big}A`],
      ['a foreign character at the end', `${big.slice(0, -1)}*`],
      ['padding in the middle', `${big.slice(0, middle)}==${big.slice(middle + 2)}`],
      ['padding bits not zero', `${big.slice(0, -4)}QR==`],
      ['three padding characters', `${big.slice(0, -4)}Q===`],
    ] as const) {
      expect(await read(HEAD, value, TAIL), label).toEqual(MALFORMED);
    }
  });

  it('refuses a name or a version that fills the stream as malformed', async () => {
    const filler = 'a'.repeat(MAX_CUSTOMER_STREAM_BYTES - 64);
    expect(await read(`{"v":1,"files":{"${filler}":""}}`)).toEqual(MALFORMED);
    expect(await read(`{"v":1${'1'.repeat(MAX_CUSTOMER_STREAM_BYTES - 64)},"files":{}}`)).toEqual(
      MALFORMED,
    );
  });
});

describe('readCustomerFolderStream — limit of the whole stream', () => {
  // Gültige Zeile, mit Leerraum auf genau `total` Bytes aufgefüllt, in Stücken zu 1 MiB.
  function paddedTo(total: number): Uint8Array[] {
    const line = lineOf({ 'gerichte.csv': CONTENT['gerichte.csv'] });
    const whole = bytesOf(`${line}${' '.repeat(total - line.length - 1)}\n`);
    expect(whole.byteLength).toBe(total);
    const parts: Uint8Array[] = [];
    for (let at = 0; at < whole.byteLength; at += 1024 * 1024) {
      parts.push(whole.subarray(at, at + 1024 * 1024));
    }
    return parts;
  }

  it('takes a stream exactly at the limit', async () => {
    const result = await read(...paddedTo(MAX_CUSTOMER_STREAM_BYTES));
    expect(bytesIn(result, 'gerichte.csv')).toEqual([...bytesOf(CONTENT['gerichte.csv'])]);
  });

  it('refuses a stream one byte above the limit', async () => {
    expect(await read(...paddedTo(MAX_CUSTOMER_STREAM_BYTES + 1))).toEqual(TOO_LARGE);
  });

  it('derives the limit from the seven known files at the import limit', () => {
    expect(CUSTOMER_FILES).toHaveLength(7);
    expect(MAX_CUSTOMER_STREAM_BYTES).toBe(
      CUSTOMER_FILES.length * Math.ceil(MAX_IMPORT_CSV_BYTES / 3) * 4 + 1024,
    );
    expect(MAX_CUSTOMER_STREAM_BYTES).toBe(SEVEN_FILES_LIMIT);
  });

  it('takes a stream as large as seven files at the import limit and refuses one byte more', async () => {
    const result = await read(...paddedTo(SEVEN_FILES_LIMIT));
    expect(bytesIn(result, 'gerichte.csv')).toEqual([...bytesOf(CONTENT['gerichte.csv'])]);
    expect(await read(...paddedTo(SEVEN_FILES_LIMIT + 1))).toEqual(TOO_LARGE);
  });

  it('stops reading at once above the limit instead of reading an endless source to its end', async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    let pulled = 0;
    async function* endless(): AsyncGenerator<Uint8Array> {
      for (;;) {
        pulled += chunk.byteLength;
        yield chunk;
      }
    }
    expect(await readCustomerFolderStream(endless(), NO_WAIT)).toEqual(TOO_LARGE);
    expect(pulled).toBeLessThanOrEqual(MAX_CUSTOMER_STREAM_BYTES + chunk.byteLength);
  });

  // Auch das Schließen der Quelle kann hängen, ablehnen oder sofort werfen; das Ergebnis bleibt `too_large`.
  it('closes the source above the limit without waiting, whether closing hangs, rejects or throws', async () => {
    const oversized = new Uint8Array(MAX_CUSTOMER_STREAM_BYTES + 1).fill(0x20);
    const closings: Record<string, () => Promise<IteratorResult<Uint8Array>>> = {
      throws: () => {
        throw new Error('close failed');
      },
      rejects: () => Promise.reject(new Error('close failed')),
      hangs: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
    };
    for (const [label, close] of Object.entries(closings)) {
      let closed = 0;
      const source: AsyncIterable<Uint8Array> = {
        [Symbol.asyncIterator]: () => ({
          next: async () => ({ done: false, value: oversized }),
          return: () => {
            closed += 1;
            return close();
          },
        }),
      };
      expect(await readCustomerFolderStream(source, NO_WAIT), label).toEqual(TOO_LARGE);
      expect(closed, label).toBe(1);
    }
  });
});

describe('readCustomerFolderStream — what does not pass', () => {
  it('calls a stream without a line empty', async () => {
    expect(await read()).toEqual(EMPTY);
    expect(await read('')).toEqual(EMPTY);
    expect(await read('\r\n')).toEqual(EMPTY);
    expect(await read(new Uint8Array([0xef, 0xbb, 0xbf]), '\n')).toEqual(EMPTY);
  });

  it('refuses what is not JSON', async () => {
    const line = lineOf({ 'gerichte.csv': CONTENT['gerichte.csv'] });
    for (const text of ['kein JSON', line.slice(0, -1), `${line}x`, `[${line}]`, 'null', '1']) {
      expect(await read(text, '\n'), text).toEqual(MALFORMED);
    }
  });

  it('refuses more than one line', async () => {
    const line = lineOf({ 'gerichte.csv': CONTENT['gerichte.csv'] });
    expect(await read(line, '\n', line, '\n')).toEqual(MALFORMED);
    expect(await read(line, '\r\n', '{}', '\r\n')).toEqual(MALFORMED);
  });

  it('refuses another or a missing version', async () => {
    const files = `{"gerichte.csv":"${base64(CONTENT['gerichte.csv'])}"}`;
    for (const text of [
      `{"v":2,"files":${files}}`,
      `{"v":0,"files":${files}}`,
      `{"v":"1","files":${files}}`,
      `{"v":true,"files":${files}}`,
      `{"v":null,"files":${files}}`,
      `{"files":${files}}`,
    ]) {
      expect(await read(text), text).toEqual(MALFORMED);
    }
  });

  it('refuses an unknown key beside v and files', async () => {
    const files = `{"gerichte.csv":"${base64(CONTENT['gerichte.csv'])}"}`;
    expect(await read(`{"v":1,"files":${files},"dir":"x"}`)).toEqual(MALFORMED);
    expect(await read(`{"v":1,"files":${files},"__proto__":{}}`)).toEqual(MALFORMED);
  });

  it('refuses files that is not an object of names', async () => {
    for (const files of ['[]', `["${base64('a')}"]`, '"gerichte.csv"', 'null', '1', 'true']) {
      expect(await read(`{"v":1,"files":${files}}`), files).toEqual(MALFORMED);
    }
    expect(await read('{"v":1}')).toEqual(MALFORMED);
  });

  it('refuses every name that is not one of the seven, also one that looks like a path or differs in case', async () => {
    for (const name of [
      '../x.csv',
      '../restaurant.csv',
      'unterordner/gerichte.csv',
      '..\\\\gerichte.csv',
      'RESTAURANT.CSV',
      'Gerichte.csv',
      'gerichte.csv ',
      ' gerichte.csv',
      'gerichte.csv\\u0000',
      'gerichte',
      'notizen.txt',
      '',
      'constructor',
      'toString',
    ]) {
      const text = `{"v":1,"files":{"kategorien.csv":"${base64('a')}","${name}":"${base64('b')}"}}`;
      expect(await read(text), name).toEqual(MALFORMED);
    }
  });

  // Die Gegenprobe vorweg: Dieselbe Zeile mit genau den sieben Namen geht durch.
  const sevenEntries = (): [string, string][] =>
    ALL_FILES.map((name) => [name, base64(ALL_CONTENT[name])]);
  const lineFromEntries = (entries: readonly (readonly [string, string])[]): string =>
    `{"v":1,"files":{${entries.map(([name, value]) => `"${name}":"${value}"`).join(',')}}}`;

  it('takes seven entries and refuses an eighth with a foreign name', async () => {
    expect(Object.keys(okFiles(await read(lineFromEntries(sevenEntries()))))).toHaveLength(7);
    for (const name of ['notizen.csv', 'feiertage.csv', 'strassen.csv']) {
      const eight = [...sevenEntries(), [name, base64('erfunden')] as const];
      expect(await read(lineFromEntries(eight), '\n'), name).toEqual(MALFORMED);
    }
  });

  it('refuses a foreign name in place of delivery zones or opening hours, also one that only resembles them', async () => {
    expect(okFiles(await read(lineFromEntries(sevenEntries())))['lieferzonen.csv'].kind).toBe('ok');
    for (const known of ZONE_FILES) {
      for (const foreign of [
        'notizen.csv',
        'Lieferzonen.csv',
        'LIEFERZONEN.CSV',
        'lieferzone.csv',
        'lieferzonen',
        'Oeffnungszeiten.csv',
        'offnungszeiten.csv',
        'oeffnungszeiten.csv ',
        '../oeffnungszeiten.csv',
      ]) {
        const entries = sevenEntries().map(([name, value]): [string, string] => [
          name === known ? foreign : name,
          value,
        ]);
        expect(await read(lineFromEntries(entries)), `${known} -> ${foreign}`).toEqual(MALFORMED);
      }
    }
  });

  it('refuses delivery zones or opening hours given twice, also with the same content', async () => {
    for (const name of ZONE_FILES) {
      const a = base64(ZONE_CONTENT[name]);
      const b = base64('Tag;Von;Bis\r\n');
      expect(bytesIn(await read(lineFromEntries([[name, a]])), name), name).toEqual([
        ...bytesOf(ZONE_CONTENT[name]),
      ]);
      expect(
        await read(
          lineFromEntries([
            [name, a],
            [name, b],
          ]),
        ),
        name,
      ).toEqual(MALFORMED);
      expect(
        await read(
          lineFromEntries([
            [name, a],
            [name, a],
          ]),
        ),
        name,
      ).toEqual(MALFORMED);
      // Auch neben allen übrigen Namen: acht Einträge, sieben Namen.
      expect(await read(lineFromEntries([...sevenEntries(), [name, b]])), name).toEqual(MALFORMED);
    }
  });

  // JSON.parse legt `__proto__` als eigenen Schlüssel an; er darf weder durchgehen noch ein Objekt verändern.
  it('refuses __proto__ as a name and changes no prototype', async () => {
    for (const value of [`"${base64('a')}"`, '{"polluted":"ja"}']) {
      const text = `{"v":1,"files":{"__proto__":${value},"gerichte.csv":"${base64('b')}"}}`;
      expect(await read(text), value).toEqual(MALFORMED);
    }
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  it('refuses a name given twice, also with the same content', async () => {
    const a = base64(CONTENT['gerichte.csv']);
    const b = base64('Kategorie;Name\r\n');
    expect(await read(`{"v":1,"files":{"gerichte.csv":"${a}","gerichte.csv":"${b}"}}`)).toEqual(
      MALFORMED,
    );
    expect(await read(`{"v":1,"files":{"gerichte.csv":"${a}","gerichte.csv":"${a}"}}`)).toEqual(
      MALFORMED,
    );
    expect(await read(`{"v":1,"v":1,"files":{"gerichte.csv":"${a}"}}`)).toEqual(MALFORMED);
  });

  it('refuses a content that is not a string', async () => {
    for (const value of ['1', 'null', 'true', '{}', `["${base64('a')}"]`]) {
      expect(await read(`{"v":1,"files":{"gerichte.csv":${value}}}`), value).toEqual(MALFORMED);
    }
  });

  it('refuses a content that is not valid Base64', async () => {
    for (const value of ['nicht base64!', 'QUJD*', '-_-_', 'QU JD', 'QUJ=D', '====', 'QUJDRA=A']) {
      expect(await read(`{"v":1,"files":{"gerichte.csv":"${value}"}}`), value).toEqual(MALFORMED);
    }
  });

  // Im Alphabet und richtig aufgefüllt, aber mit gesetzten Füllbits: Node dekodierte still dieselben Bytes wie zu
  // `QQ==` und `QUI=`; zwei Schreibweisen für eine Datei hieße, dass die Zeile unterwegs verändert sein kann.
  it('refuses Base64 whose padding bits are not zero', async () => {
    for (const value of ['QR==', 'QUJ=', 'QUJDRB==', 'QUJDREF=']) {
      expect(await read(`{"v":1,"files":{"gerichte.csv":"${value}"}}`), value).toEqual(MALFORMED);
    }
  });

  it('refuses anything that is not ASCII, also a byte order mark inside the line', async () => {
    const line = lineOf({ 'gerichte.csv': CONTENT['gerichte.csv'] });
    expect(await read(`{"v":1,"files":{"gerichte.csv":"QUJD"},"ä":1}`)).toEqual(MALFORMED);
    expect(await read(`{"v":1,"files":{"gerichte.csv":"QUJDü"}}`)).toEqual(MALFORMED);
    expect(
      await read(line.slice(0, 10), new Uint8Array([0xef, 0xbb, 0xbf]), line.slice(10)),
    ).toEqual(MALFORMED);
    expect(await read(line.slice(0, 10), new Uint8Array([0xff]), line.slice(10))).toEqual(
      MALFORMED,
    );
  });

  it('never carries anything of the stream in its result', async () => {
    const marker = 'Geheimmarke7e57';
    for (const text of [
      marker,
      `{"v":1,"files":{"${marker}.csv":"${base64('a')}"}}`,
      `{"v":"${marker}","files":{}}`,
      `{"v":1,"files":{"gerichte.csv":"${marker}!"}}`,
      `{"v":1,"files":"${marker}"}`,
    ]) {
      const result = await read(text, '\n');
      expect(result.kind, text).toBe('invalid');
      expect(JSON.stringify(result)).not.toContain(marker);
      expect(Object.keys(result).sort()).toEqual(['kind', 'problem']);
    }
  });
});

// Über ssh ist stdin im Container nie ein Terminal; fehlt die Leitung, käme nie ein Byte. Deshalb steht vor dem Lesen
// ein Hinweis auf stderr, und bis zum ersten Byte gilt ein Zeitlimit. Die Uhr ist ein Port: Der Test löst sie aus.
describe('readCustomerFolderStream — waiting for the line', () => {
  interface Timer {
    readonly ms: number;
    readonly fire: () => void;
    stopped: boolean;
  }

  function manualWait(): { wait: StdinWait; notices: string[]; timers: Timer[] } {
    const notices: string[] = [];
    const timers: Timer[] = [];
    return {
      notices,
      timers,
      wait: {
        notice: (text) => {
          notices.push(text);
        },
        startTimer: (ms, onTimeout) => {
          const timer: Timer = { ms, fire: onTimeout, stopped: false };
          timers.push(timer);
          return () => {
            timer.stopped = true;
          };
        },
      },
    };
  }

  // Liefert nie ein Byte, wie stdin ohne Leitung.
  function silent(): AsyncIterable<Uint8Array> {
    return {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
      }),
    };
  }

  it('says before reading that it waits for the line of onboard:pack', async () => {
    const { wait, notices } = manualWait();
    const result = readCustomerFolderStream(
      chunks([lineOf({ 'gerichte.csv': CONTENT['gerichte.csv'] })]),
      wait,
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/wartet auf die Zeile von .*onboard:pack/i);
    expect(bytesIn(await result, 'gerichte.csv')).toEqual([...bytesOf(CONTENT['gerichte.csv'])]);
  });

  it('gives up after 30 seconds without a first byte and carries nothing', async () => {
    const { wait, timers } = manualWait();
    const result = readCustomerFolderStream(silent(), wait);
    expect(timers.map((timer) => timer.ms)).toEqual([30_000]);
    expect(FIRST_BYTE_TIMEOUT_MS).toBe(30_000);
    timers[0]?.fire();
    expect(await result).toEqual({ kind: 'invalid', problem: 'no_input' });
  });

  // Das offene Lesen kann nie zu Ende kommen; die Quelle wird trotzdem geschlossen, auch wenn ihr Schließen hängt.
  it('closes the source after the time limit, without waiting for it to close', async () => {
    const { wait, timers } = manualWait();
    let closed = 0;
    const source: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
        return: () => {
          closed += 1;
          return new Promise<IteratorResult<Uint8Array>>(() => undefined);
        },
      }),
    };
    const result = readCustomerFolderStream(source, wait);
    timers[0]?.fire();
    expect(await result).toEqual({ kind: 'invalid', problem: 'no_input' });
    expect(closed).toBe(1);
  });

  it('stays at no_input after the time limit when closing the source rejects or throws at once', async () => {
    const closings: Record<string, () => Promise<IteratorResult<Uint8Array>>> = {
      throws: () => {
        throw new Error('close failed');
      },
      rejects: () => Promise.reject(new Error('close failed')),
    };
    for (const [label, close] of Object.entries(closings)) {
      const { wait, timers } = manualWait();
      let closed = 0;
      const source: AsyncIterable<Uint8Array> = {
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
          return: () => {
            closed += 1;
            return close();
          },
        }),
      };
      const result = readCustomerFolderStream(source, wait);
      timers[0]?.fire();
      expect(await result, label).toEqual({ kind: 'invalid', problem: 'no_input' });
      expect(closed, label).toBe(1);
    }
  });

  it('keeps no time limit once the first byte is there', async () => {
    const { wait, timers } = manualWait();
    const line = lineOf({ 'gerichte.csv': CONTENT['gerichte.csv'] });
    async function* slow(): AsyncGenerator<Uint8Array> {
      yield bytesOf(line.slice(0, 5));
      // Liefe das Zeitlimit noch, endete der Lauf hier.
      timers[0]?.fire();
      yield bytesOf(line.slice(5));
    }
    const result = await readCustomerFolderStream(slow(), wait);
    expect(bytesIn(result, 'gerichte.csv')).toEqual([...bytesOf(CONTENT['gerichte.csv'])]);
    expect(timers[0]?.stopped).toBe(true);
  });

  it('stops the time limit also when the stream is empty or breaks off', async () => {
    for (const source of [
      chunks([]),
      (async function* broken(): AsyncGenerator<Uint8Array> {
        yield bytesOf('{"v":1');
        throw new Error('ECONNRESET');
      })(),
    ]) {
      const { wait, timers } = manualWait();
      await readCustomerFolderStream(source, wait);
      expect(timers.every((timer) => timer.stopped)).toBe(true);
    }
  });

  it('reports a stream that breaks off as read_failed, before and after the first byte, without its content', async () => {
    const marker = 'Geheimmarke7e57';
    async function* failsAtOnce(): AsyncGenerator<Uint8Array> {
      yield* [];
      throw new Error(marker);
    }
    async function* failsLater(): AsyncGenerator<Uint8Array> {
      yield bytesOf(`{"v":1,"files":{"${marker}`);
      throw Object.assign(new Error(marker), { code: 'ECONNRESET' });
    }
    for (const source of [failsAtOnce(), failsLater()]) {
      const result = await readCustomerFolderStream(source, NO_WAIT);
      expect(result).toEqual({ kind: 'invalid', problem: 'read_failed' });
      expect(JSON.stringify(result)).not.toContain(marker);
    }
  });
});
