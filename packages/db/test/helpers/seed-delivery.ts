import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { runAsTenant } from './db-clients.js';

// Test-Seeds fuer die Liefergebiets- und Oeffnungszeiten-Stammdaten als
// Eigentuemer-Rolle (`fluvo_migrator`) unter gesetztem Tenant-Kontext (`runAsTenant` → set_config),
// so dass RLS aktiv bleibt (FORCE gilt auch fuer den Eigentuemer). `createOrder` selbst schreibt die
// Bestell-Zeilen; dieser Helper legt nur die Stammdaten an, gegen die der Liefer-Zweig prueft.
// Erfundene, erkennbar unechte Testdaten; keine Personendaten.

// Eine Zone ist ein benannter Ortsteil mit genau einer PLZ (ADR 0053). Ohne `postalCode` entsteht eine Zone ohne
// PLZ wie ein Altbestand aus Migration 0028: Sie wird nicht angeboten und trifft keine Adresse.
export async function seedDeliveryZone(
  migrator: Client,
  tenantId: string,
  overrides: {
    readonly id?: string;
    readonly name?: string;
    readonly postalCode?: string | null;
    // `null` bedeutet „Wert fehlt" (unvollstaendige Zone, FA-17 1a); `undefined` nimmt den Standard.
    readonly deliveryTimeMinutes?: number | null;
    readonly deliveryFeeCents?: number | null;
    readonly minOrderCents?: number | null;
  } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into delivery_zones
         (id, tenant_id, name, postal_code, delivery_time_minutes, delivery_fee_cents, min_order_cents)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        id,
        tenantId,
        // Der Name ist je Restaurant eindeutig (Migration 0028); ohne Angabe deshalb mit der ID.
        overrides.name ?? `Testviertel ${id.slice(0, 8)} (erfunden)`,
        overrides.postalCode ?? null,
        overrides.deliveryTimeMinutes === undefined ? 30 : overrides.deliveryTimeMinutes,
        overrides.deliveryFeeCents === undefined ? 250 : overrides.deliveryFeeCents,
        overrides.minOrderCents === undefined ? 1500 : overrides.minOrderCents,
      ],
    );
  });
  return id;
}

// Setzt die PLZ einer schon gesaeten Zone, als Eigentuemer unter Tenant-Kontext.
export async function seedDeliveryZonePostalCode(
  migrator: Client,
  tenantId: string,
  zoneId: string,
  postalCode: string | null,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(`update delivery_zones set postal_code = $2 where id = $1`, [
      zoneId,
      postalCode,
    ]);
  });
}

export async function seedOpeningHours(
  migrator: Client,
  tenantId: string,
  window: { readonly weekday: number; readonly openTime: string; readonly closeTime: string },
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
       values ($1, $2, $3, $4, $5)`,
      [randomUUID(), tenantId, window.weekday, window.openTime, window.closeTime],
    );
  });
}

// Die ganze Woche zu jeder Uhrzeit geoeffnet: fuer Tests, in denen die Oeffnungszeit nicht das Thema ist.
// Zwei Fenster je Tag, weil ein Fenster 00:00–00:00 nie offen ist. Bewusst kein Standard in `seedTenant`:
// Ohne gepflegte Zeiten ist geschlossen, das pruefen eigene Tests.
export async function seedAlwaysOpen(migrator: Client, tenantId: string): Promise<void> {
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenantId, { weekday, openTime: '00:00', closeTime: '12:00' });
    await seedOpeningHours(migrator, tenantId, { weekday, openTime: '12:00', closeTime: '00:00' });
  }
}

export async function seedClosure(
  migrator: Client,
  tenantId: string,
  closure: {
    readonly kind: 'ruhetag' | 'urlaub' | 'feiertag' | 'sonderzeit';
    readonly dateFrom: string;
    readonly dateTo: string;
    readonly specialOpen?: string | null;
    readonly specialClose?: string | null;
  },
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into closures (id, tenant_id, kind, date_from, date_to, special_open, special_close)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        randomUUID(),
        tenantId,
        closure.kind,
        closure.dateFrom,
        closure.dateTo,
        closure.specialOpen ?? null,
        closure.specialClose ?? null,
      ],
    );
  });
}
