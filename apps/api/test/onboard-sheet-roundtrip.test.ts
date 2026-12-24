import { describe, expect, it } from 'vitest';
import {
  planDeliveryZonesImport,
  planMenuImport,
  planOpeningHoursImport,
  planTenantImport,
} from '@fluvo/core';
import { readImportCsv } from '@fluvo/schemas';
import {
  convertWorkbook,
  DATA_SHEETS,
  filledWorkbook,
  SAMPLE_RESTAURANT,
  type ConvertedFile,
} from '@fluvo/tool-onboard-sheet';

// Erfassungsvorlage → Umwandler → Prüfregeln von `pnpm onboard`: Der erfundene Probe-Imbiss, wie er in der Vorlage
// steht, besteht den Probelauf ohne einen Fehler. Ändert sich ein Importformat, ohne dass die Vorlage folgt, fällt es
// hier auf.

function bytes(files: readonly ConvertedFile[], name: string): Uint8Array | undefined {
  return files.find((f) => f.file === name)?.bytes;
}

describe('the filled template passes the dry run of onboard', () => {
  const converted = convertWorkbook(filledWorkbook(SAMPLE_RESTAURANT));
  if (!converted.ok) throw new Error(`Umwandeln gescheitert: ${JSON.stringify(converted.issues)}`);
  const files = converted.files;

  it('has valid master data', () => {
    const tenant = planTenantImport(bytes(files, 'restaurant.csv'));
    expect(tenant.ok).toBe(true);
  });

  it('has a menu without errors', () => {
    const menuFiles = Object.fromEntries(
      (['kategorien.csv', 'gerichte.csv', 'extras.csv', 'pflichtauswahl.csv'] as const).flatMap(
        (name) => {
          const content = bytes(files, name);
          return content === undefined ? [] : [[name, content] as const];
        },
      ),
    );
    const menu = planMenuImport(menuFiles);
    expect(menu.ok ? [] : menu.errors).toEqual([]);
  });

  it('has delivery zones and opening hours without errors', () => {
    const tenant = planTenantImport(bytes(files, 'restaurant.csv'));
    if (!tenant.ok) throw new Error('Stammdaten ungültig');
    const zones = planDeliveryZonesImport(bytes(files, 'lieferzonen.csv'), tenant.input);
    const hours = planOpeningHoursImport(bytes(files, 'oeffnungszeiten.csv'), tenant.input);
    expect(zones.ok ? [] : zones.errors).toEqual([]);
    expect(hours.ok ? [] : hours.errors).toEqual([]);
    expect(zones.ok && zones.plan?.zones.length).toBe(3);
  });
});

// Der Umwandler darf nur ablehnen, was auch der Probelauf ablehnt, sonst käme ein gültiger Kunde nicht durch. Darum
// geht jede Pflichtangabe, die er verlangt, hier am Umwandler vorbei und muss am Probelauf scheitern.
describe('what the converter refuses as mandatory, the dry run refuses too', () => {
  const converted = convertWorkbook(filledWorkbook(SAMPLE_RESTAURANT));
  if (!converted.ok) throw new Error('Umwandeln gescheitert');
  const sample = converted.files;

  // Die umgewandelten Dateien, in einer davon eine Zelle der ersten Datenzeile ausgetauscht.
  function withValue(
    file: string,
    column: string,
    value: string,
    files: readonly ConvertedFile[] = sample,
  ): readonly ConvertedFile[] {
    return files.map((f) => {
      if (f.file !== file) return f;
      const read = readImportCsv(f.bytes);
      if (!read.ok) throw new Error('Testaufbau: Datei nicht lesbar');
      const [header, ...rows] = read.records.map((r) => r.cells);
      const index = header?.indexOf(column) ?? -1;
      if (header === undefined || index === -1) throw new Error('Testaufbau: Spalte fehlt');
      const changed = rows.map((r, i) =>
        i === 0 ? r.map((c, j) => (j === index ? value : c)) : r,
      );
      const lines = [header, ...changed].map((r) =>
        r.map((c) => `"${c.replaceAll('"', '""')}"`).join(';'),
      );
      return { ...f, bytes: new TextEncoder().encode(lines.join('\r\n')) };
    });
  }

  // Was der Probelauf an der ersten Datenzeile (Zeile 2) beanstandet, als „Datei Spalte“.
  function refused(files: readonly ConvertedFile[]): readonly string[] {
    const tenant = planTenantImport(bytes(files, 'restaurant.csv'));
    const context = tenant.ok ? tenant : planTenantImport(bytes(sample, 'restaurant.csv'));
    if (!context.ok) throw new Error('Testaufbau: Stammdaten ungültig');
    const menu = planMenuImport(
      Object.fromEntries(
        (['kategorien.csv', 'gerichte.csv', 'extras.csv', 'pflichtauswahl.csv'] as const).flatMap(
          (name) => {
            const content = bytes(files, name);
            return content === undefined ? [] : [[name, content] as const];
          },
        ),
      ),
    );
    const zones = planDeliveryZonesImport(bytes(files, 'lieferzonen.csv'), context.input);
    const hours = planOpeningHoursImport(bytes(files, 'oeffnungszeiten.csv'), context.input);
    return [tenant, menu, zones, hours].flatMap((plan) =>
      plan.ok
        ? []
        : plan.errors.filter((e) => e.row === 2).map((e) => `${e.sheet} ${String(e.column)}`),
    );
  }

  it('passes when nothing but the quoting of the file changed', () => {
    expect(refused(withValue('restaurant.csv', 'Hinweis', ''))).toEqual([]);
    expect(refused(withValue('gerichte.csv', 'Hinweis', ''))).toEqual([]);
  });

  it.each(DATA_SHEETS.flatMap((s) => s.neverBlank.map((column) => [s.file, column] as const)))(
    'refuses %s with an empty %s',
    (file, column) => {
      expect(refused(withValue(file, column, ''))).toContain(`${file} ${column}`);
    },
  );

  it('refuses a dish without any price', () => {
    const prices = DATA_SHEETS.find((s) => s.file === 'gerichte.csv')?.prices ?? [];
    const files = prices.reduce((f, column) => withValue('gerichte.csv', column, '', f), sample);
    expect(prices).toHaveLength(4);
    expect(refused(files)).toContain('gerichte.csv Preis Größe 1');
  });

  it.each([
    ['Durchstellnummer', 'Handy der Schichtleitung'],
    ['Durchstellnummer', '0900 23125 119'],
    ['Durchstellnummer', '(030) 23125-118'],
    ['Name', 'x'.repeat(121)],
    ['Zeitzone', 'CET'],
    ['Tagesgrenze', '02:30'],
  ])('refuses master data with a wrong %s: %s', (column, value) => {
    expect(refused(withValue('restaurant.csv', column, value))).toContain(
      `restaurant.csv ${column}`,
    );
  });
});
