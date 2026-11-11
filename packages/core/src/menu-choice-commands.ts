import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CopyMenuChoiceGroupsInputSchema,
  CreateMenuChoiceGroupInputSchema,
  CreateMenuChoiceInputSchema,
  MAX_CHOICE_GROUPS,
  MAX_CHOICES_PER_GROUP,
  MenuChoiceActionInputSchema,
  MenuChoiceCreatedPayloadSchema,
  MenuChoiceGroupActionInputSchema,
  MenuChoiceGroupCreatedPayloadSchema,
  RenameMenuChoiceGroupInputSchema,
  UpdateMenuChoiceInputSchema,
  type CopyMenuChoiceGroupsInput,
  type CreateMenuChoiceGroupInput,
  type CreateMenuChoiceInput,
  type MenuChoiceActionInput,
  type MenuChoiceGroupActionInput,
  type OrderEventType,
  type RenameMenuChoiceGroupInput,
  type UpdateMenuChoiceInput,
} from '@fluvo/schemas';
import type { Clock, IdSource } from './deps.js';
import { assertMenuEditRole } from './menu-edit-role.js';
import { assertAffected, assertRecorded, isUniqueViolation, TENANT } from './sql-helpers.js';

// Pflicht-Auswahl am Gericht pflegen (ADR 0055), nur fuer den Inhaber: Wahlgruppen und ihre Optionen anlegen,
// umbenennen, Aufpreis aendern, entfernen und von einem anderen Gericht uebernehmen.
//
// Sperren: Was die Zahl der Gruppen eines Gerichts aendern kann (anlegen, uebernehmen), sperrt das Gericht; was die
// Zahl der Optionen einer Gruppe aendern kann (anlegen, entfernen), sperrt die Gruppe. So kommen zwei gleichzeitige
// Anlagen nie ueber die Grenze, und von zwei gleichzeitigen Entfernungen der letzten beiden Optionen geht nur eine
// durch (`last_choice`). Eine Gruppe entsteht immer mit mindestens einer Option; zusammen mit `last_choice` bleibt so
// jedes Gericht mit gepflegter Gruppe bestellbar.
//
// Entfernen heisst archivieren; aufgenommene Bestellungen tragen eingefrorene Kopien (`choices_snapshot`). Das
// Protokoll traegt nur IDs und Cent, nie einen Namen (ADR 0052). Ein Ereignis entsteht nur bei echter Aenderung.

// Namen der partiellen Unique-Indizes aus Migration 0032 (ohne Gross/klein, nur aktive).
const GROUP_NAME_UNIQUE_INDEX = 'menu_item_choice_groups_tenant_item_name_uq';
const CHOICE_NAME_UNIQUE_INDEX = 'menu_item_choices_tenant_group_name_uq';

const CHOICE_INVARIANT_MESSAGE =
  'Wahlgruppe aendern trotz Zeilensperre ohne Wirkung (Invariante verletzt)';

export type CreateMenuChoiceGroupResult =
  | { readonly ok: true; readonly groupId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        | 'name_taken'
        | 'too_many_groups'
        | 'idempotency_key_reused';
    };

export type CreateMenuChoiceResult =
  | { readonly ok: true; readonly choiceId: string }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        | 'name_taken'
        | 'too_many_choices'
        | 'idempotency_key_reused';
    };

// `changed:false`: Der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type MenuChoiceCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly error: 'forbidden' | 'not_found' | 'invalid_input' | 'name_taken';
    };

// Die letzte aktive Option einer aktiven Gruppe bleibt: Erst die Gruppe entfernen.
export type ArchiveMenuChoiceResult =
  MenuChoiceCommandResult | { readonly ok: false; readonly error: 'last_choice' };

export type CopyMenuChoiceGroupsResult =
  | { readonly ok: true; readonly groupIds: readonly string[] }
  | {
      readonly ok: false;
      readonly error:
        | 'forbidden'
        | 'not_found'
        | 'invalid_input'
        // Ein Gruppenname der Quelle steht schon aktiv am Gericht.
        | 'name_taken'
        | 'too_many_groups'
        // Die Quelle hat keine Gruppe mit aktiver Option.
        | 'nothing_to_copy'
        | 'idempotency_key_reused';
    };

// Die Eingabe darf die UUID gross schreiben; die Datenbank liefert sie klein.
const lower = (id: string) => id.toLowerCase();

