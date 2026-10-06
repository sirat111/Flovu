import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  CreateMenuItemInputSchema,
  MenuItemActionInputSchema,
  SetAvailabilityInputSchema,
  UpdateMenuItemInputSchema,
  type CreateMenuItemInput,
  type MenuItemActionInput,
  type SetAvailabilityInput,
  type UpdateMenuItemInput,
} from '@fluvo/schemas';
import { assertMenuEditRole, type MenuEditAction } from './menu-edit-role.js';
import { resolveItemVariants } from './variants.js';

// Orchestrierende Kern-Befehle der Kartenpflege (AP-018, ADR 0020). Jeder Befehl bekommt die
// Transaktion `tx`, die Uhr `now` und (fuers Anlegen) den ID-Erzeuger `newId` HEREINGEREICHT; den
// Tenant setzt der Aufrufer ueber `withTenant` (der Kontext steckt in `app.tenant_id`). Geschrieben
// wird ueber den `tx`; Ereignisse laufen ausschliesslich ueber `appendOrderEvent` und IMMER erst nach
// bestaetigter Aenderung in derselben `tx`.
//
// NEBENLAEUFIGKEIT (Phase 4 Runde 2): Jeder aendernde Befehl sperrt die betroffene Artikelzeile am
// Anfang mit `select … for update` (bei Preisaenderung zusaetzlich die Varianten-Zeilen, nach id
// geordnet gegen Deadlocks). Eine zweite gleichzeitige Transaktion blockiert dort, bis die erste
// committet, und sieht dann den neuen Zustand → wirkungslos. Zusaetzlich sind die UPDATEs bedingt
// (`where archived_at is null` usw.) und werden per `rowCount` geprueft (Tiefenverteidigung); ein
// Ereignis entsteht NUR bei tatsaechlicher Aenderung.
//
// Das Ergebnis von `appendOrderEvent` ist hier bedeutungslos: Karten-Ereignisse tragen keinen
// `idempotency_key` und keine `order_id`, also gibt es weder ein `already_recorded` noch eine `seq`.
// Die Idempotenz steckt in der Zustandspruefung (changed) oben, nicht im Event-Writer.
//
// Die GESAMTE Eingabe wird am Eingang mit dem Zod-Schema (`.strict()`) geprueft → ungueltig liefert
// `invalid_input`, nichts wird geschrieben. Erwartbare Faelle sind typisierte Ergebnisse (kein
// Werfen): `forbidden`, `not_found` (unbekannte/fremde ID; fremd ist wegen RLS wie unbekannt),
// `price_missing`. Keine Personendaten in Payloads — nur IDs und betriebliche Werte.

export interface Clock {
  readonly now: () => Date;
}
export interface IdSource {
  readonly newId: () => string;
}

const TENANT = sql`current_setting('app.tenant_id')::uuid`;

// Betroffene Zeilenzahl eines UPDATE/INSERT (node-postgres QueryResult.rowCount). Optional typisiert,
// damit kein `as`-Cast noetig ist; fehlt der Wert, zaehlt 0.
function rowCountOf(res: { readonly rowCount?: number | null }): number {
  return res.rowCount ?? 0;
}

// Unter der `for update`-Sperre MUSS ein bedingtes UPDATE bei beabsichtigter Aenderung genau eine
// Zeile treffen. 0 Zeilen hiesse: der Zustand hat sich trotz gehaltener Sperre geaendert — eine
// verletzte Invariante. Dann laut werfen (unerwartet), statt still nichts zu tun. Die bedingten
// WHERE-Klauseln bleiben als Tiefenverteidigung. Meldung ohne Personendaten (nur IDs waeren hier
// ohnehin nicht dabei).
function assertAffected(count: number): void {
  if (count === 0) {
    throw new Error('Kartenänderung trotz Zeilensperre ohne Wirkung (Invariante verletzt)');
  }
}

export type CreateMenuItemResult =
  | { readonly ok: true; readonly itemId: string; readonly variantIds: readonly string[] }
  | {
      readonly ok: false;
      readonly error: 'price_missing' | 'forbidden' | 'invalid_input' | 'not_found';
    };

// Gemeinsames Ergebnis der aendernden Befehle: bei Erfolg zeigt `changed`, ob tatsaechlich etwas
// geaendert wurde (Zielzustand/Idempotenz: doppelte Aktion → `changed:false`, kein Ereignis).
export type MenuItemCommandResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

