import { describe, expect, it } from 'vitest';
import {
  planDeliveryZonesImport,
  planMenuImport,
  planOpeningHoursImport,
  planTenantImport,
} from '@fluvo/core';
import {
  convertWorkbook,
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
