import {
  freshToken,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedDevice,
  seedMenuTree,
  seedAlwaysOpen,
  seedOrderableItem,
  seedSession,
  seedTenant,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { buildApp } from '../src/app.js';
import { COOKIE_NAME } from '../src/plugins/auth.js';

// Gemeinsame Bausteine der Vorfuehrungs-Abschnitte „Heute" und „Verlauf": ein Restaurant mit Karte,
// Liefergebiet und ganztags geoeffnet, eine angemeldete Annahme-Sitzung und eine feste Uhr.

const DAY_MS = 24 * 60 * 60 * 1000;

export type Migrator = Parameters<typeof seedTenant>[0];

// Ausgabe-Helfer, die `demo.ts` an die Abschnitte reicht.
type App = ReturnType<typeof buildApp>;
type Injected = Awaited<ReturnType<App['inject']>>;

export interface DemoUi {
  readonly print: (text: string) => void;
  readonly heading: (step: number, title: string, explanation: string) => void;
  readonly check: (ok: boolean, label: string) => void;
  readonly expectStatus: (
    label: string,
    expected: number,
    request: () => Promise<Injected>,
  ) => Promise<Injected>;
}

export type DemoRestaurant = Readonly<Record<'id' | 'itemId' | 'variantId', string>>;

export async function seedDayRestaurant(migrator: Migrator, name: string): Promise<DemoRestaurant> {
  const tenant = await seedTenant(migrator, { name });
  const tree = await seedMenuTree(migrator, tenant.id);
  const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Margherita (erfunden)',
    variantName: 'normal',
    priceCents: 850,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Heute (erfunden)',
    deliveryFeeCents: 200,
    minOrderCents: 0,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zone, '10115');
  await seedAlwaysOpen(migrator, tenant.id);
  return { id: tenant.id, itemId: item.itemId, variantId: item.variantId };
}

export function seedAnnahmeCookie(db: Migrator, tenantId: string, now: Date): Promise<string> {
  return seedStaffCookie(db, tenantId, now, 'annahme');
}

// Eine angemeldete Sitzung der Rolle am Annahme-Tablet des Restaurants.
export async function seedStaffCookie(
  db: Migrator,
  tenantId: string,
  now: Date,
  role: 'owner' | 'annahme',
): Promise<string> {
  const userId = await seedUser(db, tenantId, {
    role,
    pinHash: null,
    displayName: role === 'owner' ? 'Inhaber Heute (erfunden)' : 'Annahme Heute (erfunden)',
  });
  const deviceId = await seedDevice(db, tenantId, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(freshToken()),
  });
  const sessionToken = freshToken();
  await seedSession(db, tenantId, {
    userId,
    deviceId,
    tokenHash: sha256Hex(sessionToken),
    createdAt: now,
    expiresAt: new Date(now.getTime() + DAY_MS),
  });
  return `${COOKIE_NAME}=${sessionToken}`;
}

export function clockAt(at: Date) {
  return {
    now: (): Date => at,
    newId: (): string => randomUUID(),
    randomBytes: (size: number): Buffer => randomBytes(size),
  };
}

// Signatur einer Anfrage von Retell, nach der Retell-Doku mit `node:crypto` gerechnet, nicht mit dem Code unter
// Vorfuehrung: HMAC-SHA256 ueber den rohen Body und den Zeitstempel.
export function retellSignature(raw: string, key: string, timestampMs: number): string {
  const digest = createHmac('sha256', key)
    .update(Buffer.from(raw, 'utf8'))
    .update(Buffer.from(String(timestampMs), 'utf8'))
    .digest('hex');
  return `v=${timestampMs},d=${digest}`;
}

// Ein selbst signierter Aufruf an einen Eingang von Retell.
export function postRetellSigned(app: App, url: string, raw: string, signed: string) {
  return app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', 'x-retell-signature': signed },
    payload: raw,
  });
}
