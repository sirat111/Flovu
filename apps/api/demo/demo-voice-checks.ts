import { setTenantAreaCode } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  createCallRepeats,
  type CallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
  type CheckCallContext,
} from '@fluvo/module-voice';
import {
  runAsTenant,
  seedCategory,
  seedCategorySize,
  seedDeliveryZone,
  seedIntakeTablet,
  seedItem,
  seedMenu,
  seedOpeningHours,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import { phoneKeyOf, type OrderCheckAnswer, type OrderCheckReport } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { DemoUi, Migrator } from './demo-fixtures.js';
import { demoAsSpoken } from './demo-voice-as-spoken.js';
import { demoDishNames } from './demo-voice-dish-names.js';
import { demoNothingLost } from './demo-voice-nothing-lost.js';

// Abschnitt „Anrufmanager KI: Prüf-Funktionen“ der Vorfuehrung: Die KI am Telefon fragt Artikel, Adresse, Oeffnung und
// gemerkten Kunden ab und legt mit `quote_order` ein Angebot ab (Name und volle Adresse, Antwort mit Angebotsnummer und
// Zusammenfassung, ADR 0070), so wie sie es im Gespraech tut — ueber den Handler des Moduls `voice` (Zod an der Grenze,
// dann der Kern, dann der Satz), gebunden an das Restaurant des Anrufs. `quote_order` schreibt: Es legt die Zeile des
// Anrufs in `voice_calls` und das Angebot an. Preise, Summen, Zone und Oeffnung rechnet allein der Kern. Je Aufruf eine
// Zeile: Funktion → Sprechtext → Dauer. Alles erfunden: Restaurants, Karte, Name, Orte und die Testnummer aus dem
// Bereich +49 30 23125 …; die Ausgabe nennt weder IDs noch Rufnummer, Name oder Adresse des Angebots.

// Dienstag 2026-10-06, 12:00 in Europe/Berlin.
const NOW = new Date('2026-10-06T10:00:00.000Z');
// Die Anruf-ID ist ueber alle Restaurants eindeutig (Migration 0050): je Lauf eine eigene, damit sie weder mit einem
// anderen Abschnitt noch mit einem frueheren Lauf auf derselben Datenbank kollidiert.
const CALL_ID = `demo_voice_checks_${randomUUID().replaceAll('-', '')}`;

const SMALL = 'klein (26 cm)';
const LARGE = 'groß (32 cm)';
const MARGHERITA_LARGE = 950;
const LEMONADE = 250;
const POSTAL_INSIDE = '99101';
const POSTAL_OUTSIDE = '99199';
const ZONE_NAME = 'Demoviertel-Mitte (erfunden)';
const FEE = 250;

const KNOWN_PHONE = '+49 30 23125 077';
// Mit derselben Regel wie beim Merken, nicht von Hand.
const KNOWN_PHONE_KEY = phoneKeyOf(KNOWN_PHONE);
const CUSTOMER_NAME = 'Testkunde Telefon (erfunden)';
// Am Tablet ohne Vorwahl gemerkt (E16): Erst die Ortsvorwahl des Restaurants macht daraus dieselbe Nummer wie am Telefon.
const LOCAL_PHONE = '23125 078';
const LOCAL_PHONE_FULL = '+49 30 23125 078';
const CUSTOMER_STREET = 'Demogasse (erfunden)';
// Name und Lieferadresse des Angebots, das die KI ablegt.
const QUOTE_NAME = 'Testkundin Anruf (erfunden)';
const QUOTE_STREET = 'Probeweg (erfunden)';
const QUOTE_HOUSE_NUMBER = '5';

interface PhoneShop {
  readonly id: string;
  readonly menuId: string;
  readonly margheritaId: string;
  readonly margheritaLarge: string;
  readonly lemonadeId: string;
  readonly lemonadeVariant: string;
}

async function seedPhoneShop(migrator: Migrator): Promise<PhoneShop> {
  if (KNOWN_PHONE_KEY === null) throw new Error('Vorführung: Testnummer ohne Schlüssel');
  const { id } = await seedTenant(migrator, { name: 'Pizzeria Telefon A (erfunden)' });
  await seedIntakeTablet(migrator, id);
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await seedOpeningHours(migrator, id, { weekday, openTime: '11:00', closeTime: '22:00' });
  }
  const menuId = await seedMenu(migrator, id);
  const pizza = await seedCategory(migrator, id, menuId, { name: 'Pizza', sortOrder: 0 });
  const drinks = await seedCategory(migrator, id, menuId, { name: 'Getränke', sortOrder: 1 });
  await seedCategorySize(migrator, id, pizza, { name: SMALL, sortOrder: 0 });
  await seedCategorySize(migrator, id, pizza, { name: LARGE, sortOrder: 1 });
  const margheritaId = await seedItem(migrator, id, pizza, { name: 'Pizza Margherita' });
  await seedVariant(migrator, id, margheritaId, { name: SMALL, priceCents: 750 });
  const margheritaLarge = await seedVariant(migrator, id, margheritaId, {
    name: LARGE,
    priceCents: MARGHERITA_LARGE,
  });
  const salami = await seedItem(migrator, id, pizza, { name: 'Pizza Salami' });
  await seedVariant(migrator, id, salami, { name: SMALL, priceCents: 800 });
  await seedVariant(migrator, id, salami, { name: LARGE, priceCents: 1000 });
  const lemonadeId = await seedItem(migrator, id, drinks, { name: 'Limonade', taxRate: 'reduced' });
  const lemonadeVariant = await seedVariant(migrator, id, lemonadeId, {
    name: 'Standard',
    priceCents: LEMONADE,
  });
  await seedDeliveryZone(migrator, id, {
    name: ZONE_NAME,
    postalCode: POSTAL_INSIDE,
    deliveryFeeCents: FEE,
    minOrderCents: 1500,
    deliveryTimeMinutes: 35,
  });
  await runAsTenant(migrator, id, async () => {
    await migrator.query(
      `insert into customers
         (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
          city_district, floor, consent_logged_at, last_order_at)
       values ($1, $2, $3, $4, $5, $6, '7a', $7, null, null, now(), now())`,
      [
        randomUUID(),
        id,
        KNOWN_PHONE,
        KNOWN_PHONE_KEY,
        CUSTOMER_NAME,
        CUSTOMER_STREET,
        POSTAL_INSIDE,
      ],
    );
  });
  return { id, menuId, margheritaId, margheritaLarge, lemonadeId, lemonadeVariant };
}

