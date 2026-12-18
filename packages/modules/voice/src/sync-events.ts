import { sql, type Tx } from '@fluvo/db';
import {
  MenuItemPricePayloadSchema,
  OrderEventTypeSchema,
  type DispatchedEvent,
  type OrderEventType,
  type VoiceAgentRole,
} from '@fluvo/schemas';

// Kartenereignisse und der Abgleich mit dem Anbieter (ADR 0068 Punkt 6): Jede Art, die ein Kartenbefehl schreibt, ist
// fest eingeteilt. `mark`: Sie kann die Namen ändern, die die KI hören soll; der Abgleich-Stand wird markiert. `ignore`:
// Preis, Verfügbarkeit, Allergene, Steuersatz und Ähnliches, was nie zum Anbieter geht. `mark_new_price`: Ein Preis
// markiert nur, wenn eine Größe eines Gerichts ihren ersten Preis bekommt (`from` leer) — erst dann trägt ein Gericht
// die Größe und ihr Name kommt in die Liste; ein geänderter Preis markiert nicht. Ist der Inhalt nicht lesbar, wird
// markiert: Ein Abgleich zu viel schadet nicht, einer zu wenig schon. Markiert wird nur, in der Transaktion des
// Verteilers und ohne Netz; abgeglichen wird gebündelt im Takt.

export type MenuEventType = Extract<OrderEventType, `menu_${string}` | `menu.${string}`>;
export type MenuEventEffect = 'mark' | 'ignore' | 'mark_new_price';

// Vollständig über alle Kartenarten: Eine neue Art im Kern lässt die Typprüfung scheitern, bis sie eingeteilt ist.
const EFFECTS: Readonly<Record<MenuEventType, MenuEventEffect>> = {
  'menu_item.created': 'mark',
  'menu_item.archived': 'mark',
  'menu_item.restored': 'mark',
  'menu_item.details_changed': 'mark',
  'menu_item.price_removed': 'mark',
  'menu_item.price_size_assigned': 'mark',
  'menu_item.price_changed': 'mark_new_price',
  'menu_item.allergens_changed': 'ignore',
  'menu_item.tax_rate_changed': 'ignore',
  'menu_item.availability_changed': 'ignore',
  'menu_ingredient.created': 'ignore',
  'menu_ingredient.updated': 'ignore',
  'menu_ingredient.archived': 'ignore',
  'menu_option.created': 'mark',
  'menu_option.archived': 'mark',
  'menu_option.restored': 'mark',
  'menu_option.price_changed': 'ignore',
  'menu_category.created': 'mark',
  'menu_category.renamed': 'mark',
  'menu_category.archived': 'mark',
  'menu_category.moved': 'ignore',
  'menu_category_size.created': 'mark',
  'menu_category_size.renamed': 'mark',
  'menu_category_size.archived': 'mark',
  'menu_category_size.moved': 'ignore',
  'menu_choice_group.created': 'mark',
  'menu_choice_group.renamed': 'mark',
  'menu_choice_group.archived': 'mark',
  'menu_choice.created': 'mark',
  'menu_choice.updated': 'mark',
  'menu_choice.archived': 'mark',
  'menu.imported': 'mark',
  'menu_offer.created': 'mark',
  'menu_offer.updated': 'mark',
  'menu_offer.active_changed': 'mark',
  'menu_offer.archived': 'mark',
};

export function isMenuEventType(type: OrderEventType): type is MenuEventType {
  return Object.hasOwn(EFFECTS, type);
}

export function menuEventEffect(type: MenuEventType): MenuEventEffect {
  return EFFECTS[type];
}

// Die Arten, die markieren können, in der Reihenfolge des Schemas.
export function markedMenuEventTypes(): readonly MenuEventType[] {
  return OrderEventTypeSchema.options.filter(
    (type): type is MenuEventType => isMenuEventType(type) && EFFECTS[type] !== 'ignore',
  );
}

// Ob ein Ereignis den Abgleich-Stand markiert: nach seiner Art und, bei einem Preis, nach seinem Inhalt.
export function marksMenuEvent(event: Pick<DispatchedEvent, 'type' | 'payload'>): boolean {
  if (!isMenuEventType(event.type)) return false;
  const effect = EFFECTS[event.type];
  if (effect !== 'mark_new_price') return effect === 'mark';
  const price = MenuItemPricePayloadSchema.safeParse(event.payload);
  return !price.success || price.data.from === null;
}

// Prüft, dass das Ereignis zum Restaurant der Transaktion gehört, und wirft sonst. Gilt nur für die Transaktion des
// Verteilers, also das Restaurant, unter dem sie läuft; ein Ereignis eines anderen Restaurants ist ein Fehler der
// Zustellung.
async function assertOwnTenant(tx: Tx, event: DispatchedEvent, where: string): Promise<void> {
  const scope = await tx.execute<{ tenant_id: string }>(
    sql`select current_setting('app.tenant_id') as tenant_id`,
  );
  if (scope.rows[0]?.tenant_id !== event.tenant_id) {
    throw new Error(`${where}: event of another tenant`);
  }
}

// Markiert den Abgleich-Stand des Agenten einer Rolle als zu prüfen. Zähler hoch, damit ein gleichzeitig laufender
// Abgleich die Änderung sieht. Eine verspätete Zustellung eines älteren Ereignisses schiebt die letzte Änderung nie
// zurück, zieht aber den Beginn des offenen Abgleichs vor. Die Zeit der letzten Buchung folgt dem Ereignis, nie der Uhr
// der Datenbank, und rückt nie zurück. Ein aufgegebener oder widerrufener Stand bleibt, wie er ist. Ohne Agent dieser
// Rolle geschieht nichts.
async function markRole(tx: Tx, occurredAt: string, role: VoiceAgentRole): Promise<void> {
  const occurred = sql`${occurredAt}::timestamptz`;
  await tx.execute(
    sql`update voice_agent_syncs
           set change_seq = change_seq + 1, status = 'pending',
               changed_at = greatest(coalesce(changed_at, ${occurred}), ${occurred}),
               pending_since = least(coalesce(pending_since, ${occurred}), ${occurred}),
               updated_at = greatest(updated_at, ${occurred})
         where tenant_id = current_setting('app.tenant_id')::uuid and status in ('pending', 'synced')
           and voice_agent_id in (
             select id from voice_agents
              where tenant_id = current_setting('app.tenant_id')::uuid and role = ${role})`,
  );
}

// Handler am Verteiler für Kartenereignisse: markiert nur den Stand des Bestell-Agenten (die Karte geht nur in ihn).
export async function markVoiceSyncForMenuChange(tx: Tx, event: DispatchedEvent): Promise<void> {
  await assertOwnTenant(tx, event, 'markVoiceSyncForMenuChange');
  if (!marksMenuEvent(event)) return;
  await markRole(tx, event.occurred_at, 'order');
}

// Handler am Verteiler für eine neue zweite Nummer: markiert nur den Stand des Notfall-Agenten, der die Nummer fest
// trägt. Ohne Notfall-Agent geschieht nichts. Läuft auch ohne Einstellungen für den Abgleich.
export async function markVoiceSyncForTransferPhoneChange(
  tx: Tx,
  event: DispatchedEvent,
): Promise<void> {
  await assertOwnTenant(tx, event, 'markVoiceSyncForTransferPhoneChange');
  await markRole(tx, event.occurred_at, 'fallback');
}