// Sperrt ein Gericht auf der Karte. `false`: unbekannt, fremd oder von der Karte genommen.
async function lockOpenItem(tx: Tx, itemId: string): Promise<boolean> {
  const res = await tx.execute<{ archived_at: Date | null }>(
    sql`select archived_at from menu_items where id = ${itemId} and tenant_id = ${TENANT} for update`,
  );
  const row = res.rows[0];
  return row !== undefined && row.archived_at === null;
}

type LockedGroup = { readonly item_id: string };

// Sperrt eine aktive Gruppe eines Gerichts auf der Karte. `undefined`: unbekannt, fremd, entfernt oder das Gericht ist
// von der Karte genommen. Die Join-Bedingung bindet zusaetzlich an den Tenant, falls eine Policy ausfiele.
async function lockOpenGroup(tx: Tx, groupId: string): Promise<LockedGroup | undefined> {
  const res = await tx.execute<{
    item_id: string;
    archived_at: Date | null;
    item_archived_at: Date | null;
  }>(sql`
    select g.item_id, g.archived_at, m.archived_at as item_archived_at
      from menu_item_choice_groups g
      join menu_items m on m.id = g.item_id and m.tenant_id = g.tenant_id
     where g.id = ${groupId} and g.tenant_id = ${TENANT}
       for update of g
  `);
  const row = res.rows[0];
  if (row === undefined || row.archived_at !== null || row.item_archived_at !== null) {
    return undefined;
  }
  return { item_id: row.item_id };
}

// Die Gruppe einer Option, ohne Sperre. `undefined`: unbekannt oder fremd.
async function groupOfChoice(tx: Tx, choiceId: string): Promise<string | undefined> {
  const res = await tx.execute<{ group_id: string }>(sql`
    select group_id from menu_item_choices where id = ${choiceId} and tenant_id = ${TENANT}
  `);
  return res.rows[0]?.group_id;
}

// Die Anlage zu einem Schluessel. `other`: Der Schluessel gehoert zu einem anderen Ereignis oder einem anderen Ziel.
async function earlierCreation(
  tx: Tx,
  key: string,
  type: OrderEventType,
  read: (payload: unknown) => { readonly owner: string; readonly id: string } | undefined,
  ownerId: string,
): Promise<string | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== type) return 'other';
  const found = read(row.payload);
  return found !== undefined && found.owner === lower(ownerId) ? found.id : 'other';
}

async function activeGroupCount(tx: Tx, itemId: string): Promise<number> {
  const res = await tx.execute<{ n: string | number }>(sql`
    select count(*) as n from menu_item_choice_groups
     where tenant_id = ${TENANT} and item_id = ${itemId} and archived_at is null
  `);
  return Number(res.rows[0]?.n ?? 0);
}

async function nextGroupOrder(tx: Tx, itemId: string): Promise<number> {
  const res = await tx.execute<{ next: string | number }>(sql`
    select coalesce(max(sort_order) + 1, 0) as next from menu_item_choice_groups
     where tenant_id = ${TENANT} and item_id = ${itemId}
  `);
  return Number(res.rows[0]?.next ?? 0);
}

interface NewGroup {
  readonly name: string;
  readonly choices: readonly { readonly name: string; readonly surcharge_cents: number }[];
}

// Legt eine Gruppe mit ihren Optionen an; ein doppelter Gruppenname faellt am Unique-Index (`name_taken`), der
// SAVEPOINT haelt die Transaktion benutzbar. Die Namen der Optionen sind vorher eindeutig (Schema bzw. Quelle).
async function insertGroup(
  tx: Tx,
  itemId: string,
  group: NewGroup,
  sortOrder: number,
  deps: IdSource,
): Promise<
  | { readonly groupId: string; readonly choices: { choice_id: string; surcharge_cents: number }[] }
  | 'name_taken'
