import { randomBytes, randomUUID } from 'node:crypto';
import { registerPrinter, updateMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  runAsTenant,
  seedAlwaysOpen,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedIngredient,
  seedMenuTree,
  seedOption,
  seedOptionVariantPrice,
  seedOrderableItem,
  seedTenant,
  seedUser,
} from '@fluvo/db/testing';
import { OpenOrdersResponseSchema, OrderDetailSchema, type ErrorReport } from '@fluvo/schemas';
import { registerVoiceAgentForTenant } from '../ops/register-voice-agent-write.js';
import { buildApp } from '../src/app.js';
import { manualTicker } from '../test/helpers/manual-ticker.js';
import {
  clockAt,
  postRetellSigned,
  retellSignature,
  seedAnnahmeCookie,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';

// Bestellung nach dem Ja über den Eingang von Retell (ADR 0070): Die KI schickt nach dem Ja nur die Angebotsnummer,
// flovu legt genau das Vorgelesene als Telefonbestellung an, unquittiert, mit der vorgelesenen Zeit. Die Annahme sieht
// sie mit der Marke „· KI“, quittiert sie, und erst dann entsteht der Bon, abgeholt über die echte CloudPRNT-Route. Ein
// eigenes erfundenes Restaurant mit eigenem Agenten und Drucker; selbst signierte Aufrufe, kein Retell, kein Drucker.

const POSTAL = '99953';
const PIZZA_CENTS = 950;
const RAISED_PIZZA_CENTS = 1150;
const CHEESE_CENTS = 150;
const ONION_CREDIT_CENTS = 50;
const FEE_CENTS = 250;
const LEMONADE_CENTS = 300;
const DUO_CENTS = 1200;
const DUO_NAME = 'Abendrunde (erfunden)';
const DELIVERY_MINUTES = 35;
const CALL_SECONDS = 120;
const EVENTS_URL = '/api/voice/retell/events';
const FUNCTIONS_URL = '/api/voice/retell/functions';
// Erfundene Testnummer aus dem Bereich +49 30 23125 …
const CALLER = '+493023125055';
const NAME = 'Erika Beispiel (erfunden)';
const ADDRESS = { street: 'Erfundene Gasse', house_number: '1', postal_code: POSTAL };
const AI_TIME = `ca. ${DELIVERY_MINUTES} Min (KI)`;
// Wie die Tabelle der Annahme Art und Kanal beschriftet.
const CHANNEL_MARK = { voice: ' · KI', manual: '' } as const;
const ORDER_TYPE = { delivery: 'Lieferung', pickup: 'Abholung', takeaway: 'Mitnehmen' } as const;

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

function short(id: string): string {
  return `${id.slice(0, 8)}…`;
}

function field(row: unknown, key: string): unknown {
  return typeof row === 'object' && row !== null ? Reflect.get(row, key) : undefined;
}

function text(row: unknown, key: string): string {
  const value = field(row, key);
  return typeof value === 'string' ? value : '';
}

function demoId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

// StarPRNT-Bytes zurück in Text: Codepage 1252, Druckerbefehle fallen weg, Logo und Schnitt als Platzhalter. Nur die
// Befehle, die `encodeStarPrnt` schreibt; ein anderer bricht die Vorführung ab, statt still etwas zu verschlucken.
const ESC = 0x1b;
const GS = 0x1d;
const RS = 0x1e;
const LF = 0x0a;
const LOGO_HEADER = 9;

function commandLength(bytes: Uint8Array, at: number): number {
  const second = bytes[at + 1];
  if (second === 0x40 || second === 0x45 || second === 0x46 || second === 0x34 || second === 0x35)
    return 2;
  if (second === 0x64) return 3;
  if (second === 0x69 || second === RS) return 4;
  if (second === GS) {
    const third = bytes[at + 2];
    if (third === 0x74 || third === 0x61) return 4;
    if (third === 0x53) {
      const width = (bytes[at + 4] ?? 0) + 256 * (bytes[at + 5] ?? 0);
      const height = (bytes[at + 6] ?? 0) + 256 * (bytes[at + 7] ?? 0);
      return LOGO_HEADER + width * height;
    }
  }
  throw new Error(`Vorführung: unbekannter Druckerbefehl an Stelle ${at}`);
}

function starPrntLines(bytes: Uint8Array): string[] {
  const decoder = new TextDecoder('windows-1252');
  const lines: string[] = [];
  let current: number[] = [];
  let at = 0;
  while (at < bytes.length) {
    const byte = bytes[at] ?? 0;
    if (byte === LF) {
      lines.push(decoder.decode(Uint8Array.from(current)));
      current = [];
      at += 1;
    } else if (byte === ESC) {
      const length = commandLength(bytes, at);
      if (bytes[at + 1] === GS && bytes[at + 2] === 0x53) lines.push('[Logo]');
      if (bytes[at + 1] === 0x64) lines.push('- - - - - - - - - - Schnitt - - - - - - - - - -');
      at += length;
    } else {
      current.push(byte);
      at += 1;
    }
  }
  if (current.length > 0) lines.push(decoder.decode(Uint8Array.from(current)));
  return lines;
}

export async function demoVoiceOrderCall(migrator: Migrator, ui: DemoUi, now: Date): Promise<void> {
  ui.print(
    '\n   Ab hier das Ja am Telefon bis zum Bon: Die KI legt nach dem Ja mit create_order an, nur mit der' +
      '\n   Angebotsnummer. Ein neues erfundenes Restaurant mit Drucker, wieder mit selbst signierten Aufrufen.',
  );
  const deps = clockAt(now);
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Angenommen (erfunden)' });
  const tree = await seedMenuTree(migrator, tenant.id);
  const pizza = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Angenommen (erfunden)',
    variantName: 'normal',
    priceCents: PIZZA_CENTS,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Nord (erfunden)',
    deliveryFeeCents: FEE_CENTS,
    minOrderCents: 0,
    deliveryTimeMinutes: DELIVERY_MINUTES,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zone, POSTAL);
  await seedAlwaysOpen(migrator, tenant.id);
  const cookie = await seedAnnahmeCookie(migrator, tenant.id, now);
  const ownerId = await seedUser(migrator, tenant.id, {
    role: 'owner',
    pinHash: null,
    displayName: 'Inhaber Angenommen (erfunden)',
  });
  const printer = await withTenant(tenant.id, (tx) =>
    registerPrinter(
      tx,
      { role_of_caller: 'owner', actor: `user:${ownerId}`, label: 'Drucker Küche (erfunden)' },
      deps,
    ),
  );
  if (!printer.ok) throw new Error(`Vorführung: Drucker nicht zugeordnet (${printer.error})`);
  const key = `key_demo_${randomBytes(24).toString('hex')}`;
  const agentId = demoId('agent_demo');
  const registered = await registerVoiceAgentForTenant(tenant.id, agentId);
  if (!registered.ok) throw new Error('Vorführung: Agent nicht eingetragen');

  const reports: ErrorReport[] = [];
  const ticks = manualTicker();
  const app = buildApp({
    deps,
    // `inject` schickt von Loopback; nur diese Quelle steht in der Liste der Absender.
    voice: { retellApiKeys: [key], retellSourceIps: ['127.0.0.1'] },
    // Der Verteiler-Takt nur für dieses Restaurant und von Hand ausgelöst: keine Wartezeit.
    dispatch: {
      intervalMs: 1_000,
      ticker: ticks.ticker,
      listTenants: () => Promise.resolve([tenant.id]),
    },
    errorReporter: () => ({ report: (report) => void reports.push(report) }),
  });
  const ts = now.getTime();
  const call = (callId: string, extra: Record<string, unknown> = {}) => ({
    call_id: callId,
    agent_id: agentId,
    call_type: 'phone_call',
    from_number: CALLER,
    start_timestamp: ts - CALL_SECONDS * 1000,
    ...extra,
  });
  const send = (url: string, body: unknown) => {
    const raw = JSON.stringify(body);
    return postRetellSigned(app, url, raw, retellSignature(raw, key, ts));
  };
  const fn = async (name: string, callId: string, args: unknown): Promise<unknown> => {
    const res = await send(FUNCTIONS_URL, { name, args, call: call(callId) });
    if (res.statusCode !== 200) throw new Error(`Vorführung: ${name} lieferte ${res.statusCode}`);
    const body: unknown = res.json();
    return body;
  };
  const event = (name: 'call_started' | 'call_ended', callId: string) =>
    send(EVENTS_URL, {
      event: name,
      call: call(
        callId,
        name === 'call_ended'
          ? {
              end_timestamp: ts,
              duration_ms: CALL_SECONDS * 1000,
              disconnection_reason: 'user_hangup',
            }
          : {},
      ),
    });
  const result = (answer: unknown): unknown => field(answer, 'result');
  const quote = async (callId: string, args: Record<string, unknown>) => {
    const answer = await fn('quote_order', callId, {
      items: [{ item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 2 }],
      contact_name: NAME,
      ...args,
    });
    const quoteId = text(result(answer), 'quote_id');
    if (quoteId === '') throw new Error('Vorführung: quote_order ohne Angebotsnummer');
    return {
      quoteId,
      total: field(result(answer), 'total_cents'),
      summary: text(answer, 'summary'),
    };
  };
  const delivery = { order_type: 'delivery', delivery_address: ADDRESS };
  const callRow = (callId: string) =>
    runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query(
        `select order_id::text as order_id, outcome from voice_calls where provider_call_id = $1`,
        [callId],
      );
      return { orderId: field(res.rows[0], 'order_id'), outcome: field(res.rows[0], 'outcome') };
    });
  const orderCount = () =>
    runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query(`select count(*)::int as n from orders`);
      return field(res.rows[0], 'n');
    });
  const outcomeText = (answer: unknown): string =>
    `${text(result(answer), 'outcome')} → ${text(result(answer), 'next_step')}`;
  const total = 2 * PIZZA_CENTS + FEE_CENTS;

  try {
    await app.ready();
    const callId = demoId('call_demo');
    ui.print(
      '\n   (t) Ein Anrufer bestellt zwei Pizzen als Lieferung; die KI legt das Angebot ab und liest vor.',
    );
    await ui.expectStatus('call_started', 204, () => event('call_started', callId));
    const offered = await quote(callId, delivery);
    ui.print(`       Angebot ${short(offered.quoteId)}, Satz: „${offered.summary}“`);
    ui.check(offered.total === total, `Summe vom Server: ${euro(total)}`);
    ui.print(
      '       Der Anrufer sagt Ja; die KI ruft create_order nur mit der Angebotsnummer auf.',
    );
    const done = await fn('create_order', callId, { quote_id: offered.quoteId });
    const closing = text(done, 'say');
    ui.print(`       Ergebnis: ${outcomeText(done)}`);
    ui.print(`       Die KI sagt: „${closing}“`);
    ui.check(
      text(result(done), 'outcome') === 'ordered' &&
        closing.includes(`${DELIVERY_MINUTES} Minuten`) &&
        closing.match(/\d+/g)?.join() === String(DELIVERY_MINUTES),
      `Angelegt; der Abschlusssatz nennt die ${DELIVERY_MINUTES} Minuten, keine Bestellnummer`,
    );

    ui.print('\n   (u) Die Annahme am Tablet liest die offene Liste und das Detail, wie die App.');
    const list = OpenOrdersResponseSchema.parse(
      (
        await ui.expectStatus('GET /api/orders?view=open', 200, () =>
          app.inject({ method: 'GET', url: '/api/orders?view=open', headers: { cookie } }),
        )
      ).json(),
    );
    const listed = list.orders[0];
    if (listed === undefined || list.orders.length !== 1)
      throw new Error('Vorführung: die Liste zeigt nicht genau eine Bestellung');
    ui.print(
      `       Nr. ${listed.order_number} · ${ORDER_TYPE[listed.order_type]}${CHANNEL_MARK[listed.channel]}` +
        ` · ${listed.acknowledged ? 'quittiert' : 'Noch nicht quittiert'} · ${euro(listed.total_cents)}`,
    );
    ui.check(
      listed.channel === 'voice' && !listed.acknowledged && listed.total_cents === total,
      'Telefonbestellung mit der Marke „· KI“, noch nicht quittiert, Summe des Angebots',
    );
    const detail = OrderDetailSchema.parse(
      (
        await ui.expectStatus('GET /api/orders/:id', 200, () =>
          app.inject({ method: 'GET', url: `/api/orders/${listed.id}`, headers: { cookie } }),
        )
      ).json(),
    );
    ui.print(
      `       Detail: vorgelesene Zeit ${detail.quoted_minutes} Min, bestätigte Zeit ${detail.confirmed_minutes ?? '—'}`,
    );
    ui.check(
      detail.quoted_minutes === DELIVERY_MINUTES && detail.confirmed_minutes === null,
      `quoted_minutes = ${DELIVERY_MINUTES}: die Zeit, die die KI genannt hat, noch keine bestätigte`,
    );

    ui.print('       Am Anruf steht, was er ergeben hat.');
    const linked = await callRow(callId);
    ui.print(
      `       Anruf: order_id ${short(String(linked.orderId))}, outcome ${String(linked.outcome)}`,
    );
    ui.check(
      linked.orderId === listed.id && linked.outcome === 'ordered',
      'order_id ist die Bestellung aus der Liste, outcome = ordered',
    );

    await demoAcknowledgeAndPrint(app, ui, ticks.fire, cookie, listed.id, printer);

    ui.print('\n   (w) Die Verbindung hakte: create_order kommt noch einmal mit derselben Nummer.');
    const before = await orderCount();
    const again = await fn('create_order', callId, { quote_id: offered.quoteId });
    ui.print(`       Ergebnis: ${outcomeText(again)}`);
    ui.check(
      JSON.stringify(again) === JSON.stringify(done) && (await orderCount()) === before,
      'Dieselbe Antwort wie in (t), keine zweite Bestellung',
    );

    ui.print('\n   (x) Im selben Anruf will der Anrufer noch etwas: neues Angebot, wieder ein Ja.');
    const extra = await quote(callId, { order_type: 'pickup' });
    ui.print(`       Angebot ${short(extra.quoteId)}, Satz: „${extra.summary}“`);
    const second = await fn('create_order', callId, { quote_id: extra.quoteId });
    ui.print(`       Ergebnis: ${outcomeText(second)}, Satz: „${text(second, 'say')}“`);
    ui.check(
      text(result(second), 'outcome') === 'already_ordered' &&
        text(result(second), 'next_step') === 'hand_to_human' &&
        (await orderCount()) === before,
      'Höchstens eine Bestellung je Anruf: Übergabe an einen Menschen, nichts angelegt',
    );
    ui.check((await callRow(callId)).orderId === listed.id, 'Am Anruf bleibt die erste Bestellung');

    await demoRequote(ui, {
      fn,
      quote,
      outcomeText,
      result,
      orderCount,
      orderTotal: (orderId) =>
        runAsTenant(migrator, tenant.id, async () => {
          const res = await migrator.query(
            `select total_cents::int as total_cents from orders where id = $1`,
            [orderId],
          );
          return field(res.rows[0], 'total_cents');
        }),
      callRow,
      changePrice: async () => {
        const raised = await withTenant(tenant.id, (tx) =>
          updateMenuItem(
            tx,
            {
              role: 'owner',
              actor: `user:${ownerId}`,
              item_id: pizza.itemId,
              variant_prices: [{ variant_id: pizza.variantId, price_cents: RAISED_PIZZA_CENTS }],
            },
            deps,
          ),
        );
        return raised.ok && raised.changed;
      },
    });

    await demoExtrasCall(ui, {
      fn,
      result,
      outcomeText,
      seedParts: async () => {
        const cheese = await seedOption(migrator, tenant.id, pizza.itemId, {
          name: 'Käse (erfunden)',
        });
        await seedOptionVariantPrice(migrator, tenant.id, {
          itemId: pizza.itemId,
          optionId: cheese,
          variantId: pizza.variantId,
          surchargeCents: CHEESE_CENTS,
        });
        await seedIngredient(migrator, tenant.id, pizza.itemId, {
          name: 'Zwiebeln (erfunden)',
          creditCents: ONION_CREDIT_CENTS,
        });
      },
      frozenLines: (callId) =>
        runAsTenant(migrator, tenant.id, async () => {
          const res = await migrator.query(
            `select i.options_snapshot, i.removals_snapshot
               from voice_calls c join order_items i on i.order_id = c.order_id
              where c.provider_call_id = $1 and c.tenant_id = $2 and i.tenant_id = $2`,
            [callId, tenant.id],
          );
          return res.rows;
        }),
    });

    await demoComboCall(ui, {
      fn,
      result,
      outcomeText,
      orderCount,
      seedDuo: async () => {
        const lemonade = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
          name: 'Limonade Angenommen (erfunden)',
          variantName: '0,3 l',
          priceCents: LEMONADE_CENTS,
        });
        const offerId = await seedComboOffer(migrator, tenant.id, {
          name: DUO_NAME,
          priceCents: DUO_CENTS,
          orderTypes: ['pickup'],
        });
        for (const [sortOrder, item] of [pizza, lemonade].entries()) {
          const componentId = await seedComboComponent(migrator, tenant.id, { offerId, sortOrder });
          await seedComboComponentItem(migrator, tenant.id, { componentId, itemId: item.itemId });
        }
        return [pizza, lemonade].map((item) => ({
          item_id: item.itemId,
          variant_id: item.variantId,
          quantity: 1,
        }));
      },
      orderOf: (callId) =>
        runAsTenant(migrator, tenant.id, async () => {
          const res = await migrator.query(
            `select o.total_cents::int as total_cents, g.offer_name_snapshot as name
               from voice_calls c
               join orders o on o.id = c.order_id and o.tenant_id = $2
               join order_combo_groups g on g.order_id = o.id and g.tenant_id = $2
              where c.provider_call_id = $1 and c.tenant_id = $2`,
            [callId, tenant.id],
          );
          return res.rows[0];
        }),
    });

    ui.print(
      '\n   (z) Zwei Anrufe enden. Der erste hat bestellt; ein neuer legt nach einem Angebot ohne Ja auf.',
    );
    await ui.expectStatus('call_ended des ersten Anrufs', 204, () => event('call_ended', callId));
    const firstEnd = await callRow(callId);
    ui.check(
      firstEnd.outcome === 'ordered' && firstEnd.orderId === listed.id,
      'Der erste Anruf bleibt bei outcome = ordered mit seiner Bestellung',
    );
    const lostCall = demoId('call_demo');
    await quote(lostCall, delivery);
    const reportsBefore = reports.length;
    await ui.expectStatus('call_ended ohne Bestellung', 204, () => event('call_ended', lostCall));
    const lostEnd = await callRow(lostCall);
    const lost = reports
      .slice(reportsBefore)
      .filter((report) => report.kind === 'server.voice_quote_lost');
    ui.print(
      `       Anruf: outcome ${String(lostEnd.outcome)}, order_id ${lostEnd.orderId === null ? 'leer' : 'gesetzt'}`,
    );
    for (const report of lost)
      ui.print(
        `       Meldung an den Meldeweg: ${report.kind}, Grund ${report.error_type}, Restaurant ${short(report.tenant_id ?? '')}`,
      );
    ui.check(lostEnd.outcome === 'no_order' && lostEnd.orderId === null, 'outcome = no_order');
    ui.check(
      lost.length === 1 && lost[0]?.error_type === 'quote_lost' && lost[0].tenant_id === tenant.id,
      'Ein gültiges Angebot ging verloren: genau eine Meldung, nur mit Kennungen',
    );
    ui.check(
      !JSON.stringify(reports).includes(NAME) && !JSON.stringify(reports).includes(CALLER),
      'Keine Meldung nennt Name oder Rufnummer',
    );
  } finally {
    await app.close();
  }
}

