import { crc32, inflateRawSync } from 'node:zlib';

// Lesen und Schreiben von ZIP-Archiven mit den Bordmitteln von Node, ohne fremde Bibliothek. Eine .xlsx ist ein ZIP
// voller XML-Dateien. Gelesen wird nur, was Excel und andere Tabellenprogramme schreiben: Einträge unkomprimiert
// (Methode 0) oder mit Deflate (Methode 8), ohne Verschlüsselung, ohne ZIP64.
// Grenzen gegen Archive, die sich beim Entpacken vervielfachen; jede Prüfsumme wird nachgerechnet.

export interface ZipLimits {
  readonly maxEntries: number;
  // Höchstgröße eines entpackten Eintrags.
  readonly maxEntryBytes: number;
  // Höchstgröße aller entpackten Einträge zusammen.
  readonly maxTotalBytes: number;
}

export type ZipReadError = 'not_zip' | 'encrypted' | 'unsupported' | 'damaged' | 'too_large';

export type ZipReadResult =
  | { readonly ok: true; readonly entries: ReadonlyMap<string, Uint8Array> }
  | { readonly ok: false; readonly error: ZipReadError };

export interface ZipFile {
  readonly name: string;
  readonly data: Uint8Array;
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const END_MIN_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8 = 0x0800;

class ZipFailure extends Error {
  readonly reason: ZipReadError;

