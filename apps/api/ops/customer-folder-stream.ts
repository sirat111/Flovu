import { z } from 'zod';
import { MAX_IMPORT_CSV_BYTES } from '@fluvo/schemas';
import {
  CUSTOMER_FILES,
  type CustomerFile,
  type CustomerFileName,
} from './read-customer-folder.js';

// Liest den Kunden-Ordner von `onboard --stdin` aus einer einzigen Textzeile, die `pnpm onboard:pack` auf dem
// Rechner des Betreibers erzeugt (im Betreiber-Container gibt es kein pnpm; dort wird `apps/api/ops/onboard.ts --stdin`
// über node gestartet, Aufruf siehe docs/entwicklung.md): `{"v":1,"files":{"<name>":"<base64>", …}}`, nur ASCII. So kommt der Ordner in den
// Betreiber-Container, ohne dass dort je eine Datei liegt (ADR 0057). Ergebnis ist derselbe Ordner, den
// `readCustomerFolder` von der Platte liefert; was in den Dateien steht, prüft erst der Plan.

// Fünf Dateien an der Grenze, Base64-kodiert, dazu Platz für Hülle, Zeilenende und Byte-Order-Mark.
export const MAX_CUSTOMER_STREAM_BYTES = 5 * Math.ceil(MAX_IMPORT_CSV_BYTES / 3) * 4 + 1024;

// Warum der Strom nicht taugt, nie was darin stand. `no_input`: Bis zum Zeitlimit kam kein Byte, meist fehlt die
// Leitung. `read_failed`: stdin brach beim Lesen ab, etwa weil die Verbindung riss.
export type CustomerStreamProblem =
  'empty' | 'no_input' | 'read_failed' | 'too_large' | 'malformed';

export type CustomerStream =
  | { readonly kind: 'ok'; readonly files: Readonly<Record<CustomerFileName, CustomerFile>> }
  | { readonly kind: 'invalid'; readonly problem: CustomerStreamProblem };

// Über ssh ist stdin im Container nie ein Terminal; ohne Leitung käme nie ein Byte, und der Lauf wartete stumm.
export interface StdinWait {
  // Eine Zeile für den Betreiber, bevor gelesen wird.
  notice(text: string): void;
  // Ruft `onTimeout` nach `ms` auf; die zurückgegebene Funktion hält das Zeitlimit an.
  startTimer(ms: number, onTimeout: () => void): () => void;
}

// Bis zum ersten Byte; danach gilt kein Zeitlimit mehr, auch ein langsamer Strom darf zu Ende laufen.
export const FIRST_BYTE_TIMEOUT_MS = 30_000;

export const STDIN_WAITING_NOTICE =
  'onboard --stdin wartet auf die Zeile von „pnpm --silent onboard:pack“ (höchstens 30 s bis zum ersten Byte) …';

// Schreibt der Packer eine andere Fassung, soll der Leser ablehnen statt raten.
export const CUSTOMER_STREAM_VERSION = 1;

// Base64 mit Standard-Alphabet und Auffüllung, die Füllbits null. Node dekodiert sonst nachsichtig (überliest
// Fremdzeichen, nimmt das URL-Alphabet, Auffüllung mitten im Text, gesetzte Füllbits); eine verstümmelte Zeile ergäbe
// still eine andere Datei. Vor `==` trägt das letzte Zeichen nur zwei Bits, vor `=` nur vier.
//
// Das Muster hat bewusst keine wiederholte Gruppe: Ein Wert darf fast den ganzen Strom füllen, und eine Gruppe je
// vier Zeichen liefe ab einigen MB in einen Überlauf des Aufrufstapels. Eine einzelne Zeichenklasse prüft die
// Maschine ohne Stapel; Länge und Füllbits werden von Hand geprüft.
const BASE64_CHARS = /^[A-Za-z0-9+/]*={0,2}$/;
const BEFORE_TWO_PADS = 'AQgw';
const BEFORE_ONE_PAD = 'AEIMQUYcgkosw048';

