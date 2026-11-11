import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  ChangeMenuOptionPricesInputSchema,
  CreateMenuOptionInputSchema,
  MenuOptionActionInputSchema,
  MenuOptionCreatedPayloadSchema,
  type ChangeMenuOptionPricesInput,
  type CreateMenuOptionInput,
  type MenuOptionActionInput,
  type OptionSurcharge,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { assertAffected, assertRecorded, isUniqueViolation, TENANT } from './sql-helpers.js';

// Extras je Gericht mit Aufpreis je Groesse (FA-12), nur fuer den Inhaber. Jeder Befehl sperrt zuerst eine Zeile mit
// FOR UPDATE: das Gericht beim Anlegen, sonst das Extra. Eine zweite gleichzeitige Transaktion wartet dort und sieht
// danach den neuen Zustand. Ein Ereignis entsteht nur bei echter Aenderung. Das Protokoll traegt nur IDs und
// Cent-Betraege, nie den Namen. Entfernen heisst archivieren: Die Annahme bietet das Extra nicht mehr an, und
// aufgenommene Bestellungen tragen eingefrorene Kopien (`order_items.options_snapshot`), bleiben also unberuehrt.

// Name des partiellen Unique-Index aus Migration 0027 (je Gericht, ohne Gross/klein, nur nicht archivierte).
const OPTION_NAME_UNIQUE_INDEX = 'menu_options_tenant_item_name_uq';

const OPTION_INVARIANT_MESSAGE =
  'Extra ändern trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

export type CreateMenuOptionResult =
  | { readonly ok: true; readonly optionId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        | 'name_taken'
        | 'price_missing'
        | 'idempotency_key_reused';
    };

// Wiederherstellen kennt zusaetzlich `price_missing`: Das Gericht bekam waehrend der Entfernung einen Preis in einer
// Groesse, fuer die das Extra keinen Aufpreis hat (ADR 0054). Erst den Aufpreis setzen, dann wiederherstellen.
export type RestoreMenuOptionResult =
  MenuOptionCommandResult | { readonly ok: false; readonly error: 'price_missing' };

// `changed:false`: Der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type MenuOptionCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'name_taken';
    };

const byVariantId = (a: OptionSurcharge, b: OptionSurcharge) =>
  a.variant_id < b.variant_id ? -1 : a.variant_id > b.variant_id ? 1 : 0;

// Groessen des Gerichts in ihrer Reihenfolge. Eine Groesse eines anderen Gerichts oder Tenants fehlt hier.
async function sizesOf(tx: Tx, itemId: string): Promise<readonly string[]> {
  const res = await tx.execute<{ id: string }>(sql`
    select id from menu_item_variants
     where tenant_id = ${TENANT} and item_id = ${itemId} and archived_at is null
     order by sort_order, id
  `);
  return res.rows.map((r) => r.id);
}

// Die Eingabe darf die UUID gross schreiben; die Datenbank liefert sie klein.
const lower = (id: string) => id.toLowerCase();

