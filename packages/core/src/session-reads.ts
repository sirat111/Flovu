import { resolveDeviceByToken, sql, withTenant, type Tx } from '@fluvo/db';
import { UserRoleSchema, type PersonForDevice } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import { TENANT } from './sql-helpers.js';

// Lesewege der Anmelde-Oberflaeche (ADR 0025/0036). Reine Server-Entscheidung, kein LLM: wer an einem
// Geraet arbeiten darf und wer gerade angemeldet ist.

// Drei Ausgaenge (N1-01-Gedanke): Liste, leere Liste, „Geraet nicht eingerichtet oder widerrufen".
// Unbekannt, widerrufen und Drucker sind nach aussen gleich (`device_unknown`) — `resolveDeviceByToken`
// liefert fuer alle drei `null`.
export type ListPeopleResult =
  | { readonly ok: true; readonly people: readonly PersonForDevice[] }
  | { readonly ok: false; readonly reason: 'device_unknown' };

type PersonRow = { id: string; display_name: string; role: string };

export async function listPeopleForDevice(deviceToken: string): Promise<ListPeopleResult> {
  // Tenant erst aus dem Geraete-Token ableiten (tenant-agnostisch), dann unter diesem Tenant lesen.
  const device = await resolveDeviceByToken(deviceToken);
  if (device === null) return { ok: false, reason: 'device_unknown' };

  return withTenant(device.tenant_id, async (tx) => {
    // Nur AKTIVE Personen; RLS begrenzt ohnehin auf den Tenant des Geraets.
    const res = await tx.execute<PersonRow>(sql`
      select id, display_name, role
        from users
       where tenant_id = ${TENANT} and active = true
       order by display_name, id
    `);
    const people = res.rows.map((row) => ({
      user_id: row.id,
      display_name: row.display_name,
      role: UserRoleSchema.parse(row.role),
    }));
    return { ok: true, people };
  });
}

// Kopf der laufenden Sitzung: Person, Restaurantname, Zeitzone und Geschaeftstag. `signed_in_at` und
// `server_time` setzt die Route aus Sitzung und Uhr. Der Geschaeftstag kommt aus der gemeinsamen
// Kern-Funktion (eine Wahrheit), nicht aus einer zweiten Rechnung.
export interface SessionHead {
  readonly user: PersonForDevice;
  readonly restaurant: { readonly name: string };
  readonly timezone: string;
  readonly business_day: string;
}

type HeadRow = {
  display_name: string;
  role: string;
  restaurant_name: string;
  timezone: string;
  business_day_cutoff: string;
};

export async function readSessionHead(tx: Tx, userId: string, now: Date): Promise<SessionHead> {
  const res = await tx.execute<HeadRow>(sql`
    select u.display_name,
           u.role,
           t.name as restaurant_name,
           t.timezone,
           t.business_day_cutoff
      from users u
      join tenants t on t.id = u.tenant_id
     where u.id = ${userId}
       and u.tenant_id = ${TENANT}
  `);
  const row = res.rows[0];
  // Die Sitzung ist schon aufgeloest (Person aktiv, Geraet gueltig); fehlt die Zeile dennoch, ist eine
  // Invariante verletzt → laut werfen, nicht still ein halbes Ergebnis liefern.
  if (row === undefined) throw new Error('readSessionHead: Person der Sitzung nicht lesbar');
  return {
    user: {
      user_id: userId,
      display_name: row.display_name,
      role: UserRoleSchema.parse(row.role),
    },
    restaurant: { name: row.restaurant_name },
    timezone: row.timezone,
    business_day: businessDateFor(now, row.timezone, row.business_day_cutoff),
  };
}

// Kopf einer Sitzung ohne Person des Restaurants: fuer den Betreiber im Betrieb (ADR 0075 Punkt 2), der keine Zeile
// in `users` hat. Derselbe Geschaeftstag aus derselben Kern-Funktion.
export type RestaurantHead = Omit<SessionHead, 'user'>;

type RestaurantHeadRow = Pick<HeadRow, 'restaurant_name' | 'timezone' | 'business_day_cutoff'>;

export async function readRestaurantHead(tx: Tx, now: Date): Promise<RestaurantHead> {
  const res = await tx.execute<RestaurantHeadRow>(sql`
    select name as restaurant_name, timezone, business_day_cutoff
      from tenants
     where id = ${TENANT}
  `);
  const row = res.rows[0];
  // Der Tenant kommt aus einer aufgeloesten Sitzung; fehlt die Zeile dennoch, laut werfen.
  if (row === undefined) throw new Error('readRestaurantHead: Restaurant der Sitzung nicht lesbar');
  return {
    restaurant: { name: row.restaurant_name },
    timezone: row.timezone,
    business_day: businessDateFor(now, row.timezone, row.business_day_cutoff),
  };
}
