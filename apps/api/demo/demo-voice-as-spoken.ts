import {
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedDeliveryZone,
  seedItem,
  seedVariant,
} from '@fluvo/db/testing';
import { createCallRepeats, type CallRepeats, type CheckCall } from '@fluvo/module-voice';
import type { MenuItemCheck, OrderCheckAnswer } from '@fluvo/schemas';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Teil der Vorfuehrung „Anrufmanager KI: Prüf-Funktionen“: Ort und Getraenk so, wie Gaeste sie sagen. Zwei Ortsteile auf
// einer Postleitzahl und Getraenke, deren Sorten nur als Auswahl auf der Karte stehen. Alles erfunden.

const CALLER = '+49 30 23125 081';
const POSTAL_CODE = '99171';
const NORTH = 'Demodorf-Nord';
const HOME = 'Demoheim';
const NORTH_HEARD = 'Demodorf Nord';
const UNKNOWN_DISTRICT = 'Neudorf';

interface Asked {
  readonly answer: OrderCheckAnswer;
}
interface Tools<A extends Asked> {
  ask(
    tenantId: string,
    call: CheckCall,
    callerPhone?: string | null,
    repeats?: CallRepeats,
  ): Promise<A>;
  line(ui: DemoUi, asked: A, ok: boolean): void;
}
interface Shop {
  readonly tenantId: string;
  readonly menuId: string;
  readonly contactName: string;
  readonly street: string;
}
interface Position {
  readonly item_id: string;
  readonly variant_id: string;
  readonly choice_ids?: readonly string[] | undefined;
}

export async function demoAsSpoken<A extends Asked>(
  migrator: Migrator,
  ui: DemoUi,
  shop: Shop,
  tools: Tools<A>,
): Promise<void> {
  await seedShop(migrator, shop);
  const drink = await showDrinks(ui, shop, tools);
  await showPlace(ui, shop, tools, drink);
}

async function seedShop(migrator: Migrator, { tenantId, menuId }: Shop): Promise<void> {
  for (const name of [NORTH, HOME]) {
    await seedDeliveryZone(migrator, tenantId, {
      name,
      postalCode: POSTAL_CODE,
      deliveryFeeCents: 200,
      minOrderCents: 0,
      deliveryTimeMinutes: 40,
    });
  }
  const category = await seedCategory(migrator, tenantId, menuId, { name: 'Kaltes', sortOrder: 8 });
  const pasta = await seedCategory(migrator, tenantId, menuId, { name: 'Pasta', sortOrder: 9 });
  const seedDish = async (
    dish: { readonly name: string; readonly taxRate: 'standard' | 'reduced' },
    group: { readonly name: string; readonly choices: readonly string[] } | undefined,
  ): Promise<void> => {
    const itemId = await seedItem(
      migrator,
      tenantId,
      dish.taxRate === 'standard' ? category : pasta,
      dish,
    );
    await seedVariant(migrator, tenantId, itemId, { name: 'Standard', priceCents: 300 });
    if (group === undefined) return;
    const groupId = await seedChoiceGroup(migrator, tenantId, itemId, { name: group.name });
    for (const [sortOrder, name] of group.choices.entries()) {
      await seedChoice(migrator, tenantId, { itemId, groupId, name, sortOrder });
    }
  };
  await seedDish(
    { name: 'Softdrink Dose', taxRate: 'standard' },
    { name: 'Sorte', choices: ['Cola', 'Orange'] },
  );
  await seedDish(
    { name: 'Softdrink Flasche', taxRate: 'standard' },
    { name: 'Sorte', choices: ['Cola', 'Zitrone'] },
  );
  await seedDish({ name: 'Mineralwasser', taxRate: 'standard' }, undefined);
  await seedDish(
    { name: 'Nudeln des Hauses', taxRate: 'reduced' },
    { name: 'Nudelsorte', choices: ['Penne', 'Spaghetti'] },
  );
}

