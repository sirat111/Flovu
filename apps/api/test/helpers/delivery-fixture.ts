import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './auth-fixture.js';

// Liefergebiet für die Routen-Tests von Orten und Strassenvorschlaegen, dazu eine angemeldete
// Annahme. Eigene PLZ 9878x, damit die gemeinsame Straßenliste anderer Tests nichts verfälscht.
// Erfundene, erkennbar unechte Testdaten; keine Personendaten.

export const DELIVERY_WEST = 'Testort-West (erfunden)';

export interface DeliveryFixture {
  readonly session: SessionFixture;
  readonly tenantId: string;
  readonly zoneId: string;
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
  postalCodes: readonly { readonly postalCode: string; readonly district?: string }[] = [
    { postalCode: '98781', district: DELIVERY_WEST },
    { postalCode: '98782' },
  ],
): Promise<DeliveryFixture> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  const zoneId = await seedDeliveryZone(migrator, tenant.id, { name: 'Zone (erfunden)' });
  for (const area of postalCodes) {
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, {
      postalCode: area.postalCode,
      district: area.district ?? null,
    });
  }
  const session = await seedSignedInSession(migrator, { role: 'annahme', tenant });
  return { session, tenantId: tenant.id, zoneId };
}