// Ein Stammkunde, den die Annahme ohne Vorwahl getippt hat, so gespeichert wie vor der Ortsvorwahl: Schluessel nur die
// Ziffern der Ortsnummer.
async function seedLocalCustomer(migrator: Migrator, tenantId: string): Promise<void> {
  const localKey = phoneKeyOf(LOCAL_PHONE);
  if (localKey === null) throw new Error('Vorführung: Ortsnummer ohne Schlüssel');
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into customers
         (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
          city_district, floor, consent_logged_at, last_order_at)
       values ($1, $2, $3, $4, $5, $6, '8b', $7, null, null, now(), now())`,
      [
        randomUUID(),
        tenantId,
        LOCAL_PHONE,
        localKey,
        CUSTOMER_NAME,
        CUSTOMER_STREET,
        POSTAL_INSIDE,
      ],
    );
  });
}

interface Asked {
  readonly answer: OrderCheckAnswer;
  readonly report: OrderCheckReport;
}

// Ein Aufruf wie von der KI: ueber den Handler, mit der Uhr und der Rufnummer des Servers. Ohne `repeats` jeder in einem
// eigenen Gespraech.
async function ask(
  tenantId: string,
  call: CheckCall,
  callerPhone: string | null = null,
  repeats: CallRepeats = createCallRepeats().of(tenantId, CALL_ID),
): Promise<Asked> {
  const reports: OrderCheckReport[] = [];
  const ctx: CheckCallContext = { callId: CALL_ID, now: NOW, callerPhone };
  const answer = await handleFunctionCall(call, ctx, {
    checks: tenantCheckPort(tenantId),
    report: (entry) => reports.push(entry),
    elapsedMs: () => performance.now(),
    startedMs: performance.now(),
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats,
  });
  // Die Vorfuehrung ruft kein `create_order`; nur dort gibt es statt einer Antwort ein 503.
  if ('unavailable' in answer) throw new Error('Vorführung: Antwort erwartet');
  const [report] = reports;
  if (report === undefined || reports.length !== 1) {
    throw new Error('Vorführung: genau eine Meldung je Aufruf erwartet');
  }
  return { answer, report };
}

// Eine Zeile je Aufruf; ein Kreuz bricht die Vorfuehrung ab.
function line(ui: DemoUi, { answer, report }: Asked, ok: boolean): void {
  const said = answer.say === '' ? '(sagt nichts, fragt weiter)' : `„${answer.say}“`;
  ui.check(ok, `${report.tool} → ${said} → ${report.ms} ms`);
}

export async function demoVoiceChecks(migrator: Migrator, ui: DemoUi): Promise<void> {
  const shop = await seedPhoneShop(migrator);
  const other = await seedTenant(migrator, { name: 'Pizzeria Telefon B (erfunden)' });
  ui.heading(
    48,
    'Anrufmanager KI: was die KI am Telefon nachschlagen darf',
    'Die KI erfindet keinen Preis, keine Summe und kein Liefergebiet. Sie fragt flovu, und flovu antwortet mit festen Regeln aus der Karte, den Liefergebieten und den Öffnungszeiten — dazu ein kurzer Satz, den die KI vorliest. Das Angebot legt flovu mit Nummer ab und gibt der KI eine Zusammenfassung zum Vorlesen. Bei einem bekannten Anrufer liest sie nur die gespeicherte Adresse zur Bestätigung vor, nie den Namen. Ein zweites Restaurant sieht nichts davon.',
  );
  ui.print(
    '\n   Pizzeria Telefon A (erfunden): Pizza Margherita 7,50 € / 9,50 €, Limonade 2,50 €, geöffnet täglich 11–22 Uhr,\n' +
      `   liefert nach ${ZONE_NAME} (PLZ ${POSTAL_INSIDE}) für 2,50 €. Uhr: Dienstag 12:00.\n`,
  );

  const item = await ask(shop.id, {
    name: 'check_menu_item',
    args: { query: 'Pizza Margherita', size: 'groß' },
  });
  const found =
    item.answer.ok && item.answer.tool === 'check_menu_item' ? item.answer.result : null;
  line(
    ui,
    item,
    found?.outcome === 'found' &&
      found.variant_id === shop.margheritaLarge &&
      found.price_cents === MARGHERITA_LARGE,
  );

  ui.print('\n   So reden Gäste, mit Artikel vor dem Namen:');
  for (const [args, itemId] of [
    [{ query: 'die Margherita', size: 'groß' }, shop.margheritaId],
    [{ query: 'eine Limonade' }, shop.lemonadeId],
  ] as const) {
    const spoken = await ask(shop.id, { name: 'check_menu_item', args });
    const hit =
      spoken.answer.ok && spoken.answer.tool === 'check_menu_item' ? spoken.answer.result : null;
    line(ui, spoken, hit?.outcome === 'found' && hit.item_id === itemId);
  }
  await demoDishNames(migrator, ui, { ask, line });

  const quote = await ask(
    shop.id,
    {
      name: 'quote_order',
      args: {
        order_type: 'delivery',
        items: [
          { item_id: shop.margheritaId, variant_id: shop.margheritaLarge, quantity: 2 },
          { item_id: shop.lemonadeId, variant_id: shop.lemonadeVariant, quantity: 1 },
        ],
        contact_name: QUOTE_NAME,
        delivery_address: {
          street: QUOTE_STREET,
          house_number: QUOTE_HOUSE_NUMBER,
          postal_code: POSTAL_INSIDE,
        },
      },
    },
    KNOWN_PHONE,
  );
  const saved = quote.answer.ok && quote.answer.tool === 'quote_order' ? quote.answer : null;
  const priced = saved?.result;
  const summary = saved !== null && 'summary' in saved ? saved.summary : '';
  line(
    ui,
    quote,
    priced?.outcome === 'ok' &&
      priced.quote_id.length > 0 &&
      priced.lines.length === 2 &&
      priced.delivery_fee_cents === FEE &&
      priced.total_cents === 2 * MARGHERITA_LARGE + LEMONADE + FEE &&
      summary.includes(QUOTE_NAME) &&
      summary.includes(`${QUOTE_STREET} ${QUOTE_HOUSE_NUMBER}`),
  );

  await demoNothingLost(
    migrator,
    ui,
    {
      tenantId: shop.id,
      menuId: shop.menuId,
      contactName: QUOTE_NAME,
      address: {
        street: QUOTE_STREET,
        house_number: QUOTE_HOUSE_NUMBER,
        postal_code: POSTAL_INSIDE,
      },
    },
    { ask, line },
  );

  await demoAsSpoken(
    migrator,
    ui,
    {
      tenantId: shop.id,
      menuId: shop.menuId,
      contactName: QUOTE_NAME,
      street: QUOTE_STREET,
    },
    { ask, line },
  );

  ui.print('');
  const outside = await ask(shop.id, {
    name: 'validate_address',
    args: { street: 'Fernweg (erfunden)', house_number: '3', postal_code: POSTAL_OUTSIDE },
  });
  line(
    ui,
    outside,
    outside.answer.ok &&
      outside.answer.tool === 'validate_address' &&
      outside.answer.result.outcome === 'outside_area' &&
      outside.answer.say.includes('nicht im Liefergebiet'),
  );

  const inside = await ask(shop.id, {
    name: 'validate_address',
    args: { street: CUSTOMER_STREET, house_number: '12', postal_code: POSTAL_INSIDE },
  });
  line(
    ui,
    inside,
    inside.answer.ok &&
      inside.answer.tool === 'validate_address' &&
      inside.answer.result.outcome === 'in_area' &&
      inside.answer.result.delivery_fee_cents === FEE,
  );

  const opening = await ask(shop.id, { name: 'get_opening_state', args: {} });
  line(
    ui,
    opening,
    opening.answer.ok &&
      opening.answer.tool === 'get_opening_state' &&
      opening.answer.result.outcome === 'open' &&
      opening.answer.result.open_until.startsWith('22:00'),
  );

  ui.print('\n   Anruf von einer bekannten Testnummer, dann ein Anruf mit unterdrückter Nummer:');
  const known = await ask(
    shop.id,
    { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
    KNOWN_PHONE,
  );
  line(
    ui,
    known,
    known.answer.ok &&
      known.answer.tool === 'get_customer_by_phone' &&
      known.answer.result.outcome === 'found' &&
      known.answer.say.includes(CUSTOMER_STREET) &&
      !JSON.stringify(known.answer).includes(CUSTOMER_NAME),
  );
  const anonymous = await ask(
    shop.id,
    { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
    null,
  );
  line(
    ui,
    anonymous,
    anonymous.answer.ok &&
      anonymous.answer.tool === 'get_customer_by_phone' &&
      anonymous.answer.result.outcome === 'no_number',
  );

  ui.print('\n   Pizzeria Telefon B (erfunden) fragt nach dem Gericht und dem Kunden von A:');
  const otherItem = await ask(other.id, {
    name: 'check_menu_item',
    args: { query: 'Pizza Margherita', size: 'groß' },
  });
  line(
    ui,
    otherItem,
    otherItem.answer.ok &&
      otherItem.answer.tool === 'check_menu_item' &&
      otherItem.answer.result.outcome === 'not_found',
  );
  const otherCustomer = await ask(
    other.id,
    { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
    KNOWN_PHONE,
  );
  line(
    ui,
    otherCustomer,
    otherCustomer.answer.ok &&
      otherCustomer.answer.tool === 'get_customer_by_phone' &&
      otherCustomer.answer.result.outcome === 'not_found',
  );

  ui.print(
    '\n   Die Annahme hat einen Stammkunden ohne Vorwahl getippt; die KI bekommt die volle Nummer:',
  );
  await seedLocalCustomer(migrator, shop.id);
  const before = await ask(
    shop.id,
    { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
    LOCAL_PHONE_FULL,
  );
  line(
    ui,
    before,
    before.answer.ok &&
      before.answer.tool === 'get_customer_by_phone' &&
      before.answer.result.outcome === 'not_found',
  );
  const set = await withTenant(shop.id, (tx) =>
    setTenantAreaCode(
      tx,
      { role_of_caller: 'owner', actor: 'system', area_code: '30' },
      {
        now: () => NOW,
      },
    ),
  );
  ui.check(
    set.ok && set.changed && set.customers_rekeyed === 1,
    'Ortsvorwahl 030 für A gesetzt (pnpm tenant:area-code): der gemerkte Kunde ist umgestellt',
  );
  const after = await ask(
    shop.id,
    { name: 'get_customer_by_phone', args: { order_type: 'delivery' } },
    LOCAL_PHONE_FULL,
  );
  line(
    ui,
    after,
    after.answer.ok &&
      after.answer.tool === 'get_customer_by_phone' &&
      after.answer.result.outcome === 'found',
  );

  const reports = JSON.stringify(
    [
      item,
      quote,
      outside,
      inside,
      opening,
      known,
      anonymous,
      otherItem,
      otherCustomer,
      before,
      after,
    ].map((asked) => asked.report),
  );
  ui.check(
    ![KNOWN_PHONE, '23125', CUSTOMER_NAME, CUSTOMER_STREET, QUOTE_NAME, QUOTE_STREET].some(
      (secret) => reports.includes(secret),
    ),
    'Die Meldungen nennen nur Funktion, Ergebnis, Dauer und Anruf — keine Rufnummer, keinen Namen, keine Adresse',
  );
}
