import {
  createOrder,
  findTenantIdentity,
  openCallbackTicket,
  readOrderingMenu,
  registerDevice,
  type Clock,
  type IdSource,
  type RandomBytes,
} from '@fluvo/core';
import { listTenantIds, withTenant } from '@fluvo/db';
import { assertLocalTestDatabase } from '@fluvo/db/testing';
import { DEMO_TENANT_NAME } from '../seed/run-seed.js';

// Ein Anruf auf Knopfdruck (ADR 0076): legt im Testrestaurant eine KI-Bestellung oder einen Rueckruf-Zettel an, waehrend
// der Server laeuft, ohne etwas zurueckzusetzen. Fuer die Vorfuehrung und die Ende-zu-Ende-Tests, nur auf der
// Entwicklungs- oder Testdatenbank dieses Rechners: Eine Bestellung laesst sich nie wieder loeschen. Alles erfunden.

type Refused = { readonly ok: false; readonly error: string };
export type InjectedOrder = { readonly ok: true; readonly order_id: string } | Refused;
export type InjectedTicket = { readonly ok: true; readonly ticket_id: string } | Refused;
export type InjectedDevice = { readonly ok: true; readonly token: string } | Refused;

// Das eine Testrestaurant der Testdaten. `undefined`, wenn es fehlt oder mehrere gleich heissen: Dann nennt der Aufrufer
// seines selbst, statt dass die Bestellung beim falschen klingelt.
export async function demoTenantId(
  listTenants: () => Promise<readonly string[]> = listTenantIds,
): Promise<string | undefined> {
  const found: string[] = [];
  for (const id of await listTenants()) {
    const tenant = await withTenant(id, findTenantIdentity);
    if (tenant?.name === DEMO_TENANT_NAME) found.push(id);
  }
  return found.length === 1 ? found[0] : undefined;
}

async function targetOf(
  tenantId: string | undefined,
): Promise<{ readonly ok: true; readonly tenantId: string } | Refused> {
  try {
    assertLocalTestDatabase(process.env);
  } catch {
    // Die Sperre wirft mit Rechner- und Datenbankname; hinaus geht nur der Code.
    return { ok: false, error: 'not_a_test_database' };
  }
  const id = tenantId ?? (await demoTenantId());
  return id === undefined ? { ok: false, error: 'no_demo_tenant' } : { ok: true, tenantId: id };
}

// Abholung: Sie haengt weder an Lieferzone noch an Mindestbestellwert und geht deshalb auch nach Aenderungen an der Karte.
export async function injectVoiceOrder(
  deps: Clock & IdSource,
  tenantId?: string,
): Promise<InjectedOrder> {
  const target = await targetOf(tenantId);
  if (!target.ok) return target;
  return withTenant(target.tenantId, async (tx): Promise<InjectedOrder> => {
    const menu = await readOrderingMenu(tx);
    const dish = menu.categories
      .flatMap((category) => category.items)
      .find((item) => item.available && item.choice_groups.length === 0);
    const size = dish?.variants[0];
    if (dish === undefined || size === undefined) return { ok: false, error: 'no_dish' };
    const created = await createOrder(
      tx,
      {
        channel: 'voice',
        actor: 'voice',
        idempotency_key: `demo-${deps.newId()}`,
        order_type: 'pickup',
        contact_name: 'Anruf Vorführung (erfunden)',
        contact_phone: '+49 30 23125 131',
        items: [{ item_id: dish.id, variant_id: size.id, quantity: 1 }],
      },
      deps,
    );
    return created.ok
      ? { ok: true, order_id: created.order_id }
      : { ok: false, error: created.error };
  });
}

// Ein zweites Annahme-Tablet desselben Testrestaurants: für den Ende-zu-Ende-Test mit zwei Tablets, die sich nicht
// gegenseitig abmelden (eine neue Anmeldung beendet nur andere Sitzungen desselben Geräts). Gibt den Geräte-Code einmal
// heraus (wie die Testdaten), geschützt durch dieselbe Sperre auf die Wegwerf-/Entwicklungsdatenbank.
export async function injectDevice(
  deps: Clock & IdSource & RandomBytes,
  tenantId?: string,
): Promise<InjectedDevice> {
  const target = await targetOf(tenantId);
  if (!target.ok) return target;
  const result = await registerDevice(
    {
      tenantId: target.tenantId,
      kind: 'annahme_tablet',
      label: 'Zweites Tablet Vorführung (erfunden)',
      actor: 'system',
    },
    deps,
  );
  return result.ok ? { ok: true, token: result.token } : { ok: false, error: result.error };
}

export async function injectCallbackTicket(
  deps: Clock & IdSource,
  tenantId?: string,
): Promise<InjectedTicket> {
  const target = await targetOf(tenantId);
  if (!target.ok) return target;
  const opened = await withTenant(target.tenantId, (tx) =>
    openCallbackTicket(
      tx,
      {
        conversation_ref: deps.newId(),
        reason: 'asked_for_human',
        callback_phone: '+49 30 23125 132',
        draft: { order_type: 'pickup', contact_name: 'Rückruf Vorführung (erfunden)' },
      },
      deps,
    ),
  );
  return opened.ok ? { ok: true, ticket_id: opened.ticket_id } : { ok: false, error: opened.error };
}
