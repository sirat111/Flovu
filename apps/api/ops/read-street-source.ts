import { open, stat } from 'node:fs/promises';

// Liest die Strassen-CSV von `pnpm streets:import`: aus einer Datei oder, bei `-`, von stdin. Auf dem Server kommt
// die Datei so per Pipe in den kurzlebigen Betreiber-Container und bleibt dort nicht liegen (ADR 0059).
//
// Gelesen wird hoechstens ein Byte ueber die Grenze bzw. ueber die gepruefte Dateigroesse, damit eine falsch
// gewaehlte oder endlose Quelle nie ganz in den Speicher kommt. Der Inhalt muss UTF-8 sein: Eine Datei in einer anderen Kodierung ergaebe verstuemmelte
// Strassennamen, die jede Pruefung bestehen. Ein Byte-Order-Mark am Anfang (Tabellenprogramme schreiben es) faellt
// weg. Es entsteht keine Meldung; der Pfad geht nie in ein Ergebnis.

export type StreetSource =
  | { readonly kind: 'ok'; readonly text: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'too_large' }
  // Kein Zugriff, oder unter dem Namen liegt keine gewoehnliche Datei.
  | { readonly kind: 'unreadable' }
  // Die Datei wuchs, waehrend sie gelesen wurde (wird sie gerade noch geschrieben?).
  | { readonly kind: 'changed' }
  | { readonly kind: 'not_utf8' };

export interface ReadStreetSourceOptions {
  readonly maxBytes: number;
  // Wird nur bei `-` gelesen.
  readonly stdin: AsyncIterable<Uint8Array>;
}

type Bytes =
  { readonly kind: 'ok'; readonly bytes: Uint8Array } | Exclude<StreetSource, { kind: 'ok' }>;

const isNotFound = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

// Liest bis zu `limit` Bytes; weniger nur am Dateiende.
async function readUpTo(path: string, limit: number): Promise<Uint8Array> {
  const handle = await open(path, 'r');
  try {
    const buffer = new Uint8Array(limit);
    let filled = 0;
    while (filled < limit) {
      const { bytesRead } = await handle.read(buffer, filled, limit - filled, null);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return buffer.subarray(0, filled);
  } finally {
    await handle.close();
  }
}

async function fromFile(path: string, maxBytes: number): Promise<Bytes> {
  let size: number;
  try {
    const info = await stat(path);
    if (!info.isFile()) return { kind: 'unreadable' };
    if (info.size > maxBytes) return { kind: 'too_large' };
    size = info.size;
  } catch (error) {
    return isNotFound(error) ? { kind: 'missing' } : { kind: 'unreadable' };
  }
  try {
    // Speicher nur fuer die Datei, nicht fuer die Grenze; das eine Byte mehr zeigt, dass sie seit dem Pruefen wuchs.
    const bytes = await readUpTo(path, Math.min(size, maxBytes) + 1);
    if (bytes.byteLength <= size) return { kind: 'ok', bytes };
    // Gewachsen: Gelesen ist dann nur ein Teil, und eine abgeschnittene letzte Zeile saehe gueltig aus.
    return bytes.byteLength > maxBytes ? { kind: 'too_large' } : { kind: 'changed' };
  } catch {
    // Zwischen Pruefen und Lesen verschwunden oder gesperrt: fuer den Betreiber dasselbe wie unlesbar.
    return { kind: 'unreadable' };
  }
}

async function fromStdin(stdin: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Bytes> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stdin) {
    total += chunk.byteLength;
    // Ueber der Grenze sofort aufhoeren: Eine endlose Quelle wird nie zu Ende gelesen.
    if (total > maxBytes) return { kind: 'too_large' };
    parts.push(chunk);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return { kind: 'ok', bytes };
}

export async function readStreetSource(
  file: string,
  options: ReadStreetSourceOptions,
): Promise<StreetSource> {
  const read =
    file === '-'
      ? await fromStdin(options.stdin, options.maxBytes)
      : await fromFile(file, options.maxBytes);
  if (read.kind !== 'ok') return read;
  try {
    // `fatal`: ungueltiges UTF-8 wirft, statt still Ersatzzeichen einzusetzen. Das BOM entfernt der Decoder.
    return { kind: 'ok', text: new TextDecoder('utf-8', { fatal: true }).decode(read.bytes) };
  } catch {
    return { kind: 'not_utf8' };
  }
}
