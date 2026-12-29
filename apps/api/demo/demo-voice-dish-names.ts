import {
  seedCategory,
  seedIntakeTablet,
  seedItem,
  seedMenu,
  seedOpeningHours,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import { createCallRepeats, type CallRepeats, type CheckCall } from '@fluvo/module-voice';
import type { MenuItemCheck, OrderCheckAnswer } from '@fluvo/schemas';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Teil der Vorfuehrung „Anrufmanager KI: Prüf-Funktionen“: Echte Karten fuehren „Vesuvio“ in der Kategorie „Pizza“,
// der Gast sagt „Pizza Vesuvio“, die Nummer oder beides, gebeugt oder verhoert. Dazu ein Gespraech, das nicht vorankommt.
// Ein eigenes Restaurant mit so einer Karte, alles erfunden.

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
  ask(tenantId: string, call: CheckCall, callerPhone?: null, repeats?: CallRepeats): Promise<A>;
  line(ui: DemoUi, asked: A, ok: boolean): void;
}

const isDish = (name: string) => (result: MenuItemCheck) =>
  result.outcome === 'found' && result.item_name === name;

const isSimilarTo = (name: string) => (result: MenuItemCheck) =>
  result.outcome === 'similar' && result.candidates[0]?.name === name;

const inSize = (name: string, size: string) => (result: MenuItemCheck) =>
  isDish(name)(result) && result.outcome === 'found' && result.variant_name === size;

const MIXED_SALAD = 'Gemischter Salat';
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
  // Wie Gäste wirklich reden: andere Endungen, Nummer und Name zusammen, Füllwörter.
  ['ich hätte gern einen gemischten Salat', isDish(MIXED_SALAD)],
  ['Nummer einundsechzig, gemischter Salat', isDish(MIXED_SALAD)],
  ['den gemischten Salat, Nummer fruchtig', isDish(MIXED_SALAD)],
  ['zwei Tonnara bitte', isDish('Tonnara')],
  // Nummer und Name von zwei Gerichten: Die KI fragt, welches.
  ['Nummer 29 Capri', (result) => result.outcome === 'ambiguous'],
  // Verhört: immer nur die Rückfrage, nie still übernommen.
  ['Pizza Vesufio', isSimilarTo('Vesuvio')],
  ['Ordolana', isSimilarTo('Ortolana')],
  // Auch die Sorte verhört: Die Rückfrage nennt sie.
  ['die Pisek Vesuvio', isSimilarTo('Pizza Vesuvio')],
  ['Pisek Edna in kleiner', isSimilarTo('Pizza Etna')],
  ['vegane Vesuvio', (result) => result.outcome === 'not_found'],
  // Die Größe im selben Atemzug.
  ['Pizza Etna in klein', inSize('Etna', 'klein')],
  ['die Etna als große', inSize('Etna', 'groß')],
];

const SIZES = ['Family', 'Party 60 x 40 cm'] as const;
const SPOKEN_SIZES = [
  ['die Familiengröße', 'Family'],
  ['die Partygröße', 'Party 60 x 40 cm'],
  ['sechzig mal vierzig', 'Party 60 x 40 cm'],
] as const;

export async function demoDishNames<A extends Asked>(
  migrator: Migrator,
  ui: DemoUi,
  { ask, line }: Tools<A>,
): Promise<void> {
  const { id } = await seedTenant(migrator, { name: 'Pizzeria Telefon C (erfunden)' });
  await seedIntakeTablet(migrator, id);
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await seedOpeningHours(migrator, id, { weekday, openTime: '11:00', closeTime: '22:00' });
  }
  const menuId = await seedMenu(migrator, id);
  const pizza = await seedCategory(migrator, id, menuId, { name: 'Pizza', sortOrder: 0 });
  const pasta = await seedCategory(migrator, id, menuId, { name: 'Pasta', sortOrder: 1 });
  const breads = await seedCategory(migrator, id, menuId, { name: 'Pizzabrötchen', sortOrder: 2 });
  const salads = await seedCategory(migrator, id, menuId, { name: 'Salate', sortOrder: 3 });
  const trays = await seedCategory(migrator, id, menuId, { name: 'Bleche', sortOrder: 4 });
  const dishes = [
    ...PIZZAS.map((dish) => ({ ...dish, category: pizza })),
    { name: 'Rustica', itemNumber: '40', category: pasta },
    { name: 'Spinat', itemNumber: '50', category: breads },
    { name: MIXED_SALAD, itemNumber: '61', category: salads },
  ];
  for (const { category, ...dish } of dishes) {
    const itemId = await seedItem(migrator, id, category, dish);
    await seedVariant(migrator, id, itemId, { name: 'Standard', priceCents: 900 });
  }
  const etna = await seedItem(migrator, id, pizza, { name: 'Etna', itemNumber: '33' });
  for (const [sortOrder, name] of ['klein', 'groß'].entries()) {
    await seedVariant(migrator, id, etna, { name, priceCents: 800 + 200 * sortOrder, sortOrder });
  }
  const tray = await seedItem(migrator, id, trays, { name: 'Blech Vulkano' });
  for (const [sortOrder, name] of SIZES.entries()) {
    await seedVariant(migrator, id, tray, { name, priceCents: 2000 + 500 * sortOrder, sortOrder });
  }

  ui.print(
    '\n   Pizzeria Telefon C (erfunden) führt „Vesuvio“ (Nr. 29) und „Rustica“ (Nr. 23a) in der Kategorie Pizza,\n' +
      '   dazu „Pizza Rustica Spezial“, drei weitere Pizzen, „Etna“ in klein und groß, eine „Rustica“ bei Pasta,\n' +
      '   Pizzabrötchen „Spinat“ und „Gemischter Salat“ (Nr. 61). Der Gast sagt:',
  );
  for (const [query, expected] of CALLS) {
    const asked = await ask(id, { name: 'check_menu_item', args: { query } });
    const { answer } = asked;
    ui.print(`   „${query}“`);
    line(ui, asked, answer.ok && answer.tool === 'check_menu_item' && expected(answer.result));
  }

  ui.print(
    '\n   „Blech Vulkano“ gibt es als „Family“ und „Party 60 x 40 cm“. Der Gast sagt zur Größe:',
  );
  for (const [size, expected] of SPOKEN_SIZES) {
    const asked = await ask(id, {
      name: 'check_menu_item',
      args: { query: 'Blech Vulkano', size },
    });
    ui.print(`   „${size}“`);
    line(ui, asked, answerOf(asked)?.variant_name === expected);
  }

  ui.print(
    '\n   Ein Gespräch kommt nicht voran: zweimal ein ungültiger Aufruf, dann dreimal dieselbe Frage:',
  );
  const repeats = createCallRepeats().of(id, 'demo-loop');
  const again = (args: unknown) => ask(id, { name: 'check_menu_item', args }, null, repeats);
  for (const nextStep of ['retry_call', 'ask_which_item'] as const) {
    const asked = await again({ gericht: 'Vesuvio' });
    line(ui, asked, !asked.answer.ok && asked.answer.next_step === nextStep);
  }
  const said = new Set<string>();
  for (const sentences of [1, 1, 2]) {
    const asked = await again({ query: 'Blech Vulkano', size: 'die runde' });
    said.add(asked.answer.say);
    line(ui, asked, said.size === sentences);
  }
}

function answerOf({ answer }: Asked) {
  return answer.ok && answer.tool === 'check_menu_item' && answer.result.outcome === 'found'
    ? answer.result
    : undefined;
}
