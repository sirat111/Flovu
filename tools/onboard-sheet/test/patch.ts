import { readZip, writeZip } from '../src/zip.js';

// Ändert einen Teil einer fertigen .xlsx, um zu zeigen, wie der Leser auf Dinge reagiert, die der eigene Schreiber nie
// erzeugt, Excel aber schon (ausgeblendete Blätter, verbundene Zellen).
export function patchPart(
  bytes: Uint8Array,
  path: string,
  change: (xml: string) => string,
): Uint8Array {
  const zip = readZip(bytes, {
    maxEntries: 100,
    maxEntryBytes: 8 * 1024 * 1024,
    maxTotalBytes: 16 * 1024 * 1024,
  });
  if (!zip.ok) throw new Error('Testaufbau: kein ZIP');
  const part = zip.entries.get(path);
  if (part === undefined) throw new Error('Testaufbau: Teil fehlt');
  const changed = new TextEncoder().encode(change(new TextDecoder().decode(part)));
  return writeZip(
    [...zip.entries].map(([name, data]) => ({ name, data: name === path ? changed : data })),
  );
}
