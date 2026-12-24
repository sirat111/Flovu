import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Die Oberflächen lesen jede Antwort des Servers über `readReply` (ADR 0025, Nachtrag zur Antwort-Seite). Ein Schema,
// das eine Oberfläche unmittelbar auf eine Antwort anwendet, lehnte ein Feld eines neueren Servers wieder ab. Deshalb
// steht hier jede Stelle, an der eine Oberfläche ein Schema selbst anwendet, mit dem, was sie prüft; eine neue Stelle
// macht den Test rot, bis sie über `readReply` liest oder hier begründet eingetragen ist.

const APPS = fileURLToPath(new URL('../../../apps', import.meta.url));

// Datei → Schemas, die sie selbst anwendet. Keine davon prüft eine Antwort des Servers.
const DIRECT_USES: Readonly<Record<string, readonly string[]>> = {
  // Eigene Anfragen, bevor sie hinausgehen.
  'web-staff/src/api/new-order.ts': [
    'CustomerSearchBodySchema',
    'MenuSearchBodySchema',
    'StreetSearchBodySchema',
  ],
  'web-operator/src/areas/customers/contract/form.ts': [
    'ContractDateSchema',
    'OperatorAppendContractBodySchema',
  ],
  'web-operator/src/areas/price-list/form-values.ts': [
    'CreatePriceListVersionBodySchema',
    'PriceListDateSchema',
  ],
  // Eingaben eines Menschen und Teile der Adresse.
  'web-staff/src/orders/order-url.ts': ['OrderIdSchema'],
  'web-staff/src/owner/CustomerRetention.tsx': ['RetentionMonthsSchema'],
  'web-staff/src/owner/use-customer-search.ts': ['OrderNumberLookupSchema'],
  'web-staff/src/today/day-search.ts': ['PhoneSuffixSchema'],
  'web-operator/src/areas/customers/contract/ContractForm.tsx': ['ContractStatusSchema'],
  'web-operator/src/areas/customers/contract/paths.ts': ['ContractVersionNoSchema'],
  'web-operator/src/areas/customers/contract/use-contract-form.ts': ['ContractDateSchema'],
  'web-operator/src/areas/price-list/DayPrices.tsx': ['PriceListDateSchema'],
  'web-operator/src/areas/price-list/VersionPage.tsx': ['StoredPriceListVersionSchema.shape.id'],
  // Ein einzelner Wert ohne Felder, der schon aus einer geprüften Antwort stammt.
  'web-staff/src/new-order/order-draft.ts': ['ComboChoiceErrorSchema'],
  'web-staff/src/new-order/ticket-combos.ts': ['ComboChoiceErrorSchema'],
  'web-staff/src/operator/use-operator-access.ts': ['OperatorReturnUrlSchema'],
  // Gespeichertes im Browser: von dieser Fassung selbst geschrieben, bleibt streng.
  'web-staff/src/outage/snapshot-store.ts': ['OutageSnapshotSchema'],
  'web-staff/src/theme.ts': ['ThemeChoiceSchema'],
};

// Dateien, die den Körper einer Antwort selbst zu JSON machen. Jede reicht ihn an `readReply` weiter.
const BODY_READERS: readonly string[] = [
  'web-operator/src/session/api.ts',
  'web-staff/src/api/http.ts',
  'web-staff/src/api/owner-hours.ts',
  'web-staff/src/api/owner-offers.ts',
  'web-staff/src/api/owner-zones.ts',
];

const SCHEMA_USE = /([A-Za-z_$][\w$.]*)\s*\.\s*(?:safeParse|parse|safeParseAsync|parseAsync)\s*\(/g;
const BODY_READ = /\.json\s*\(|\bJSON\s*\.\s*parse\s*\(/;
// Keine Schemas: eingebaute Umwandlungen.
const BUILT_IN = new Set(['JSON', 'Date', 'Number']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    const isSource =
      /\.tsx?$/.test(entry.name) && !/\.(test|test-support|d)\.tsx?$/.test(entry.name);
    return isSource ? [path] : [];
  });
}

interface SourceFile {
  readonly name: string;
  readonly text: string;
}

const FILES: readonly SourceFile[] = ['web-staff', 'web-operator'].flatMap((app) =>
  sourceFiles(join(APPS, app, 'src')).map((path) => ({
    name: relative(APPS, path).replaceAll('\\', '/'),
    text: readFileSync(path, 'utf8'),
  })),
);

function directUses(text: string): string[] {
  const receivers = [...text.matchAll(SCHEMA_USE)].map((match) => match[1] ?? '');
  return [...new Set(receivers.filter((receiver) => !BUILT_IN.has(receiver)))].sort();
}

describe('how the surface apps read replies of the server', () => {
  it('finds the source files of both apps', () => {
    expect(FILES.length).toBeGreaterThan(100);
    expect(FILES.some((file) => file.name === 'web-staff/src/api/http.ts')).toBe(true);
  });

  it('applies a schema directly only at the listed places', () => {
    const found = Object.fromEntries(
      FILES.map((file) => [file.name, directUses(file.text)] as const).filter(
        ([, uses]) => uses.length > 0,
      ),
    );
    expect(found).toEqual(
      Object.fromEntries(
        Object.entries(DIRECT_USES).map(([name, uses]) => [name, [...uses].sort()]),
      ),
    );
  });

  it('turns a reply body into JSON only at the listed places, and each of them reads it with readReply', () => {
    const readers = FILES.filter((file) => BODY_READ.test(file.text));
    expect(readers.map((file) => file.name).sort()).toEqual([...BODY_READERS].sort());
    const withoutReadReply = readers.filter((file) => !/\breadReply\s*\(/.test(file.text));
    expect(withoutReadReply.map((file) => file.name)).toEqual([]);
  });

  it('reads every reply of the operator transport with readReply', () => {
    const viaTransport = FILES.filter((file) => /\breply\??\.body\b/.test(file.text));
    expect(viaTransport.length).toBeGreaterThan(0);
    for (const file of viaTransport) {
      const reads = file.text.match(/\breply\??\.body\b/g) ?? [];
      const tolerant =
        file.text.match(/\breadReply\s*\(\s*[\w$.]+\s*,\s*reply\??\.body\s*\)/g) ?? [];
      expect([file.name, tolerant.length]).toEqual([file.name, reads.length]);
    }
  });
});