> {
  const groupId = deps.newId();
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into menu_item_choice_groups (id, tenant_id, item_id, name, sort_order)
        values (${groupId}, ${TENANT}, ${itemId}, ${group.name}, ${sortOrder})
      `);
    });
  } catch (error) {
    if (isUniqueViolation(error, GROUP_NAME_UNIQUE_INDEX)) return 'name_taken';
    throw error;
  }
  const choices: { choice_id: string; surcharge_cents: number }[] = [];
  for (const [index, choice] of group.choices.entries()) {
    const choiceId = deps.newId();
    await tx.execute(sql`
      insert into menu_item_choices (id, tenant_id, item_id, group_id, name, surcharge_cents, sort_order)
      values (${choiceId}, ${TENANT}, ${itemId}, ${groupId}, ${choice.name}, ${choice.surcharge_cents},
              ${index})
    `);
    choices.push({ choice_id: choiceId, surcharge_cents: choice.surcharge_cents });
  }
  return { groupId, choices };
}

export async function createMenuChoiceGroup(
  tx: Tx,
  input: CreateMenuChoiceGroupInput,
  deps: IdSource,
): Promise<CreateMenuChoiceGroupResult> {
  const parsed = CreateMenuChoiceGroupInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_choices').ok) return { ok: false, error: 'forbidden' };
  if (!(await lockOpenItem(tx, data.item_id))) return { ok: false, error: 'not_found' };

  // Erst unter der Sperre: Eine gleichzeitige Wiederholung mit demselben Schluessel sieht so die erste Anlage.
  if (data.idempotency_key !== undefined) {
    const earlier = await earlierCreation(
      tx,
      data.idempotency_key,
      'menu_choice_group.created',
      (payload) => {
        const p = MenuChoiceGroupCreatedPayloadSchema.safeParse(payload);
        // Eine Kopie aus „Übernehmen von“ ist keine Anlage, auch am selben Gericht.
        return p.success && p.data.from_item_id === undefined
          ? { owner: p.data.item_id, id: p.data.group_id }
          : undefined;
      },
      data.item_id,
    );
    if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
    if (earlier !== undefined) return { ok: true, groupId: earlier };
  }

  if ((await activeGroupCount(tx, data.item_id)) >= MAX_CHOICE_GROUPS) {
    return { ok: false, error: 'too_many_groups' };
  }
  const inserted = await insertGroup(
    tx,
    data.item_id,
    data,
    await nextGroupOrder(tx, data.item_id),
    deps,
  );
  if (inserted === 'name_taken') return { ok: false, error: 'name_taken' };

  const event = await appendOrderEvent(tx, {
    type: 'menu_choice_group.created',
    actor: data.actor,
    payload: {
      item_id: lower(data.item_id),
      group_id: inserted.groupId,
      choices: inserted.choices,
    },
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  assertRecorded(event, 'createMenuChoiceGroup: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, groupId: inserted.groupId };
}

export async function renameMenuChoiceGroup(
  tx: Tx,
  input: RenameMenuChoiceGroupInput,
  _deps: Clock,
): Promise<MenuChoiceCommandResult> {
  const parsed = RenameMenuChoiceGroupInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_choices').ok) return { ok: false, error: 'forbidden' };
  const group = await lockOpenGroup(tx, data.group_id);
  if (group === undefined) return { ok: false, error: 'not_found' };

  const current = await tx.execute<{ name: string }>(sql`
    select name from menu_item_choice_groups where id = ${data.group_id} and tenant_id = ${TENANT}
  `);
  if (current.rows[0]?.name === data.name) return { ok: true, changed: false };

  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(sql`
        update menu_item_choice_groups set name = ${data.name}
         where id = ${data.group_id} and tenant_id = ${TENANT} and archived_at is null
      `);
      assertAffected(upd, CHOICE_INVARIANT_MESSAGE);
    });
  } catch (error) {
    if (isUniqueViolation(error, GROUP_NAME_UNIQUE_INDEX))
      return { ok: false, error: 'name_taken' };
    throw error;
  }
  await appendOrderEvent(tx, {
    type: 'menu_choice_group.renamed',
    actor: data.actor,
    payload: { item_id: group.item_id, group_id: lower(data.group_id) },
  });
  return { ok: true, changed: true };
}

export async function archiveMenuChoiceGroup(
  tx: Tx,
  input: MenuChoiceGroupActionInput,
  deps: Clock,
): Promise<MenuChoiceCommandResult> {
  const parsed = MenuChoiceGroupActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_choices').ok) return { ok: false, error: 'forbidden' };

  const res = await tx.execute<{
    item_id: string;
    archived_at: Date | null;
    item_archived_at: Date | null;
  }>(sql`
    select g.item_id, g.archived_at, m.archived_at as item_archived_at
      from menu_item_choice_groups g
      join menu_items m on m.id = g.item_id and m.tenant_id = g.tenant_id
     where g.id = ${data.group_id} and g.tenant_id = ${TENANT}
       for update of g
  `);
  const row = res.rows[0];
  if (row === undefined || row.item_archived_at !== null) return { ok: false, error: 'not_found' };
  if (row.archived_at !== null) return { ok: true, changed: false };

  // Die Optionen bleiben, wie sie sind: Ohne aktive Gruppe bietet die Karte sie nicht an.
  const upd = await tx.execute(sql`
    update menu_item_choice_groups set archived_at = ${deps.now()}
     where id = ${data.group_id} and tenant_id = ${TENANT} and archived_at is null
  `);
  assertAffected(upd, CHOICE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_choice_group.archived',
    actor: data.actor,
    payload: { item_id: row.item_id, group_id: lower(data.group_id) },
  });
  return { ok: true, changed: true };
}

export async function createMenuChoice(
  tx: Tx,
  input: CreateMenuChoiceInput,
  deps: IdSource,
): Promise<CreateMenuChoiceResult> {
  const parsed = CreateMenuChoiceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_choices').ok) return { ok: false, error: 'forbidden' };
  const group = await lockOpenGroup(tx, data.group_id);
  if (group === undefined) return { ok: false, error: 'not_found' };

  if (data.idempotency_key !== undefined) {
    const earlier = await earlierCreation(
      tx,
      data.idempotency_key,
      'menu_choice.created',
      (payload) => {
        const p = MenuChoiceCreatedPayloadSchema.safeParse(payload);
        return p.success ? { owner: p.data.group_id, id: p.data.choice_id } : undefined;
      },
      data.group_id,
    );
    if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
    if (earlier !== undefined) return { ok: true, choiceId: earlier };
  }

  const stand = await tx.execute<{ n: string | number; next: string | number }>(sql`
    select count(*) filter (where archived_at is null) as n, coalesce(max(sort_order) + 1, 0) as next
      from menu_item_choices
     where tenant_id = ${TENANT} and group_id = ${data.group_id}
  `);
  if (Number(stand.rows[0]?.n ?? 0) >= MAX_CHOICES_PER_GROUP) {
    return { ok: false, error: 'too_many_choices' };
  }

  const choiceId = deps.newId();
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into menu_item_choices (id, tenant_id, item_id, group_id, name, surcharge_cents, sort_order)
        values (${choiceId}, ${TENANT}, ${group.item_id}, ${data.group_id}, ${data.name},
                ${data.surcharge_cents}, ${Number(stand.rows[0]?.next ?? 0)})
      `);
    });
  } catch (error) {
    if (isUniqueViolation(error, CHOICE_NAME_UNIQUE_INDEX))
      return { ok: false, error: 'name_taken' };
    throw error;
  }

  const event = await appendOrderEvent(tx, {
    type: 'menu_choice.created',
    actor: data.actor,
    payload: {
      item_id: group.item_id,
      group_id: lower(data.group_id),
      choice_id: choiceId,
      surcharge_cents: data.surcharge_cents,
    },
    ...(data.idempotency_key === undefined ? {} : { idempotency_key: data.idempotency_key }),
  });
  assertRecorded(event, 'createMenuChoice: Ereignis wurde nicht neu aufgezeichnet');
  return { ok: true, choiceId };
}