async function showDrinks<A extends Asked>(
  ui: DemoUi,
  { tenantId }: Shop,
  { ask, line }: Tools<A>,
): Promise<Position> {
  ui.print(
    '\n   Getränke: Die Karte führt „Softdrink Dose“ (Cola, Orange), „Softdrink Flasche“ (Cola, Zitrone) und\n' +
      '   „Mineralwasser“. Der Gast nennt nur die Sorte:',
  );
  const check = async (
    said: string,
    args: Readonly<Record<string, unknown>>,
    expected: (result: MenuItemCheck) => boolean,
    repeats?: CallRepeats,
  ): Promise<MenuItemCheck | undefined> => {
    const asked = await ask(tenantId, { name: 'check_menu_item', args }, null, repeats);
    const { answer } = asked;
    const result = answer.ok && answer.tool === 'check_menu_item' ? answer.result : undefined;
    ui.print(`   ${said}`);
    line(ui, asked, result !== undefined && expected(result));
    return result;
  };
  const isFound = (item: string, choice?: string) => (result: MenuItemCheck) =>
    result.outcome === 'found' && result.item_name === item && result.choice_names?.[0] === choice;

  const orange = await check(
    '„eine Orange bitte“',
    { query: 'eine Orange bitte' },
    isFound('Softdrink Dose', 'Orange'),
  );
  const cola = await check(
    '„eine Cola“ (gibt es zweimal: Die KI fragt, statt zu raten)',
    { query: 'eine Cola' },
    (result) => result.outcome === 'ambiguous' && result.candidates.length === 2,
  );
  const bottle =
    cola?.outcome === 'ambiguous'
      ? cola.candidates.find(({ name }) => name.includes('Flasche'))
      : undefined;
  await check(
    '„die Flasche“ (die Sorte bleibt gewählt)',
    { item_id: bottle?.item_id, choice_ids: bottle?.choice_ids },
    isFound('Softdrink Flasche', 'Cola'),
  );
  await check('„ein Wasser“', { query: 'ein Wasser' }, isFound('Mineralwasser'));
  await check(
    '„Penne“ (eine Nudelsorte ist kein eigenes Gericht)',
    { query: 'Penne' },
    (result) => result.outcome === 'not_found',
  );

  ui.print(
    '\n   Was es nicht gibt, findet die KI auch beim zweiten Mal nicht und bietet einen Ausweg:',
  );
  const repeats = createCallRepeats().of(tenantId, 'demo-not-found');
  const isMissing = (result: MenuItemCheck): boolean => result.outcome === 'not_found';
  await check('„eine Kirschschorle“', { query: 'eine Kirschschorle' }, isMissing, repeats);
  await check('„Kirschschorle“', { query: 'Kirschschorle' }, isMissing, repeats);

  if (orange?.outcome !== 'found') throw new Error('Vorführung: Getränk fehlt');
  const { item_id, variant_id, choice_ids } = orange;
  return { item_id, variant_id, choice_ids };
}

async function showPlace<A extends Asked>(
  ui: DemoUi,
  { tenantId, street, contactName }: Shop,
  { ask, line }: Tools<A>,
  drink: Position,
): Promise<void> {
  const place = { street, house_number: '5', postal_code: POSTAL_CODE };
  const validate = async (
    said: string,
    district: string | undefined,
    expected: (answer: OrderCheckAnswer) => boolean,
    repeats: CallRepeats,
  ): Promise<void> => {
    const asked = await ask(
      tenantId,
      {
        name: 'validate_address',
        args: { ...place, ...(district === undefined ? {} : { city_district: district }) },
      },
      CALLER,
      repeats,
    );
    ui.print(`   ${said}`);
    line(ui, asked, expected(asked.answer));
  };
  const asksForDistrict = (answer: OrderCheckAnswer): boolean =>
    answer.ok &&
    answer.result.next_step === 'ask_district' &&
    [NORTH, HOME].every((name) => answer.say.includes(name));

  ui.print(
    `\n   Adresse: Zur Postleitzahl ${POSTAL_CODE} gehören „${NORTH}“ und „${HOME}“. Ein Gespräch:`,
  );
  const talk = createCallRepeats().of(tenantId, 'demo-place');
  await validate('Der Gast nennt Straße und Postleitzahl.', undefined, asksForDistrict, talk);
  await validate(
    `„${UNKNOWN_DISTRICT}“ (gibt es dort nicht: Die KI fragt einmal nach, statt aufzulegen)`,
    UNKNOWN_DISTRICT,
    asksForDistrict,
    talk,
  );
  await validate(
    `„${NORTH}“`,
    NORTH,
    (answer) => answer.ok && answer.result.outcome === 'in_area',
    talk,
  );
  const quote = await ask(
    tenantId,
    {
      name: 'quote_order',
      args: {
        order_type: 'delivery',
        items: [{ ...drink, quantity: 2 }],
        contact_name: contactName,
        delivery_address: { ...place, city_district: NORTH_HEARD },
      },
    },
    CALLER,
    talk,
  );
  const { answer } = quote;
  const summary = 'summary' in answer ? answer.summary : '';
  ui.print(
    `   Beim Angebot schreibt die KI „${NORTH_HEARD}“, ohne Bindestrich. Der geprüfte Ort gilt weiter:`,
  );
  line(ui, quote, answer.ok && answer.result.outcome === 'ok');
  ui.check(
    summary.includes('Orange') && summary.includes(`, ${NORTH}, Postleitzahl `),
    `Zusammenfassung mit der gewählten Sorte und dem geprüften Ort → „${summary}“`,
  );

  ui.print('\n   Ein anderer Gast nennt zweimal einen Ort, den es dort nicht gibt:');
  const lost = createCallRepeats().of(tenantId, 'demo-place-unknown');
  await validate(`„${UNKNOWN_DISTRICT}“`, UNKNOWN_DISTRICT, asksForDistrict, lost);
  await validate(
    `„${UNKNOWN_DISTRICT}“ (jetzt übernimmt ein Mensch)`,
    UNKNOWN_DISTRICT,
    (result) => (result.ok ? result.result.next_step : result.next_step) === 'hand_to_human',
    lost,
  );
}