export async function createMenuItem(
  tx: Tx,
  input: CreateMenuItemInput,
  deps: Clock & IdSource,
): Promise<CreateMenuItemResult> {
  const parsed = CreateMenuItemInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const guard = assertMenuEditRole(data.role, 'create');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  // Standardvariante-Invariante rein ermitteln: ohne jeden Preis entsteht keine Variante → der
  // Artikel wird nicht angelegt (FA-12: „ohne Preis kein Datensatz").
  const resolved = resolveItemVariants({
    variants: data.variants.map((v) => ({ name: v.name, price_cents: v.price_cents })),
    defaultPriceCents: data.default_price_cents ?? null,
  });
  if (resolved.length === 0) return { ok: false, error: 'price_missing' };

  // Rubrik muss zum eigenen Tenant gehoeren — sonst scheitert sonst der FK mit 23503 (fremd = wegen
  // RLS unsichtbar). Vorab pruefen → typisiertes `not_found`, kein geworfener Fehler.
  const category = await tx.execute<{ ok: number }>(
    sql`select 1 as ok from menu_categories where id = ${data.category_id}`,
  );
  if (category.rows[0] === undefined) return { ok: false, error: 'not_found' };

  const itemId = deps.newId();
  const allergens = data.allergens ?? [];
  await tx.execute(sql`
    insert into menu_items (id, tenant_id, category_id, name, tax_rate, allergens, available)
    values (${itemId}, ${TENANT}, ${data.category_id}, ${data.name}, ${data.tax_rate},
            ${JSON.stringify(allergens)}::jsonb, true)
  `);

  const variantIds: string[] = [];
  let sortOrder = 0;
  for (const variant of resolved) {
    const variantId = deps.newId();
    await tx.execute(sql`
      insert into menu_item_variants (id, tenant_id, item_id, name, price_cents, sort_order)
      values (${variantId}, ${TENANT}, ${itemId}, ${variant.name}, ${variant.price_cents}, ${sortOrder})
    `);
    variantIds.push(variantId);
    sortOrder += 1;
  }

  // Anfangs-Steuersatz/-Allergene im created-Ereignis festhalten (Audit-Historie, [FEST 7]).
  await appendOrderEvent(tx, {
    type: 'menu_item.created',
    actor: data.actor,
    payload: { item_id: itemId, variant_ids: variantIds, tax_rate: data.tax_rate, allergens },
  });
  return { ok: true, itemId, variantIds };
}

// Sperrt die Artikelzeile (SELECT … FOR UPDATE) und liefert `archived_at`; `undefined` = kein
// (eigener) Artikel. Die Sperre serialisiert gleichzeitige Befehle auf denselben Artikel.
async function lockArchivedAt(tx: Tx, itemId: string): Promise<Date | null | undefined> {
  const res = await tx.execute<{ archived_at: Date | null }>(
    sql`select archived_at from menu_items where id = ${itemId} for update`,
  );
  const row = res.rows[0];
  return row === undefined ? undefined : row.archived_at;
}

export async function archiveMenuItem(
  tx: Tx,
  input: MenuItemActionInput,
  deps: Clock,
): Promise<MenuItemCommandResult> {
  const parsed = MenuItemActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const guard = assertMenuEditRole(data.role, 'archive');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  const archivedAt = await lockArchivedAt(tx, data.item_id);
  if (archivedAt === undefined) return { ok: false, error: 'not_found' };
  if (archivedAt !== null) return { ok: true, changed: false };

  const upd = await tx.execute(
    sql`update menu_items set archived_at = ${deps.now()} where id = ${data.item_id} and archived_at is null`,
  );
  assertAffected(rowCountOf(upd));
  await appendOrderEvent(tx, {
    type: 'menu_item.archived',
    actor: data.actor,
    payload: { item_id: data.item_id },
  });
  return { ok: true, changed: true };
}

export async function restoreMenuItem(
  tx: Tx,
  input: MenuItemActionInput,
  _deps: Clock,
): Promise<MenuItemCommandResult> {
  const parsed = MenuItemActionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Wiederherstellen darf NUR der Inhaber (FA-12 Runde 59).
  const guard = assertMenuEditRole(data.role, 'restore');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  const archivedAt = await lockArchivedAt(tx, data.item_id);
  if (archivedAt === undefined) return { ok: false, error: 'not_found' };
  if (archivedAt === null) return { ok: true, changed: false };

  const upd = await tx.execute(
    sql`update menu_items set archived_at = null where id = ${data.item_id} and archived_at is not null`,
  );
  assertAffected(rowCountOf(upd));
  await appendOrderEvent(tx, {
    type: 'menu_item.restored',
    actor: data.actor,
    payload: { item_id: data.item_id },
  });
  return { ok: true, changed: true };
}

export async function setMenuItemAvailability(
  tx: Tx,
  input: SetAvailabilityInput,
  _deps: Clock,
): Promise<MenuItemCommandResult> {
  const parsed = SetAvailabilityInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  const guard = assertMenuEditRole(data.role, 'set_availability');
  if (!guard.ok) return { ok: false, error: 'forbidden' };

  const res = await tx.execute<{ available: boolean }>(
    sql`select available from menu_items where id = ${data.item_id} for update`,
  );
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };
  if (row.available === data.available) return { ok: true, changed: false };

  const upd = await tx.execute(
    sql`update menu_items set available = ${data.available} where id = ${data.item_id} and available <> ${data.available}`,
  );
  assertAffected(rowCountOf(upd));
  await appendOrderEvent(tx, {
    type: 'menu_item.availability_changed',
    actor: data.actor,
    payload: { item_id: data.item_id, available: data.available },
  });
  return { ok: true, changed: true };
}