function isStrictBase64(value: string): boolean {
  if (value.length % 4 !== 0 || !BASE64_CHARS.test(value)) return false;
  if (value.endsWith('==')) return BEFORE_TWO_PADS.includes(value.charAt(value.length - 3));
  if (value.endsWith('=')) return BEFORE_ONE_PAD.includes(value.charAt(value.length - 2));
  return true;
}

// Die Hülle der Zeile, wie der Packer sie schreibt, geprüft vor `JSON.parse`: `v` und `files` in beliebiger
// Reihenfolge, darin höchstens fünf Einträge, Namen ohne Escapes, Werte nur aus dem Base64-Alphabet, kein Leerraum.
// So kommt eine Zeile mit Millionen von Schlüsseln oder verschachtelten Listen nie bis zum Parser, der dafür Hunderte
// MB bräuchte; die Prüfung selbst liest den Text nur einmal durch. Unbegrenzt wiederholt werden darin nur einzelne
// Zeichenklassen, nie Gruppen: So hält sie auch einen Namen oder Wert, der den ganzen Strom füllt, ohne Stapelüberlauf.
const ENTRY = String.raw`"[^"\\]*":"[A-Za-z0-9+/=]*"`;
const FILES = String.raw`\{(?:${ENTRY}(?:,${ENTRY}){0,4})?\}`;
const VERSION = '[0-9]{1,3}';
const ENVELOPE = new RegExp(
  String.raw`^\{(?:"v":${VERSION},"files":${FILES}|"files":${FILES},"v":${VERSION})\}$`,
);

// Jeder Eintrag in `files` enthält genau einmal `":"` (Namen und Werte haben kein `"`), `v` und `files` nie. Weniger
// Schlüssel nach `JSON.parse` als Einträge im Text heißt: Ein Name stand doppelt, und `JSON.parse` behielt still den
// letzten Inhalt.
function entriesInText(text: string): number {
  let count = 0;
  for (let at = text.indexOf('":"'); at !== -1; at = text.indexOf('":"', at + 3)) count += 1;
  return count;
}

// Feste Namen statt eines beliebigen Verzeichnisses: Ein Pfad, `__proto__` oder ein anders geschriebener Name kommt so
// nie durch, und das Ergebnis wird nur aus diesen Namen gebaut.
const StreamLineSchema = z.strictObject({
  v: z.literal(CUSTOMER_STREAM_VERSION),
  files: z.strictObject(
    Object.fromEntries(CUSTOMER_FILES.map((name) => [name, z.string().optional()])),
  ),
});

const BOM = [0xef, 0xbb, 0xbf] as const;
const isEdgeSpace = (byte: number | undefined): boolean =>
  byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;

const INVALID = (problem: CustomerStreamProblem): CustomerStream => ({
  kind: 'invalid',
  problem,
});

// Schließt die Quelle, ohne darauf zu warten: Auch das Schließen kann hängen, ablehnen oder sofort werfen. Das
// Ergebnis steht dann schon fest, ein Fehler dabei ändert nichts mehr daran.
function closeWithoutWaiting(source: AsyncIterator<Uint8Array>): void {
  try {
    source.return?.().catch(() => undefined);
  } catch {
    // Synchron geworfen: wie eine Ablehnung, ohne Folgen für das Ergebnis.
  }
}