type LockedChoice = {
  readonly item_id: string;
  readonly group_id: string;
  readonly name: string;
  readonly surcharge_cents: string | number;
  readonly archived_at: Date | null;
};

// Sperrt erst die Gruppe der Option, dann die Option (dieselbe Reihenfolge wie Anlegen und Entfernen). `undefined`:
// unbekannt, fremd, die Gruppe ist entfernt oder das Gericht von der Karte genommen.
async function lockChoice(tx: Tx, choiceId: string): Promise<LockedChoice | undefined> {
  const groupId = await groupOfChoice(tx, choiceId);
  if (groupId === undefined) return undefined;
  if ((await lockOpenGroup(tx, groupId)) === undefined) return undefined;
  const res = await tx.execute<LockedChoice>(sql`
    select item_id, group_id, name, surcharge_cents, archived_at from menu_item_choices
     where id = ${choiceId} and tenant_id = ${TENANT} and group_id = ${groupId}
       for update
  `);
  return res.rows[0];
}

export async function updateMenuChoice(
  tx: Tx,
  input: UpdateMenuChoiceInput,
  _deps: Clock,
): Promise<MenuChoiceCommandResult> {
  const parsed = UpdateMenuChoiceInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_choices').ok) return { ok: false, error: 'forbidden' };
  const current = await lockChoice(tx, data.choice_id);
  // Es gibt kein Wiederherstellen: Eine entfernte Option ist fuer die Pflege weg.
  if (current === undefined || current.archived_at !== null) {
    return { ok: false, error: 'not_found' };
  }

  const from = Number(current.surcharge_cents);
  const name = data.name ?? current.name;
  const to = data.surcharge_cents ?? from;
  const nameChanged = name !== current.name;
  if (!nameChanged && to === from) return { ok: true, changed: false };

  try {
    await tx.transaction(async (sp) => {
      const upd = await sp.execute(sql`
        update menu_item_choices set name = ${name}, surcharge_cents = ${to}
         where id = ${data.choice_id} and tenant_id = ${TENANT} and archived_at is null
      `);
      assertAffected(upd, CHOICE_INVARIANT_MESSAGE);
    });
  } catch (error) {
    if (isUniqueViolation(error, CHOICE_NAME_UNIQUE_INDEX))
      return { ok: false, error: 'name_taken' };
    throw error;
  }
  await appendOrderEvent(tx, {
    type: 'menu_choice.updated',
    actor: data.actor,
    payload: {
      item_id: current.item_id,
      group_id: current.group_id,
      choice_id: lower(data.choice_id),
      name_changed: nameChanged,
      surcharge_from: from,
      surcharge_to: to,
    },
  });
  return { ok: true, changed: true };
}