type DemoApp = ReturnType<typeof buildApp>;
type Printer = { readonly device_id: string; readonly token: string };

// Quittieren, ein Takt des Verteilers, dann holt der Drucker die Bons über die CloudPRNT-Route ab.
async function demoAcknowledgeAndPrint(
  app: DemoApp,
  ui: DemoUi,
  fire: () => Promise<void>,
  cookie: string,
  orderId: string,
  printer: Printer,
): Promise<void> {
  ui.print(
    '\n   (v) Vor dem Quittieren ein Takt: Die unquittierte KI-Bestellung bekommt noch keinen Bon.',
  );
  const credentials = Buffer.from(`${printer.device_id}:${printer.token}`).toString('base64');
  const headers = { authorization: `Basic ${credentials}` };
  const poll = () =>
    app.inject({
      method: 'POST',
      url: '/api/cloudprnt',
      headers,
      payload: { statusCode: '200%20OK' },
    });
  await fire();
  const idle = await ui.expectStatus('POST /api/cloudprnt (Abfrage)', 200, poll);
  ui.check(field(idle.json(), 'jobReady') === false, 'Der Drucker findet nichts');

  ui.print('       Die Annahme quittiert, danach ein Takt.');
  const acknowledged = await ui.expectStatus('POST /api/orders/:id/acknowledge', 200, () =>
    app.inject({
      method: 'POST',
      url: `/api/orders/${orderId}/acknowledge`,
      headers: { cookie },
      payload: {},
    }),
  );
  ui.check(field(acknowledged.json(), 'acknowledged') === true, 'Quittiert');
  await fire();

  const bons: string[][] = [];
  for (;;) {
    const ready = await poll();
    if (field(ready.json(), 'jobReady') !== true) break;
    const fetched = await ui.expectStatus('GET /api/cloudprnt (Bon abholen)', 200, () =>
      app.inject({ method: 'GET', url: '/api/cloudprnt', headers }),
    );
    bons.push(starPrntLines(Uint8Array.from(fetched.rawPayload)));
    await ui.expectStatus('DELETE /api/cloudprnt (gedruckt)', 200, () =>
      app.inject({ method: 'DELETE', url: '/api/cloudprnt?code=200%20OK', headers }),
    );
  }
  const [first] = bons;
  if (first === undefined) throw new Error('Vorführung: kein Bon abgeholt');
  ui.print(
    `       ${bons.length} Bons abgeholt. Der erste, aus den Bytes für den Drucker zurückgelesen:`,
  );
  ui.print(first.map((line) => `       │ ${line}`).join('\n'));
  ui.check(bons.length === 2, 'Lieferung: zwei Exemplare, Küche und Fahrer');
  ui.check(
    bons.every((bon) => bon.some((line) => line.includes(AI_TIME))),
    `Beide Bons zeigen „${AI_TIME}“: die vorgelesene Zeit, als solche erkennbar`,
  );
}