// Mengenvergleich zweier Allergen-Listen (Reihenfolge egal) — keine Schein-Aenderung beim Umsortieren.
function sameAllergenSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
}

export async function updateMenuItem(
  tx: Tx,
  input: UpdateMenuItemInput,
  _deps: Clock,
): Promise<MenuItemCommandResult> {
  const parsed = UpdateMenuItemInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;

  // Rechte je angefragter Aenderungsart (alle nur Inhaber): Preis/Steuer/Allergene.
  const actions: MenuEditAction[] = [];
  if (data.variant_prices !== undefined && data.variant_prices.length > 0) {
    actions.push('change_price');
  }
  if (data.tax_rate !== undefined) actions.push('change_tax_rate');
  if (data.allergens !== undefined) actions.push('change_allergens');
  for (const action of actions) {
    if (!assertMenuEditRole(data.role, action).ok) return { ok: false, error: 'forbidden' };
  }

  // Artikelzeile sperren (serialisiert gleichzeitige Updates auf denselben Artikel).
  const itemRes = await tx.execute<{ tax_rate: string; allergens: readonly string[] }>(
    sql`select tax_rate, allergens from menu_items where id = ${data.item_id} for update`,
  );
  const item = itemRes.rows[0];
  if (item === undefined) return { ok: false, error: 'not_found' };

  // Varianten in deterministischer Reihenfolge (nach id) sperren und lesen → kein Deadlock, korrektes
  // `from` auch unter Nebenlaeufigkeit (die zweite Transaktion sieht den committeten Wert der ersten).
  const sorted = [...(data.variant_prices ?? [])].sort((a, b) =>
    a.variant_id < b.variant_id ? -1 : a.variant_id > b.variant_id ? 1 : 0,
  );
  const priceChanges: { variant_id: string; from: number; to: number }[] = [];
  for (const vp of sorted) {
    const vRes = await tx.execute<{ price_cents: string | number }>(
      sql`select price_cents from menu_item_variants where id = ${vp.variant_id} and item_id = ${data.item_id} for update`,
    );
    const current = vRes.rows[0];
    if (current === undefined) return { ok: false, error: 'not_found' };
    priceChanges.push({
      variant_id: vp.variant_id,
      from: Number(current.price_cents),
      to: vp.price_cents,
    });
  }

  let changed = false;

  for (const change of priceChanges) {
    if (change.from === change.to) continue;
    const upd = await tx.execute(
      sql`update menu_item_variants set price_cents = ${change.to} where id = ${change.variant_id} and price_cents = ${change.from}`,
    );
    assertAffected(rowCountOf(upd));
    await appendOrderEvent(tx, {
      type: 'menu_item.price_changed',
      actor: data.actor,
      payload: {
        item_id: data.item_id,
        variant_id: change.variant_id,
        from: change.from,
        to: change.to,
      },
    });
    changed = true;
  }

  if (data.tax_rate !== undefined && data.tax_rate !== item.tax_rate) {
    const upd = await tx.execute(
      sql`update menu_items set tax_rate = ${data.tax_rate} where id = ${data.item_id} and tax_rate = ${item.tax_rate}`,
    );
    assertAffected(rowCountOf(upd));
    await appendOrderEvent(tx, {
      type: 'menu_item.tax_rate_changed',
      actor: data.actor,
      payload: { item_id: data.item_id, from: item.tax_rate, to: data.tax_rate },
    });
    changed = true;
  }

  if (data.allergens !== undefined) {
    const before = [...item.allergens];
    // Mengenvergleich: Umsortieren ist keine Aenderung.
    if (!sameAllergenSet(before, data.allergens)) {
      // Artikelzeile ist bereits FOR UPDATE gesperrt → unbedingtes UPDATE ist hier sicher.
      await tx.execute(
        sql`update menu_items set allergens = ${JSON.stringify(data.allergens)}::jsonb where id = ${data.item_id}`,
      );
      await appendOrderEvent(tx, {
        type: 'menu_item.allergens_changed',
        actor: data.actor,
        payload: { item_id: data.item_id, from: before, to: data.allergens },
      });
      changed = true;
    }
  }

  return { ok: true, changed };
}

export interface OrderableMenuItem {
  readonly id: string;
  readonly name: string;
  readonly available: boolean;
}

// Karten-Leseabfrage fuer KI/Website/Annahme: filtert Archiviertes heraus (FA-12). „Momentan aus"
// bleibt sichtbar (mit available=false). Deterministische Reihenfolge: sort_order, dann id.
export async function listMenuForOrdering(tx: Tx): Promise<readonly OrderableMenuItem[]> {
  const res = await tx.execute<{ id: string; name: string; available: boolean }>(
    sql`select id, name, available from menu_items where archived_at is null order by sort_order, id`,
  );
  return res.rows.map((r) => ({ id: r.id, name: r.name, available: r.available }));
}