// Liest höchstens bis zur Grenze; darüber sofort aufhören, damit eine endlose Quelle nie zu Ende gelesen wird. Bis
// zum ersten Byte läuft das Zeitlimit mit.
async function readBounded(
  stdin: AsyncIterable<Uint8Array>,
  wait: StdinWait,
): Promise<Uint8Array | CustomerStreamProblem> {
  const source = stdin[Symbol.asyncIterator]();
  let stopTimer: () => void = () => undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    stopTimer = wait.startTimer(FIRST_BYTE_TIMEOUT_MS, () => {
      resolve('timeout');
    });
  });
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = total === 0 ? await Promise.race([source.next(), timeout]) : await source.next();
      if (next === 'timeout') {
        // Das offene Lesen kommt nie zu Ende.
        closeWithoutWaiting(source);
        return 'no_input';
      }
      if (next.done === true) break;
      total += next.value.byteLength;
      if (total > 0) stopTimer();
      if (total > MAX_CUSTOMER_STREAM_BYTES) {
        closeWithoutWaiting(source);
        return 'too_large';
      }
      parts.push(next.value);
    }
  } catch {
    // Der Fehler eines abgebrochenen Stroms kann Bytes der Zeile tragen; er bleibt hier.
    return 'read_failed';
  } finally {
    stopTimer();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

// Ohne Byte-Order-Mark und Leerraum am Rand: Windows PowerShell 5.1 fügt beides beim Weiterleiten hinzu.
function trimmed(bytes: Uint8Array): Uint8Array {
  let start = BOM.every((byte, index) => bytes[index] === byte) ? BOM.length : 0;
  let end = bytes.byteLength;
  while (start < end && isEdgeSpace(bytes[start])) start += 1;
  while (end > start && isEdgeSpace(bytes[end - 1])) end -= 1;
  return bytes.subarray(start, end);
}

// Nur druckbares ASCII: kein zweites Zeilenende, kein Byte-Order-Mark mitten in der Zeile, keine Umlaute.
const isPrintableAscii = (bytes: Uint8Array): boolean =>
  bytes.every((byte) => byte >= 0x20 && byte <= 0x7e);

function parseLine(text: string): z.infer<typeof StreamLineSchema> | undefined {
  if (!ENVELOPE.test(text)) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Der Fehlertext von JSON.parse zitiert die Zeile; er bleibt hier.
    return undefined;
  }
  const parsed = StreamLineSchema.safeParse(value);
  if (!parsed.success) return undefined;
  if (Object.keys(parsed.data.files).length !== entriesInText(text)) return undefined;
  const encoded = Object.values(parsed.data.files);
  return encoded.every((value) => value === undefined || isStrictBase64(value))
    ? parsed.data
    : undefined;
}

// Größe der Datei aus der Länge der Base64-Zeichenkette, ohne sie zu dekodieren.
const decodedLength = (encoded: string): number =>
  (encoded.length / 4) * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);

// Setzt strenges Base64 voraus (`parseLine`).
function fileOf(encoded: string | undefined): CustomerFile {
  if (encoded === undefined) return { kind: 'missing' };
  if (decodedLength(encoded) > MAX_IMPORT_CSV_BYTES) return { kind: 'too_large' };
  const buffer = Buffer.from(encoded, 'base64');
  return {
    kind: 'ok',
    bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
  };
}

export async function readCustomerFolderStream(
  stdin: AsyncIterable<Uint8Array>,
  wait: StdinWait,
): Promise<CustomerStream> {
  wait.notice(STDIN_WAITING_NOTICE);
  const read = await readBounded(stdin, wait);
  if (typeof read === 'string') return INVALID(read);
  const line = trimmed(read);
  if (line.byteLength === 0) return INVALID('empty');
  if (!isPrintableAscii(line)) return INVALID('malformed');

  const parsed = parseLine(new TextDecoder().decode(line));
  if (parsed === undefined) return INVALID('malformed');
  const { files } = parsed;
  return {
    kind: 'ok',
    files: {
      'restaurant.csv': fileOf(files['restaurant.csv']),
      'kategorien.csv': fileOf(files['kategorien.csv']),
      'gerichte.csv': fileOf(files['gerichte.csv']),
      'extras.csv': fileOf(files['extras.csv']),
      'pflichtauswahl.csv': fileOf(files['pflichtauswahl.csv']),
    },
  };
}
