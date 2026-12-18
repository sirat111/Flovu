import { sql, type Tx } from '@fluvo/db';
import {
  DeviceKindSchema,
  UserRoleSchema,
  type StaffDevicesResponse,
  type StaffPeopleResponse,
} from '@fluvo/schemas';
import { toIso } from './order-list-rows.js';
import { TENANT } from './sql-helpers.js';

// Lesewege der Inhaber-Verwaltung (ADR 0025, ADR 0026). Laufen unter `withTenant`; die Bedingung auf `TENANT`
// steht zusaetzlich zur RLS. Gelesen wird nur, ob ein PIN gesetzt ist, nie der Hash; Token-Hash und E-Mail werden
// gar nicht erst ausgewaehlt. Die Rollenpruefung macht das Gate der Route, die die Antwort vor dem Senden gegen
// das Lese-Schema prueft.

type PersonRow = {
  id: string;
  display_name: string;
  role: string;
  active: boolean;
  has_pin: boolean;
};

type DeviceRow = {
  id: string;
  kind: string;
  label: string | null;
  created_at: Date | string;
  revoked_at: Date | string | null;
};

export async function listStaffPeople(tx: Tx): Promise<StaffPeopleResponse> {
  const res = await tx.execute<PersonRow>(sql`
    select id, display_name, role, active, (pin_hash is not null) as has_pin
      from users
     where tenant_id = ${TENANT}
     order by (role = 'owner') desc, active desc, display_name, id
  `);
  return {
    people: res.rows.map((r) => ({
      id: r.id,
      display_name: r.display_name,
      // Die Tabelle erlaubt nur diese Rollen (CHECK); eine andere waere ein Fehler, kein Fall.
      role: UserRoleSchema.parse(r.role),
      active: r.active,
      has_pin: r.has_pin,
    })),
  };
}

// `currentDeviceId` ist das Geraet der fragenden Sitzung; `null` fuer eine Sitzung ohne Geraet des Restaurants (der
// Betreiber im Betrieb, ADR 0075 Punkt 2). Dann gilt keines als das eigene, statt eine erfundene ID zu vergleichen.
export async function listStaffDevices(
  tx: Tx,
  currentDeviceId: string | null,
): Promise<StaffDevicesResponse> {
  const res = await tx.execute<DeviceRow>(sql`
    select id, kind, label, created_at, revoked_at
      from devices
     where tenant_id = ${TENANT}
       and kind in ('annahme_tablet', 'owner_phone')
     order by (revoked_at is not null), created_at, id
  `);
  return {
    devices: res.rows.map((r) => ({
      id: r.id,
      // Nach dem Filter oben nur Anmelde-Geraete; eine andere Art waere ein Fehler, kein Fall.
      kind: DeviceKindSchema.parse(r.kind),
      label: r.label,
      registered_at: toIso(r.created_at),
      revoked_at: r.revoked_at === null ? null : toIso(r.revoked_at),
      current: r.id === currentDeviceId,
    })),
  };
}
