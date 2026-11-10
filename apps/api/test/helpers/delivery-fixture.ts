import { importStreets } from '@fluvo/db/maintenance';
import { buildStreetCsv, seedDeliveryZone, seedTenant, type DbClient } from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './auth-fixture.js';

// Liefergebiet für die Routen-Tests von Orten und Strassenvorschlaegen, dazu eine angemeldete
// Annahme. Eigene PLZ 9878x, damit die gemeinsame Straßenliste anderer Tests nichts verfälscht.
// Erfundene, erkennbar unechte Testdaten; keine Personendaten.

export const DELIVERY_WEST = 'Testort-West (erfunden)';
export const DELIVERY_VILLAGE = 'Testdorf (erfunden)';

export interface DeliveryFixture {
  readonly session: SessionFixture;
  readonly tenantId: string;
  // Die erste Zone; `zoneIds` in der Reihenfolge der Eingabe.
  readonly zoneId: string;
  readonly zoneIds: readonly string[];
}

// Eine Zone ist ein benannter Ortsteil mit genau einer PLZ (ADR 0053); ohne Namen heisst sie nach ihrer PLZ.
export interface FixtureZone {
  readonly postalCode: string;
  readonly name?: string;
}

// Straßen für alle Faelle; `postal` bestimmt, welches Restaurant sie vorschlagen darf.
export async function seedDeliveryStreets(migrator: DbClient): Promise<void> {
  await importStreets(
    migrator,
    buildStreetCsv([
      {
        street: 'Lindenweg (erfunden)',
        city: 'Testort (erfunden)',
        district: DELIVERY_WEST,
        postalCode: '98781',
      },
      {
        street: 'Lindenweg (erfunden)',
        city: 'Testdorf (erfunden)',
        district: null,
        postalCode: '98782',
      },
      {
        street: 'Lindenweg (erfunden)',
        city: 'Fremdort (erfunden)',
        district: null,
        postalCode: '98789',
      },
    ]),
  );
}

export async function seedDeliveryFixture(
  migrator: DbClient,
  label: string,
  zones: readonly FixtureZone[] = [
    { postalCode: '98781', name: DELIVERY_WEST },
    { postalCode: '98782', name: DELIVERY_VILLAGE },
  ],
): Promise<DeliveryFixture> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  const zoneIds: string[] = [];
  for (const zone of zones) {
    zoneIds.push(
      await seedDeliveryZone(migrator, tenant.id, {
        name: zone.name ?? `Zone ${zone.postalCode} (erfunden)`,
        postalCode: zone.postalCode,
      }),
    );
  }
  const [zoneId] = zoneIds;
  if (zoneId === undefined) throw new Error('seedDeliveryFixture: mindestens eine Zone');
  const session = await seedSignedInSession(migrator, { role: 'annahme', tenant });
  return { session, tenantId: tenant.id, zoneId, zoneIds };
}