export async function createMenuOption(
  tx: Tx,
  input: CreateMenuOptionInput,
  deps: IdSource,
): Promise<CreateMenuOptionResult> {
  const parsed = CreateMenuOptionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_options').ok) return { ok: false, error: 'forbidden' };

  if (data.idempotency_key !== undefined) {
    const earlier = await earlierCreation(tx, data.idempotency_key, data.item_id);
    if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
    if (earlier !== undefined) return { ok: true, optionId: earlier };
  }

  // Sperrt das Gericht: Archivieren wartet, und zwei neue Extras bekommen nie dieselbe Reihenfolge.
  const item = await tx.execute<{ archived_at: Date | null }>(
    sql`select archived_at from menu_items where id = ${data.item_id} and tenant_id = ${TENANT} for update`,
  );
  const row = item.rows[0];
  if (row === undefined || row.archived_at !== null) return { ok: false, error: 'not_found' };

  // Ein Aufpreis fuer jede Groesse des Gerichts, keine fremde Groesse: Sonst waere das Extra in einer Groesse nicht
  // bestellbar (`price_missing` beim Bestellen) oder zeigte auf ein anderes Gericht.
  const sizes = new Set(await sizesOf(tx, data.item_id));
  const given = data.surcharges.map((s) => lower(s.variant_id));
  // Das Schema vergleicht wie geschrieben; gross und klein geschrieben waere dieselbe Groesse zweimal.
  if (new Set(given).size !== given.length) return { ok: false, error: 'invalid_input' };
  if (given.some((id) => !sizes.has(id))) return { ok: false, error: 'not_found' };
  if (given.length < sizes.size) return { ok: false, error: 'price_missing' };

  const order = await tx.execute<{ next: string | number }>(sql`
    select coalesce(max(sort_order) + 1, 0) as next
      from menu_options
     where tenant_id = ${TENANT} and item_id = ${data.item_id}
  `);
  const sortOrder = Number(order.rows[0]?.next ?? 0);

  const optionId = deps.newId();
  // Doppelter Name ohne Vorab-SELECT: Der Unique-Index entscheidet. Der SAVEPOINT haelt die aeussere Transaktion nach
  // der Verletzung benutzbar.
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into menu_options (id, tenant_id, item_id, name, sort_order)
        values (${optionId}, ${TENANT}, ${data.item_id}, ${data.name}, ${sortOrder})
      `);
    });
  } catch (error) {
    if (isUniqueViolation(error, OPTION_NAME_UNIQUE_INDEX)) {
      return { ok: false, error: 'name_taken' };
    }
    throw error;
  }

  const surcharges = data.surcharges.map((s) => ({
    variant_id: lower(s.variant_id),
    surcharge_cents: s.surcharge_cents,
  }));
  for (const surcharge of surcharges) {
    await tx.execute(sql`
      insert into menu_option_variant_prices
        (tenant_id, item_id, option_id, variant_id, surcharge_cents)
      values (${TENANT}, ${data.item_id}, ${optionId}, ${surcharge.variant_id},
              ${surcharge.surcharge_cents})
    `);
  }

  const event = await appendOrderEvent(tx, {
    type: 'menu_option.created',
    actor: data.actor,
    payload: { item_id: lower(data.item_id), option_id: optionId, surcharges },
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  // Zwei gleichzeitige Anlagen mit demselben Schluessel: Die zweite trifft hier den Unique-Index, und nur der Wurf
  // rollt ihr schon geschriebenes Extra zurueck.
  assertRecorded(event, 'createMenuOption: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, optionId };
}

// Das Extra zu einem Schluessel, falls es schon angelegt ist. `other`: Der Schluessel gehoert zu einem anderen
// Ereignis oder einem anderen Gericht. Name und Preise werden nicht verglichen, weil das Protokoll den Namen nicht
// kennt.
async function earlierCreation(
  tx: Tx,
  key: string,
  itemId: string,
): Promise<string | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_option.created') return 'other';
  const payload = MenuOptionCreatedPayloadSchema.parse(row.payload);
  return payload.item_id === lower(itemId) ? payload.option_id : 'other';
}

type LockedOption = {
  readonly item_id: string;
  readonly archived_at: Date | null;
  readonly item_archived_at: Date | null;
};

// `undefined` = kein Extra des eigenen Tenants. Die Join-Bedingung bindet zusaetzlich an den Tenant, falls eine
// Policy ausfiele.
async function lockOption(tx: Tx, optionId: string): Promise<LockedOption | undefined> {
  const res = await tx.execute<LockedOption>(sql`
    select o.item_id, o.archived_at, m.archived_at as item_archived_at
      from menu_options o
      join menu_items m on m.id = o.item_id and m.tenant_id = o.tenant_id
     where o.id = ${optionId} and o.tenant_id = ${TENANT}
       for update of o
  `);
  return res.rows[0];
}

export async function changeMenuOptionPrices(
  tx: Tx,
  input: ChangeMenuOptionPricesInput,
  _deps: Clock,
): Promise<MenuOptionCommandResult> {
  const parsed = ChangeMenuOptionPricesInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_options').ok) return { ok: false, error: 'forbidden' };

  const current = await lockOption(tx, data.option_id);
  if (current === undefined || current.archived_at !== null || current.item_archived_at !== null) {
    return { ok: false, error: 'not_found' };
  }

  const sizes = new Set(await sizesOf(tx, current.item_id));
  // Nach Groesse geordnet sperren, damit zwei Transaktionen sie nie in gegenlaeufiger Reihenfolge sperren.
  const wanted = [...data.surcharges]
    .map((s) => ({ variant_id: lower(s.variant_id), surcharge_cents: s.surcharge_cents }))
    .sort(byVariantId);
  if (new Set(wanted.map((s) => s.variant_id)).size !== wanted.length) {
    return { ok: false, error: 'invalid_input' };
  }
  if (wanted.some((s) => !sizes.has(s.variant_id))) return { ok: false, error: 'not_found' };

  const changes: { variant_id: string; from: number | null; to: number }[] = [];
  for (const s of wanted) {
    const res = await tx.execute<{ surcharge_cents: string | number }>(sql`
      select surcharge_cents from menu_option_variant_prices
       where tenant_id = ${TENANT} and option_id = ${data.option_id} and variant_id = ${s.variant_id}
         for update
    `);
    const row = res.rows[0];
    const from = row === undefined ? null : Number(row.surcharge_cents);
    if (from !== s.surcharge_cents) {
      changes.push({ variant_id: s.variant_id, from, to: s.surcharge_cents });
    }
  }

  for (const change of changes) {
    if (change.from === null) {
      // Fuer diese Groesse fehlte der Aufpreis; das Extra sperrt, ein zweiter Satz entsteht nicht.
      await tx.execute(sql`
        insert into menu_option_variant_prices
          (tenant_id, item_id, option_id, variant_id, surcharge_cents)
        values (${TENANT}, ${current.item_id}, ${data.option_id}, ${change.variant_id}, ${change.to})
      `);
    } else {
      const upd = await tx.execute(sql`
        update menu_option_variant_prices set surcharge_cents = ${change.to}
         where tenant_id = ${TENANT} and option_id = ${data.option_id}
           and variant_id = ${change.variant_id} and surcharge_cents = ${change.from}
      `);
      assertAffected(upd, OPTION_INVARIANT_MESSAGE);
    }
    await appendOrderEvent(tx, {
      type: 'menu_option.price_changed',
      actor: data.actor,
      payload: {
        item_id: current.item_id,
        option_id: lower(data.option_id),
        variant_id: change.variant_id,
        from: change.from,
        to: change.to,
      },
    });
  }
  return { ok: true, changed: changes.length > 0 };
}

export async function archiveMenuOption(
  tx: Tx,
  input: MenuOptionActionInput,
  deps: Clock,
): Promise<MenuOptionCommandResult> {
  const parsed = MenuOptionActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_options').ok) return { ok: false, error: 'forbidden' };

  const current = await lockOption(tx, data.option_id);
  if (current === undefined || current.item_archived_at !== null) {
    return { ok: false, error: 'not_found' };
  }
  if (current.archived_at !== null) return { ok: true, changed: false };

  const upd = await tx.execute(sql`
    update menu_options set archived_at = ${deps.now()}
     where id = ${data.option_id} and archived_at is null
  `);
  assertAffected(upd, OPTION_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_option.archived',
    actor: data.actor,
    payload: { item_id: current.item_id, option_id: lower(data.option_id) },
  });
  return { ok: true, changed: true };
}

export async function restoreMenuOption(
  tx: Tx,
  input: MenuOptionActionInput,
  _deps: Clock,
): Promise<RestoreMenuOptionResult> {
  const parsed = MenuOptionActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_options').ok) return { ok: false, error: 'forbidden' };

  const current = await lockOption(tx, data.option_id);
  if (current === undefined || current.item_archived_at !== null) {
    return { ok: false, error: 'not_found' };
  }
  if (current.archived_at === null) return { ok: true, changed: false };

  // Die geteilte Sperre auf das Gericht wartet auf einen laufenden Preis-Befehl; danach ist jede aktive Groesse sichtbar.
  await tx.execute(
    sql`select 1 from menu_items where id = ${current.item_id} and tenant_id = ${TENANT} for share`,
  );
  const unpriced = await tx.execute<{ id: string }>(sql`
    select v.id from menu_item_variants v
     where v.tenant_id = ${TENANT} and v.item_id = ${current.item_id} and v.archived_at is null
       and not exists (select 1 from menu_option_variant_prices p
                        where p.tenant_id = ${TENANT} and p.option_id = ${data.option_id} and p.variant_id = v.id)
     limit 1
  `);
  if (unpriced.rows[0] !== undefined) return { ok: false, error: 'price_missing' };

  // Ein inzwischen gleichnamiges aktives Extra laesst den Unique-Index entscheiden; der SAVEPOINT haelt die
  // Transaktion benutzbar.
  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(sql`
        update menu_options set archived_at = null
         where id = ${data.option_id} and archived_at is not null
      `);
      assertAffected(upd, OPTION_INVARIANT_MESSAGE);
    });
  } catch (error) {
    if (isUniqueViolation(error, OPTION_NAME_UNIQUE_INDEX)) {
      return { ok: false, error: 'name_taken' };
    }
    throw error;
  }
  await appendOrderEvent(tx, {
    type: 'menu_option.restored',
    actor: data.actor,
    payload: { item_id: current.item_id, option_id: lower(data.option_id) },
  });
  return { ok: true, changed: true };
}
