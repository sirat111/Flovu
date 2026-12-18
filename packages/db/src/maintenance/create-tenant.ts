import {
  CreateTenantInputSchema,
  OrderEventInputSchema,
  TenantCreatedPayloadSchema,
  type CreateTenantInput,
} from '@fluvo/schemas';
import { z } from 'zod';
import { inMaintenanceTransaction, type MaintenanceClient } from './transaction.js';

// Legt ein leeres, echtes Restaurant an (ADR 0026 Teilentscheidung 6-A: Tenant-Anlage per
// Betreiber-Skript, `pnpm tenant:create`): genau eine `tenants`- und eine leere `menus`-Zeile, das
// Ereignis `tenant.created` und die Zeile im Verzeichnis des Betreiber-Bereichs, sonst nichts. Die Karte
// muss es geben, sonst melden die Kartenbefehle `not_found`; alles Weitere (Kategorien,
// Oeffnungszeiten, Liefergebiet, Personen) pflegt der Inhaber selbst. Das Ereignis haelt im unveraenderlichen Log fest, ab wann und mit welcher Tagesgrenze es das
// Restaurant gibt (Akteur `system` wie bei `invitation.created` ohne Person; Payload ohne Namen). Es
// steht in derselben Transaktion wie das Restaurant — alles oder nichts — und vor der Karte, damit ein
// Fehler danach es mit zuruecknimmt.
//
// Bewusst NICHT ueber `withTenant`: `fluvo_app` darf `tenants` nur lesen. `client` ist deshalb eine
// Migrator-Verbindung. Auch sie umgeht RLS nicht (FORCE): `app.tenant_id` wird in derselben Transaktion
// auf die NEUE id gesetzt, so erfuellt der `with check` der Policy sich selbst. Mit `fluvo_app` scheitert
// der Befehl an den Rechten (42501).
//
// Mit `is_test` traegt das Restaurant die Testmarke (ADR 0069, ADR 0070 Punkt 6); `tenant.created` bleibt dabei gleich,
// die Marke ist Stammdatum der Zeile. Nur hier, ausserhalb der Laufzeit, wird sie gesetzt.
//
// Ohne zweite Nummer zum Durchstellen (Nachtrag ADR 0013) entsteht kein Restaurant; `tenant.created` traegt sie nicht.
//
// Doppelte Namen erkennt der Befehl nicht: unter RLS sieht er nur das neue Restaurant. `pnpm onboard` sucht
// vorher eigens danach (`findSameTenants`).

export interface CreateTenantDeps {
  now(): Date;
  newId(): string;
}

export type CreateTenantResult =
  | { readonly ok: true; readonly tenantId: string; readonly menuId: string }
  | { readonly ok: false; readonly error: 'invalid_input' };

const IdSchema = z.uuid();

// `tenantId` vergibt der Aufrufer VOR der Transaktion: Reisst die Verbindung beim COMMIT ab, kennt er
// so die id, unter der er nachsehen kann, statt den Befehl zu wiederholen und ein Doppel anzulegen.
export async function createTenant(
  client: MaintenanceClient,
  tenantId: string,
  input: CreateTenantInput,
  deps: CreateTenantDeps,
): Promise<CreateTenantResult> {
  const parsed = CreateTenantInputSchema.safeParse(input);
  // Geprueft, bevor die id in `set_config` und die Policy geht.
  const id = IdSchema.safeParse(tenantId);
  if (!parsed.success || !id.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  // Ab hier nur noch der gepruefte Wert, nie der Rohwert.
  const checkedTenantId = id.data;
  const menuId = IdSchema.parse(deps.newId());
  const now = deps.now();
  const event = OrderEventInputSchema.parse({
    type: 'tenant.created',
    actor: 'system',
    payload: TenantCreatedPayloadSchema.parse({
      timezone: data.timezone,
      business_day_cutoff: data.business_day_cutoff,
    }),
  });

  await inMaintenanceTransaction(client, async () => {
    await client.query(`select set_config('app.tenant_id', $1, true)`, [checkedTenantId]);
    await client.query(
      `insert into tenants (id, name, timezone, business_day_cutoff, created_at, is_test, transfer_phone)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        checkedTenantId,
        data.name,
        data.timezone,
        data.business_day_cutoff,
        now,
        data.is_test === true,
        data.transfer_phone,
      ],
    );
    // Dieselbe Zeilenform wie `appendOrderEvent` (ohne Bestellbezug: `order_id` und `seq` null), hier auf
    // der einzelnen Migrator-Verbindung. Nur anfuegen.
    await client.query(
      `insert into order_events (tenant_id, seq, order_id, type, payload, actor, idempotency_key)
       values (current_setting('app.tenant_id')::uuid, null, null, $1, $2::jsonb, $3, null)`,
      [event.type, JSON.stringify(event.payload), event.actor],
    );
    await client.query(`insert into menus (id, tenant_id, updated_at) values ($1, $2, $3)`, [
      menuId,
      checkedTenantId,
      now,
    ]);
    // Verzeichniszeile fuer den Betreiber-Bereich (ADR 0069, Nachtrag 2026-12-10): in derselben Transaktion wie das
    // Restaurant oder gar nicht. Die Policy laesst nur die Zeile des gesetzten Restaurants zu.
    await client.query(
      `insert into tenant_directory (tenant_id, name, created_at)
       values (current_setting('app.tenant_id')::uuid, $1, $2)`,
      [data.name, now],
    );
  });
  return { ok: true, tenantId: checkedTenantId, menuId };
}
