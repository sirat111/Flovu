import {
  seedCategory,
  seedItem,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
} from '@fluvo/db/testing';
import { createCallRepeats, type CallRepeats, type CheckCall } from '@fluvo/module-voice';
import type { OrderCheckAnswer } from '@fluvo/schemas';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Teil der Vorfuehrung „Anrufmanager KI: Prüf-Funktionen“: Was der Gast sagt, kommt in der Kueche an, oder die KI sagt,
// dass es nicht geht. Eigene Gerichte im Restaurant der Vorfuehrung, alles erfunden.

const CALLER = '+49 30 23125 079';
const SPOKEN = '03023125080';
const NOTE = 'bitte in Stücke schneiden';
const LARGE_ORDER = 14;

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
  readonly address: {
    readonly street: string;
    readonly house_number: string;
    readonly postal_code: string;
  };
  readonly contactName: string;
}

export async function demoNothingLost<A extends Asked>(
  migrator: Migrator,
  ui: DemoUi,
  shop: Shop,
  { ask, line }: Tools<A>,
): Promise<void> {
  const { tenantId } = shop;
  const plates = await seedCategory(migrator, tenantId, shop.menuId, {
    name: 'Testteller',
    sortOrder: 2,
  });
  const dishes: { readonly item_id: string; readonly variant_id: string }[] = [];
  for (let number = 1; number <= LARGE_ORDER; number += 1) {
    const item_id = await seedItem(migrator, tenantId, plates, {
      name: `Testteller ${number} mit Ofengemüse (erfunden)`,
    });
    const variant_id = await seedVariant(migrator, tenantId, item_id, {
      name: 'Standard',
      priceCents: 1200,
    });
    dishes.push({ item_id, variant_id });
  }
  const [first] = dishes;
  if (first === undefined) throw new Error('Vorführung: Gericht fehlt');
  const salami = await seedOption(migrator, tenantId, first.item_id, { name: 'Salami' });
  await seedOptionVariantPrice(migrator, tenantId, {
    itemId: first.item_id,
    optionId: salami,
    variantId: first.variant_id,
    surchargeCents: 150,
  });

  const delivery = {
    order_type: 'delivery',
    items: [{ ...first, quantity: 2 }],
    contact_name: shop.contactName,
    delivery_address: shop.address,
  } as const;
  const quote = (args: object, callerPhone: string | null = CALLER, repeats?: CallRepeats) =>
    ask(tenantId, { name: 'quote_order', args: { ...delivery, ...args } }, callerPhone, repeats);
  // Was der Gast vor dem Ja hoert; der Satz `say` der Antwort nennt nur die Summe.
  const readBack = (label: string, { answer }: A, ok: (summary: string) => boolean): void => {
    const summary = 'summary' in answer ? answer.summary : '';
    ui.check(ok(summary), `${label} → „${summary}“`);
  };

  ui.print('\n   Ein Sonderwunsch geht als Notiz mit und wird vorgelesen:');
  readBack('Notiz', await quote({ note: NOTE }), (summary) => summary.includes(`Notiz: ${NOTE}`));

  ui.print(`\n   ${LARGE_ORDER} verschiedene Gerichte liest die KI in Teilen vor, jedes einzeln:`);
  const large = await quote({ items: dishes.map((dish) => ({ ...dish, quantity: 1 })) });
  const parts = 'summary_parts' in large.answer ? large.answer.summary_parts : undefined;
  const spoken = Object.entries(parts ?? {})
    .filter(([key, text]) => key.startsWith('part_') && text !== '')
    .map(([, text]) => text)
    .reverse();
  for (const text of spoken) ui.print(`     „${text}“`);
  ui.check(
    spoken.length > 1 &&
      dishes.every((_dish, index) => spoken.join(' ').includes(`Testteller ${index + 1} mit`)),
    `alle ${LARGE_ORDER} Gerichte in ${spoken.length} Teilen`,
  );
  readBack('danach', large, (summary) => summary.includes(`Insgesamt ${LARGE_ORDER} Artikel`));

  ui.print(
    '\n   Lieferung mit unterdrückter Nummer: Die KI fragt danach und liest die genannte vor.',
  );
  const asking = createCallRepeats().of(tenantId, 'demo-phone');
  const missing = await quote({}, null, asking);
  line(
    ui,
    missing,
    missing.answer.ok &&
      missing.answer.tool === 'quote_order' &&
      missing.answer.result.outcome === 'phone_missing',
  );
  readBack('genannt', await quote({ contact_phone: SPOKEN }, null, asking), (summary) =>
    summary.includes('Rufnummer 0 3 0'),
  );

  ui.print('\n   Der Gast nennt keine: Die Bestellung geht durch, und er hört es.');
  const silent = createCallRepeats().of(tenantId, 'demo-no-phone');
  await quote({}, null, silent);
  readBack('ohne', await quote({}, null, silent), (summary) => summary.includes('ohne Rufnummer'));

  ui.print('\n   „Mit doppelt Salami“ gibt es am Telefon nicht; die KI sagt es und fragt:');
  const double = await ask(tenantId, {
    name: 'check_menu_item',
    args: { ...first, extras: ['doppelt Salami'] },
  });
  line(ui, double, double.answer.ok && double.answer.say.includes('nur einmal'));
}
