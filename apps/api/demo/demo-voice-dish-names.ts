import {
  seedCategory,
  seedItem,
  seedMenu,
  seedOpeningHours,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import type { CheckCall } from '@fluvo/module-voice';
import type { MenuItemCheck, OrderCheckAnswer } from '@fluvo/schemas';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Teil der Vorfuehrung „Anrufmanager KI: Prüf-Funktionen“: Echte Karten fuehren „Vesuvio“ in der Kategorie „Pizza“,
// der Gast sagt „Pizza Vesuvio“ oder die Nummer. Ein eigenes Restaurant mit so einer Karte, alles erfunden.

const PIZZAS = [
  { name: 'Vesuvio', itemNumber: '29' },
  { name: 'Rustica', itemNumber: '23a' },
  { name: 'Pizza Rustica Spezial', itemNumber: '23b' },
  { name: 'Capri', itemNumber: '30' },
  { name: 'Tonnara', itemNumber: '31' },
  { name: 'Ortolana', itemNumber: '32' },
] as const;

interface Asked {
  readonly answer: OrderCheckAnswer;
}
interface Tools<A extends Asked> {
  ask(tenantId: string, call: CheckCall): Promise<A>;
  line(ui: DemoUi, asked: A, ok: boolean): void;
}

const isDish = (name: string) => (result: MenuItemCheck) =>
  result.outcome === 'found' && result.item_name === name;

// Den Namen gibt es zweimal, deshalb hoert der Gast ihn mit der Kategorie.
const RUSTICA_PIZZA = 'Pizza Rustica';

const CALLS: readonly (readonly [string, (result: MenuItemCheck) => boolean])[] = [
  ['Pizza Vesuvio', isDish('Vesuvio')],
  ['eine Vesuviopizza', isDish('Vesuvio')],
  ['Neunundzwanzig', isDish('Vesuvio')],
  ['Pizza Nummer dreiundzwanzig a', isDish(RUSTICA_PIZZA)],
  ['Pizza Rustica', isDish(RUSTICA_PIZZA)],
  ['Rustica', (result) => result.outcome === 'ambiguous'],
  ['Pizza', (result) => result.outcome === 'kind_only'],
  // Spinat gibt es nur als Pizzabrötchen: Das ist keine Pizza.
  ['Pizza Spinat', (result) => result.outcome === 'not_found'],
  ['Pizzabrötchen Spinat', isDish('Spinat')],
];

export async function demoDishNames<A extends Asked>(
  migrator: Migrator,
  ui: DemoUi,
  { ask, line }: Tools<A>,
): Promise<void> {
  const { id } = await seedTenant(migrator, { name: 'Pizzeria Telefon C (erfunden)' });
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await seedOpeningHours(migrator, id, { weekday, openTime: '11:00', closeTime: '22:00' });
  }
  const menuId = await seedMenu(migrator, id);
  const pizza = await seedCategory(migrator, id, menuId, { name: 'Pizza', sortOrder: 0 });
  const pasta = await seedCategory(migrator, id, menuId, { name: 'Pasta', sortOrder: 1 });
  const breads = await seedCategory(migrator, id, menuId, { name: 'Pizzabrötchen', sortOrder: 2 });
  const dishes = [
    ...PIZZAS.map((dish) => ({ ...dish, category: pizza })),
    { name: 'Rustica', itemNumber: '40', category: pasta },
    { name: 'Spinat', itemNumber: '50', category: breads },
  ];
  for (const { category, ...dish } of dishes) {
    const itemId = await seedItem(migrator, id, category, dish);
    await seedVariant(migrator, id, itemId, { name: 'Standard', priceCents: 900 });
  }

  ui.print(
    '\n   Pizzeria Telefon C (erfunden) führt „Vesuvio“ (Nr. 29) und „Rustica“ (Nr. 23a) in der Kategorie Pizza,\n' +
      '   dazu „Pizza Rustica Spezial“, drei weitere Pizzen, eine „Rustica“ bei Pasta und Pizzabrötchen „Spinat“. Der Gast sagt:',
  );
  for (const [query, expected] of CALLS) {
    const asked = await ask(id, { name: 'check_menu_item', args: { query } });
    const { answer } = asked;
    ui.print(`   „${query}“`);
    line(ui, asked, answer.ok && answer.tool === 'check_menu_item' && expected(answer.result));
  }
}