  constructor(reason: ZipReadError) {
    super(reason);
    this.reason = reason;
  }
}

function fail(reason: ZipReadError): never {
  throw new ZipFailure(reason);
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function findEndOfCentral(bytes: Uint8Array, data: DataView): number {
  const lowest = Math.max(0, bytes.byteLength - END_MIN_BYTES - MAX_COMMENT_BYTES);
  for (let at = bytes.byteLength - END_MIN_BYTES; at >= lowest; at--) {
    if (data.getUint32(at, true) === END_OF_CENTRAL) return at;
  }
  return fail('not_zip');
}

// Ein Name darf das Archiv nicht verlassen und keinen Laufwerksbuchstaben tragen. Gelesen wird zwar nur nach festen
// Namen, aber ein solcher Name zeigt, dass das Archiv nicht von einem Tabellenprogramm stammt.
function checkedName(raw: Uint8Array): string {
  const name = new TextDecoder('utf-8', { fatal: false }).decode(raw);
  if (
    name === '' ||
    name.includes('\u0000') ||
    name.includes('\\') ||
    name.startsWith('/') ||
    /^[A-Za-z]:/.test(name) ||
    name.split('/').some((part) => part === '..')
  ) {
    fail('damaged');
  }
  return name;
}

function inflate(packed: Uint8Array, expected: number, limits: ZipLimits): Uint8Array {
  try {
    // Höchstens ein Byte über die angegebene Größe: Lügt das Verzeichnis, fällt es unten am Vergleich auf, ohne dass
    // ein vervielfachter Inhalt je ganz im Speicher landet.
    return new Uint8Array(
      inflateRawSync(packed, { maxOutputLength: Math.min(expected, limits.maxEntryBytes) + 1 }),
    );
  } catch (error) {
    if (error instanceof RangeError) return fail('too_large');
    if (error instanceof Error && 'code' in error) return fail('damaged');
    throw error;
  }
}

interface CentralEntry {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly packedSize: number;
  readonly size: number;
  readonly localAt: number;
  // Beginn des nächsten Eintrags im Verzeichnis.
  readonly next: number;
}

function centralEntry(bytes: Uint8Array, data: DataView, at: number, end: number): CentralEntry {
  if (at + 46 > end || data.getUint32(at, true) !== CENTRAL_HEADER) fail('damaged');
  const nameLength = data.getUint16(at + 28, true);
  if (at + 46 + nameLength > end) fail('damaged');
  return {
    name: checkedName(bytes.subarray(at + 46, at + 46 + nameLength)),
    flags: data.getUint16(at + 8, true),
    method: data.getUint16(at + 10, true),
    crc: data.getUint32(at + 16, true),
    packedSize: data.getUint32(at + 20, true),
    size: data.getUint32(at + 24, true),
    localAt: data.getUint32(at + 42, true),
    next: at + 46 + nameLength + data.getUint16(at + 30, true) + data.getUint16(at + 32, true),
  };
}

function checkEntry(entry: CentralEntry, limits: ZipLimits): void {
  if ((entry.flags & FLAG_ENCRYPTED) !== 0) fail('encrypted');
  if (entry.packedSize === 0xffffffff || entry.size === 0xffffffff) fail('unsupported');
  if (entry.method !== 0 && entry.method !== 8) fail('unsupported');
  if (entry.size > limits.maxEntryBytes) fail('too_large');
}

// Inhalt eines Eintrags über seinen lokalen Kopf; geprüft auf Größe und Prüfsumme.
function entryContent(
  bytes: Uint8Array,
  data: DataView,
  entry: CentralEntry,
  centralStart: number,
  limits: ZipLimits,
): Uint8Array {
  const { localAt, packedSize, size } = entry;
  if (localAt + 30 > bytes.byteLength || data.getUint32(localAt, true) !== LOCAL_HEADER)
    fail('damaged');
  const start =
    localAt + 30 + data.getUint16(localAt + 26, true) + data.getUint16(localAt + 28, true);
  if (start + packedSize > centralStart) fail('damaged');
  const packed = bytes.subarray(start, start + packedSize);
  const content = entry.method === 0 ? packed.slice() : inflate(packed, size, limits);
  if (content.byteLength !== size) fail(content.byteLength > size ? 'too_large' : 'damaged');
  if (crc32(content) !== entry.crc) fail('damaged');
  return content;
}

function readEntries(bytes: Uint8Array, limits: ZipLimits): Map<string, Uint8Array> {
  if (bytes.byteLength < END_MIN_BYTES) fail('not_zip');
  const data = view(bytes);
  const end = findEndOfCentral(bytes, data);
  const count = data.getUint16(end + 10, true);
  const centralSize = data.getUint32(end + 12, true);
  const centralStart = data.getUint32(end + 16, true);
  if (count === 0xffff || centralStart === 0xffffffff) fail('unsupported');
  if (count > limits.maxEntries) fail('too_large');
  if (centralStart + centralSize > end) fail('damaged');

  const entries = new Map<string, Uint8Array>();
  let total = 0;
  let at = centralStart;
  for (let i = 0; i < count; i++) {
    const entry = centralEntry(bytes, data, at, end);
    at = entry.next;
    checkEntry(entry, limits);
    total += entry.size;
    if (total > limits.maxTotalBytes) fail('too_large');
    if (entries.has(entry.name)) fail('damaged');
    const content = entryContent(bytes, data, entry, centralStart, limits);
    // Verzeichnis-Einträge tragen keinen Inhalt.
    if (!entry.name.endsWith('/')) entries.set(entry.name, content);
  }
  return entries;
}

export function readZip(bytes: Uint8Array, limits: ZipLimits): ZipReadResult {
  try {
    return { ok: true, entries: readEntries(bytes, limits) };
  } catch (error) {
    if (error instanceof ZipFailure) return { ok: false, error: error.reason };
    // Ein Lesezugriff hinter das Ende (RangeError aus DataView) heißt: Das Archiv ist abgeschnitten.
    if (error instanceof RangeError) return { ok: false, error: 'damaged' };
    throw error;
  }
}

// Feste Zeit für jeden Eintrag (1. Januar 2026, 00:00, DOS-Format): Dieselben Dateien ergeben dieselben Bytes, damit
// ein Test die Vorlage im Repo mit dem Erzeugten vergleichen kann.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

// Schreibt unkomprimiert (Methode 0). Die Vorlage ist klein; Excel liest das und komprimiert beim Speichern selbst.
export function writeZip(files: readonly ZipFile[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const crc = crc32(file.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LOCAL_HEADER, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, FLAG_UTF8, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, file.data.byteLength, true);
    local.setUint32(22, file.data.byteLength, true);
    local.setUint16(26, name.byteLength, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, file.data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, CENTRAL_HEADER, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, FLAG_UTF8, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, DOS_TIME, true);
    entry.setUint16(14, DOS_DATE, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, file.data.byteLength, true);
    entry.setUint32(24, file.data.byteLength, true);
    entry.setUint16(28, name.byteLength, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.byteLength + file.data.byteLength;
  }
  const centralSize = central.reduce((n, part) => n + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(END_MIN_BYTES));
  end.setUint32(0, END_OF_CENTRAL, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return concat([...parts, ...central, new Uint8Array(end.buffer)]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