export async function archiveMenuChoice(
  tx: Tx,
  input: MenuChoiceActionInput,
  deps: Clock,
): Promise<ArchiveMenuChoiceResult> {
  const parsed = MenuChoiceActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  if (!assertMenuEditRole(data.role, 'edit_choices').ok) return { ok: false, error: 'forbidden' };
  const current = await lockChoice(tx, data.choice_id);
  if (current === undefined) return { ok: false, error: 'not_found' };
  if (current.archived_at !== null) return { ok: true, changed: false };

  // Unter der Sperre der Gruppe gezaehlt: Keine zweite Entfernung dieser Gruppe laeuft dazwischen.
  const others = await tx.execute<{ n: string | number }>(sql`
    select count(*) as n from menu_item_choices
     where tenant_id = ${TENANT} and group_id = ${current.group_id} and archived_at is null
       and id <> ${data.choice_id}
  `);
  if (Number(others.rows[0]?.n ?? 0) === 0) return { ok: false, error: 'last_choice' };

  const upd = await tx.execute(sql`
    update menu_item_choices set archived_at = ${deps.now()}
     where id = ${data.choice_id} and tenant_id = ${TENANT} and archived_at is null
  `);
  assertAffected(upd, CHOICE_INVARIANT_MESSAGE);
  await appendOrderEvent(tx, {
    type: 'menu_choice.archived',
    actor: data.actor,
    payload: {
      item_id: current.item_id,
      group_id: current.group_id,
      choice_id: lower(data.choice_id),
    },
  });
  return { ok: true, changed: true };
}

// Die Kopie zu einem Schluessel. `other`: Der Schluessel gehoert zu einem anderen Ereignis, einem anderen Ziel oder
// einer anderen Quelle.
async function earlierCopy(
  tx: Tx,
  key: string,
  itemId: string,
  fromItemId: string,
): Promise<readonly string[] | 'other' | undefined> {
  const res = await tx.execute<{ type: string; payload: unknown }>(sql`
    select type, payload from order_events
     where tenant_id = ${TENANT} and idempotency_key = ${key} limit 1
  `);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.type !== 'menu_choice_group.created') return 'other';
  const p = MenuChoiceGroupCreatedPayloadSchema.safeParse(row.payload);
  if (
    !p.success ||
    p.data.copied_group_ids === undefined ||
    p.data.item_id !== lower(itemId) ||
    p.data.from_item_id !== lower(fromItemId)
  ) {
    return 'other';
  }
  return p.data.copied_group_ids;
}

type SourceRow = {
  readonly group_id: string;
  readonly group_name: string;
  readonly choice_name: string;
  readonly surcharge_cents: string | number;
};