interface RequoteSteps {
  readonly fn: (name: string, callId: string, args: unknown) => Promise<unknown>;
  readonly quote: (
    callId: string,
    args: Record<string, unknown>,
  ) => Promise<{ quoteId: string; total: unknown; summary: string }>;
  readonly outcomeText: (answer: unknown) => string;
  readonly result: (answer: unknown) => unknown;
  readonly orderCount: () => Promise<unknown>;
  readonly orderTotal: (orderId: string) => Promise<unknown>;
  readonly callRow: (callId: string) => Promise<{ orderId: unknown; outcome: unknown }>;
  readonly changePrice: () => Promise<boolean>;
}

// Der Preis ändert sich zwischen Vorlesen und Ja: flovu legt nichts an, sondern gibt sofort ein neues Angebot mit
// neuer Summe und neuem Satz; erst das Ja dazu legt an.
async function demoRequote(ui: DemoUi, steps: RequoteSteps): Promise<void> {
  const { fn, quote, outcomeText, result, orderCount, callRow } = steps;
  const callId = demoId('call_demo');
  const oldTotal = 2 * PIZZA_CENTS;
  const newTotal = 2 * RAISED_PIZZA_CENTS;
  ui.print('\n   (y) Ein neuer Anruf: zwei Pizzen zum Abholen. Die KI liest vor.');
  const offered = await quote(callId, { order_type: 'pickup' });
  ui.print(`       Angebot ${short(offered.quoteId)}, Satz: „${offered.summary}“`);
  ui.check(offered.total === oldTotal, `Summe ${euro(oldTotal)}`);
  ui.print(
    `       Bevor der Anrufer Ja sagt, erhöht der Inhaber den Pizzapreis auf ${euro(RAISED_PIZZA_CENTS)}.`,
  );
  ui.check(await steps.changePrice(), 'Preis auf der Karte geändert');
  const before = await orderCount();
  const changed = await fn('create_order', callId, { quote_id: offered.quoteId });
  const renewed = String(field(result(changed), 'quote_id'));
  ui.print(`       Ergebnis: ${outcomeText(changed)}, neues Angebot ${short(renewed)}`);
  ui.print(`       Neuer Satz: „${text(changed, 'summary')}“`);
  ui.check(
    text(result(changed), 'outcome') === 'total_changed' &&
      text(result(changed), 'next_step') === 'requote' &&
      field(result(changed), 'total_cents') === newTotal &&
      renewed !== offered.quoteId &&
      // Der Satz setzt vor „€“ ein geschütztes Leerzeichen.
      text(changed, 'summary').replace(/\s/g, ' ').includes(euro(newTotal)),
    `requote: neue Nummer, neue Summe ${euro(newTotal)}, neuer Satz zum Vorlesen`,
  );
  ui.check(
    (await orderCount()) === before && (await callRow(callId)).orderId === null,
    'Keine Bestellung angelegt',
  );
  ui.print('       Die KI liest die neue Summe vor, der Anrufer sagt wieder Ja.');
  const done = await fn('create_order', callId, { quote_id: renewed });
  ui.print(`       Ergebnis: ${outcomeText(done)}`);
  const created = (await callRow(callId)).orderId;
  ui.check(
    text(result(done), 'outcome') === 'ordered' &&
      (await orderCount()) === Number(before) + 1 &&
      typeof created === 'string' &&
      (await steps.orderTotal(created)) === newTotal,
    `Jetzt angelegt, mit ${euro(newTotal)}`,
  );
}

