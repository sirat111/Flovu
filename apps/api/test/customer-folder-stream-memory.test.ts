import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_IMPORT_CSV_BYTES } from '@fluvo/schemas';
import { MAX_CUSTOMER_STREAM_BYTES } from '../ops/customer-folder-stream.js';

// Der Betreiber-Container hat 512 MB. Ein Strom an der Obergrenze, der statt sieben Dateien Millionen von Schlüsseln
// oder verschachtelten Listen trägt, muss mit wenig Speicher abgelehnt werden: Erst ein vollständiges Einlesen als
// JSON brauchte dafür knapp 190 MB (Schlüssel) und fast 800 MB (Listen).
//
// Jeder Fall läuft in einem eigenen Kindprozess (`helpers/stream-memory-probe.ts`), der die Zeile unmittelbar als
// Byte-Puffer baut und den Höchststand des Arbeitsspeichers um das Lesen herum misst. So hängt kein Fall von einem
// anderen oder von der Reihenfolge ab, und kein vorher gelaufener Test hebt den Höchststand.

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

// Das Lesen selbst belegt den Strom zweimal (Bytes und Text, je knapp 20 MB); mit Hülle gemessen knapp 40 MB. Ohne
// Hüllen-Prüfung lag schon der sparsamere Fall bei knapp 190 MB.
const MAX_GROWTH_BYTES = 64 * 1024 * 1024;

const ProbeSchema = z.object({ length: z.number(), growth: z.number(), result: z.unknown() });

function probe(name: string): z.infer<typeof ProbeSchema> {
  const run = spawnSync(
    process.execPath,
    [
      '--expose-gc',
      '--import',
      './apps/api/demo/enable-ts.mjs',
      'apps/api/test/helpers/stream-memory-probe.ts',
      name,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  expect(run.status, run.stderr).toBe(0);
  return ProbeSchema.parse(JSON.parse(run.stdout));
}

describe('readCustomerFolderStream — memory on a hostile stream at the limit', () => {
  for (const name of ['many-keys', 'nested-lists']) {
    it(`refuses ${name.replace('-', ' ')} with little memory`, () => {
      const { length, growth, result } = probe(name);
      // Nur ein Strom nahe der Grenze beweist etwas.
      expect(length).toBeGreaterThan(MAX_CUSTOMER_STREAM_BYTES - 64);
      expect(length).toBeLessThanOrEqual(MAX_CUSTOMER_STREAM_BYTES);
      expect(result).toEqual({ kind: 'invalid', problem: 'malformed' });
      expect(growth).toBeLessThan(MAX_GROWTH_BYTES);
    }, 60_000);
  }

  // Mit Liefergebiet und Öffnungszeiten trägt die Zeile sieben Dateien; die Grenze wächst mit, und auch an ihr bleibt
  // das Ablehnen sparsam.
  it('refuses many keys and nested lists as large as seven files at the import limit with little memory', () => {
    const sevenFiles = 7 * Math.ceil(MAX_IMPORT_CSV_BYTES / 3) * 4;
    for (const name of ['many-keys', 'nested-lists']) {
      const { length, growth, result } = probe(name);
      expect(length, name).toBeGreaterThan(sevenFiles);
      expect(result, name).toEqual({ kind: 'invalid', problem: 'malformed' });
      expect(growth, name).toBeLessThan(MAX_GROWTH_BYTES);
    }
  }, 120_000);
});