export async function copyMenuChoiceGroups(
  tx: Tx,
  input: CopyMenuChoiceGroupsInput,
  deps: IdSource,
): Promise<CopyMenuChoiceGroupsResult> {
  const parsed = CopyMenuChoiceGroupsInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!assertMenuEditRole(data.role, 'edit_choices').ok) return { ok: false, error: 'forbidden' };
  // Von sich selbst uebernehmen hiesse: jeden Namen doppelt.
  if (lower(data.item_id) === lower(data.from_item_id)) {
    return { ok: false, error: 'invalid_input' };
  }
  if (!(await lockOpenItem(tx, data.item_id))) return { ok: false, error: 'not_found' };

  // Erst unter der Sperre des Ziels: Eine gleichzeitige Wiederholung sieht so die erste Kopie.
  if (data.idempotency_key !== undefined) {
    const earlier = await earlierCopy(tx, data.idempotency_key, data.item_id, data.from_item_id);
    if (earlier === 'other') return { ok: false, error: 'idempotency_key_reused' };
    if (earlier !== undefined) return { ok: true, groupIds: earlier };
  }

  // Die Quelle wird nur gelesen, nicht gesperrt: Zwei gleichzeitige Uebernahmen in Gegenrichtung warten so nie
  // aufeinander. Gelesen wird der festgeschriebene Stand.
  const source = await tx.execute<{ archived_at: Date | null }>(sql`
    select archived_at from menu_items where id = ${data.from_item_id} and tenant_id = ${TENANT}
  `);
  const sourceRow = source.rows[0];
  if (sourceRow === undefined || sourceRow.archived_at !== null) {
    return { ok: false, error: 'not_found' };
  }

  const rows = await tx.execute<SourceRow>(sql`
    select g.id as group_id, g.name as group_name, c.name as choice_name, c.surcharge_cents
      from menu_item_choice_groups g
      join menu_item_choices c on c.group_id = g.id and c.item_id = g.item_id and c.tenant_id = g.tenant_id
     where g.tenant_id = ${TENANT} and g.item_id = ${data.from_item_id}
       and g.archived_at is null and c.archived_at is null
     order by g.sort_order, g.id, c.sort_order, c.id
  `);
  const groups: { name: string; choices: { name: string; surcharge_cents: number }[] }[] = [];
  let last: string | undefined;
  for (const row of rows.rows) {
    if (row.group_id !== last) {
      groups.push({ name: row.group_name, choices: [] });
      last = row.group_id;
    }
    groups.at(-1)?.choices.push({
      name: row.choice_name,
      surcharge_cents: Number(row.surcharge_cents),
    });
  }
  if (groups.length === 0) return { ok: false, error: 'nothing_to_copy' };
  if ((await activeGroupCount(tx, data.item_id)) + groups.length > MAX_CHOICE_GROUPS) {
    return { ok: false, error: 'too_many_groups' };
  }

  // Alles oder nichts: Ein SAVEPOINT um die ganze Kopie; scheitert ein Name, ist auch nichts davor geschrieben.
  let sortOrder = await nextGroupOrder(tx, data.item_id);
  const copied: { groupId: string; choices: { choice_id: string; surcharge_cents: number }[] }[] =
    [];
  const NAME_TAKEN = new Error('name_taken');
  try {
    await tx.transaction(async (sp) => {
      for (const group of groups) {
        const inserted = await insertGroup(sp, data.item_id, group, sortOrder, deps);
        if (inserted === 'name_taken') throw NAME_TAKEN;
        copied.push(inserted);
        sortOrder += 1;
      }
    });
  } catch (error) {
    if (error === NAME_TAKEN) return { ok: false, error: 'name_taken' };
    throw error;
  }

  const groupIds = copied.map((g) => g.groupId);
  for (const [index, group] of copied.entries()) {
    // Der Schluessel ist je Tenant eindeutig und steht deshalb nur am ersten Ereignis, mit allen Gruppen der Kopie.
    const first = index === 0 && data.idempotency_key !== undefined;
    const event = await appendOrderEvent(tx, {
      type: 'menu_choice_group.created',
      actor: data.actor,
      payload: {
        item_id: lower(data.item_id),
        group_id: group.groupId,
        choices: group.choices,
        from_item_id: lower(data.from_item_id),
        ...(first ? { copied_group_ids: groupIds } : {}),
      },
      ...(first && data.idempotency_key !== undefined
        ? { idempotency_key: data.idempotency_key }
        : {}),
    });
    if (first)
      assertRecorded(event, 'copyMenuChoiceGroups: Ereignis wurde nicht neu aufgezeichnet');
  }
  return { ok: true, groupIds };
}