interface ExtrasSteps {
  readonly fn: (name: string, callId: string, args: unknown) => Promise<unknown>;
  readonly result: (answer: unknown) => unknown;
  readonly outcomeText: (answer: unknown) => string;
  readonly seedParts: () => Promise<void>;
  readonly frozenLines: (callId: string) => Promise<readonly unknown[]>;
}

// Extra und „ohne“ am Telefon: Die KI nennt beides beim Gericht, wie der Anrufer es sagt; flovu ordnet es der Karte zu,
// rechnet Aufpreis und Ausgleich in der einen Rechnung und friert beides nach dem Ja in der Bestellung ein.
async function demoExtrasCall(ui: DemoUi, steps: ExtrasSteps): Promise<void> {
  const { fn, result, outcomeText } = steps;
  await steps.seedParts();
  const unit = RAISED_PIZZA_CENTS + CHEESE_CENTS - ONION_CREDIT_CENTS;
  const callId = demoId('call_demo');
  ui.print(
    '\n   (y2) Ein neuer Anruf: „Zwei Pizza Angenommen mit extra Käse, ohne Zwiebeln, zum Abholen.“' +
      `\n        Die Karte führt Käse für ${euro(CHEESE_CENTS)} Aufpreis und Zwiebeln mit ${euro(ONION_CREDIT_CENTS)} Ausgleich.`,
  );
  const checked = await fn('check_menu_item', callId, {
    query: 'Pizza Angenommen',
    extras: ['extra Käse'],
    without: ['ohne Zwiebeln'],
    order_type: 'pickup',
  });
  const found = result(checked);
  const optionIds = field(found, 'option_ids');
  const removedIds = field(found, 'removed_ingredient_ids');
  ui.print(
    `       check_menu_item: ${outcomeText(checked)}, die KI sagt: „${text(checked, 'say')}“`,
  );
  ui.check(
    text(found, 'outcome') === 'found' &&
      field(found, 'price_cents') === unit &&
      Array.isArray(optionIds) &&
      optionIds.length === 1 &&
      Array.isArray(removedIds) &&
      removedIds.length === 1,
    `Extra und Zutat per Namen zugeordnet; Preis je Stück vom Server: ${euro(unit)}`,
  );
  const quoted = await fn('quote_order', callId, {
    order_type: 'pickup',
    items: [
      {
        item_id: text(found, 'item_id'),
        variant_id: text(found, 'variant_id'),
        quantity: 2,
        option_ids: optionIds,
        removed_ingredient_ids: removedIds,
      },
    ],
    contact_name: NAME,
  });
  const summary = text(quoted, 'summary');
  ui.print(`       Satz: „${summary}“`);
  ui.check(
    field(result(quoted), 'total_cents') === 2 * unit &&
      summary.includes('extra Käse (erfunden)') &&
      summary.includes('ohne Zwiebeln (erfunden)'),
    `Die Zusammenfassung nennt „extra …“ und „ohne …“, Summe ${euro(2 * unit)}`,
  );
  const done = await fn('create_order', callId, { quote_id: text(result(quoted), 'quote_id') });
  ui.print(`       Ja; create_order: ${outcomeText(done)}`);
  const [line] = await steps.frozenLines(callId);
  ui.print(
    `       Eingefroren: Extras ${JSON.stringify(field(line, 'options_snapshot'))},` +
      ` ohne ${JSON.stringify(field(line, 'removals_snapshot'))}`,
  );
  ui.check(
    text(result(done), 'outcome') === 'ordered' &&
      JSON.stringify(field(line, 'options_snapshot')) ===
        JSON.stringify([{ name: 'Käse (erfunden)', surcharge_cents: CHEESE_CENTS }]) &&
      JSON.stringify(field(line, 'removals_snapshot')) ===
        JSON.stringify([{ name: 'Zwiebeln (erfunden)', credit_cents: ONION_CREDIT_CENTS }]),
    'Angelegt; Aufpreis und Ausgleich stehen eingefroren an der Position',
  );
}

interface ComboSteps {
  readonly fn: (name: string, callId: string, args: unknown) => Promise<unknown>;
  readonly result: (answer: unknown) => unknown;
  readonly outcomeText: (answer: unknown) => string;
  readonly orderCount: () => Promise<unknown>;
  // Legt Limonade und Angebot an und gibt Pizza und Limonade als Positionen zurück.
  readonly seedDuo: () => Promise<readonly Record<string, unknown>[]>;
  readonly orderOf: (callId: string) => Promise<unknown>;
}

// Kombi am Telefon (ADR 0065): Einmal weist flovu selbst darauf hin, einmal nennt der Anrufer das Angebot. Die KI
// schickt nur das Ja bzw. die Kennung; Zuordnung, Ersparnis und Summe rechnet der Server.
async function demoComboCall(ui: DemoUi, steps: ComboSteps): Promise<void> {
  const { fn, result, outcomeText, orderCount } = steps;
  const items = await steps.seedDuo();
  const menuTotal = RAISED_PIZZA_CENTS + LEMONADE_CENTS;
  const saving = menuTotal - DUO_CENTS;
  const args = { order_type: 'pickup', items, contact_name: NAME };
  // Der Satz setzt vor „€“ ein geschütztes Leerzeichen.
  const plain = (answer: unknown, key: string) => text(answer, key).replace(/\s/g, ' ');

  const hintCall = demoId('call_demo');
  ui.print(
    `\n   (y3) Neues Angebot auf der Karte: „${DUO_NAME}“, Pizza und Limonade für ${euro(DUO_CENTS)} statt ${euro(menuTotal)}.` +
      '\n        Ein Anrufer bestellt beides einzeln, ohne vom Angebot zu wissen.',
  );
  const hint = await fn('quote_order', hintCall, { ...args, combo_answer: '' });
  ui.print(`       quote_order: ${outcomeText(hint)}`);
  ui.print(`       Die KI sagt: „Übrigens: ${text(hint, 'say')} Möchten Sie das Angebot nehmen?“`);
  ui.check(
    text(result(hint), 'outcome') === 'combo_hint' &&
      field(result(hint), 'saving_cents') === saving &&
      plain(hint, 'say').includes(euro(saving)) &&
      text(result(hint), 'quote_id') === '',
    `Hinweis mit der echten Ersparnis ${euro(saving)}, noch ohne Angebotsnummer`,
  );
  ui.print('       Der Anrufer lehnt ab; die KI fragt den Preis noch zweimal ab.');
  const declined = [
    await fn('quote_order', hintCall, { ...args, combo_answer: 'nein' }),
    await fn('quote_order', hintCall, { ...args, combo_answer: 'nein' }),
  ];
  ui.check(
    declined.every(
      (answer) =>
        text(result(answer), 'outcome') === 'ok' &&
        field(result(answer), 'total_cents') === menuTotal,
    ),
    `Kein zweiter Hinweis in diesem Anruf; es gelten die Kartenpreise, ${euro(menuTotal)}`,
  );

  const namedCall = demoId('call_demo');
  ui.print('\n   (y4) Der nächste Anrufer sagt: „Ich nehme das Angebot Abendrunde, zum Abholen.“');
  const checked = await fn('check_menu_item', namedCall, {
    query: 'das Angebot Abendrunde',
    order_type: 'pickup',
  });
  const offerId = text(result(checked), 'offer_id');
  ui.print(
    `       check_menu_item: ${outcomeText(checked)}, Kennung ${short(offerId)}, kein Preis dabei`,
  );
  ui.check(
    text(result(checked), 'outcome') === 'combo_found' &&
      !JSON.stringify(checked).includes('cents'),
    'Angebot per Namen gefunden; die KI bekommt die Bestandteile, keinen Betrag',
  );
  const quoted = await fn('quote_order', namedCall, { ...args, combos: [{ offer_id: offerId }] });
  ui.print(`       Satz: „${text(quoted, 'summary')}“`);
  ui.check(
    field(result(quoted), 'total_cents') === DUO_CENTS &&
      text(quoted, 'summary').includes(`Angebot ${DUO_NAME} mit `) &&
      plain(quoted, 'summary').includes(euro(DUO_CENTS)),
    `Die Zusammenfassung nennt das Angebot, Summe ${euro(DUO_CENTS)} wie im Laden`,
  );
  const before = await orderCount();
  const quoteId = text(result(quoted), 'quote_id');
  const done = await fn('create_order', namedCall, { quote_id: quoteId });
  const again = await fn('create_order', namedCall, { quote_id: quoteId });
  const order = await steps.orderOf(namedCall);
  ui.print(`       Ja; create_order: ${outcomeText(done)}, danach noch einmal dieselbe Nummer.`);
  ui.check(
    text(result(done), 'outcome') === 'ordered' &&
      JSON.stringify(again) === JSON.stringify(done) &&
      (await orderCount()) === Number(before) + 1 &&
      field(order, 'total_cents') === DUO_CENTS &&
      text(order, 'name') === DUO_NAME,
    `Genau eine Bestellung, mit dem Angebot und ${euro(DUO_CENTS)}`,
  );
}
