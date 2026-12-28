import { randomBytes, randomUUID } from 'node:crypto';
import {
  createOrder,
  createOrderFromQuote,
  runOrderQuoteCleanup,
  saveOrderQuote,
  updateMenuItem,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectOrFail,
  newMigratorClient,
  type OrderableItem,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedIntakeTablet,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import type {
  CreateOrderFromQuoteResult,
  CreateOrderInput,
  CreateOrderResult,
  SavedQuoteDraft,
  SaveOrderQuoteResult,
} from '@fluvo/schemas';
import { registerVoiceAgentForTenant } from '../ops/register-voice-agent-write.js';
import { buildApp } from '../src/app.js';
import {
  clockAt,
  postRetellSigned,
  retellSignature,
  seedAnnahmeCookie,
  type DemoUi,
  type Migrator,
} from './demo-fixtures.js';
import { demoUnacknowledgedPrint } from './demo-unacknowledged-print-section.js';
import { demoVoiceOrderCall } from './demo-voice-order-call-section.js';

// Abschnitt „Anrufmanager KI: Bestellung nach dem Ja“ der Vorführung (ADR 0070): Die Telefon-KI liest die Summe vor
// und legt nach dem Ja mit dieser Summe an. `createOrder` rechnet neu und legt nur an, wenn der zahlbare Betrag gleich
// geblieben ist; sonst nennt es die neue Summe und schreibt nichts. Kein Retell, kein externer Aufruf: die Telefon-KI
// ist hier nur der Akteur `voice` am Kern-Befehl. Alles erfunden; die Ausgabe nennt nur Beträge, Codes und Nummern.
// Danach das Angebot mit Nummer: Die Summe kommt aus einem abgelegten Angebot, angelegt wird nur über dessen Nummer.

const POSTAL = '99952';
const PIZZA_CENTS = 950;
const RAISED_PIZZA_CENTS = 1050;
const FEE_CENTS = 250;
const DELIVERY_MINUTES = 35;
const OWNER = 'user:0a11ce00-0000-4000-8000-0000000000e1';

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

function numberField(row: unknown, key: string): number | null {
  if (typeof row !== 'object' || row === null || !(key in row)) return null;
  const value: unknown = Reflect.get(row, key);
  return typeof value === 'number' ? value : null;
}

function short(id: string): string {
  return `${id.slice(0, 8)}…`;
}

function minutesLater(at: Date, minutes: number): Date {
  return new Date(at.getTime() + minutes * 60 * 1000);
}

function textField(row: unknown, key: string): string {
  if (typeof row !== 'object' || row === null || !(key in row)) return '';
  const value: unknown = Reflect.get(row, key);
  return typeof value === 'string' ? value : '';
}

function orderTotalOf(
  migrator: Migrator,
  tenantId: string,
  orderId: string,
): Promise<number | null> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query(
      `select total_cents::int as total_cents from orders where id = $1`,
      [orderId],
    );
    return numberField(res.rows[0], 'total_cents');
  });
}

export async function demoVoiceOrder(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    52,
    'Anrufmanager KI: Bestellung nach dem Ja',
    'Die Telefon-KI liest dem Anrufer die Summe vor und legt erst nach seinem Ja an — und zwar mit genau dieser Summe. flovu rechnet beim Anlegen neu. Ist die Summe gleich geblieben, entsteht die Bestellung. Hat sich in der Zwischenzeit ein Preis geändert, entsteht nichts: keine Bestellung, keine Bestellnummer, kein Eintrag im Protokoll; flovu nennt die neue Summe, damit die KI sie noch einmal vorlesen kann. Die Annahme am Tablet braucht das nicht, sie sieht die Summe auf dem Bildschirm.',
  );
  const now = new Date();
  const deps = clockAt(now);

  const tenant = await seedTenant(migrator, { name: 'Pizzeria Vorgelesen (erfunden)' });
  const tree = await seedMenuTree(migrator, tenant.id);
  const pizza = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Vorgelesen (erfunden)',
    variantName: 'normal',
    priceCents: PIZZA_CENTS,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Vorgelesen (erfunden)',
    deliveryFeeCents: FEE_CENTS,
    minOrderCents: 0,
    deliveryTimeMinutes: DELIVERY_MINUTES,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zone, POSTAL);
  await seedAlwaysOpen(migrator, tenant.id);
  await seedIntakeTablet(migrator, tenant.id);
  const cookie = await seedAnnahmeCookie(migrator, tenant.id, now);

  // Zwei Pizzen als Lieferung, wie die Telefon-KI sie nach dem Ja anlegt.
  const voiceDelivery = (key: string, expectedCents: number): CreateOrderInput => ({
    order_type: 'delivery',
    channel: 'voice',
    actor: 'voice',
    idempotency_key: key,
    items: [{ item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 2 }],
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 052',
    delivery_address: { street: 'Erfundene Gasse', house_number: '1', postal_code: POSTAL },
    expected_total_cents: expectedCents,
  });
  const create = (input: CreateOrderInput): Promise<CreateOrderResult> =>
    withTenant<CreateOrderResult>(tenant.id, (tx) => createOrder(tx, input, deps));

  const totalOf = (orderId: string): Promise<number | null> =>
    orderTotalOf(migrator, tenant.id, orderId);
  const createdEvents = (orderId: string): Promise<number | null> =>
    runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query(
        `select count(*)::int as n from order_events where order_id = $1 and type = 'order.created'`,
        [orderId],
      );
      return numberField(res.rows[0], 'n');
    });
  // Bestellungen, Protokolleinträge und nächste Bestellnummer: ein abgelehnter Versuch ändert nichts davon.
  const writeState = (): Promise<string> =>
    runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query(
        `select (select count(*) from orders)::int as orders,
                (select count(*) from order_events)::int as events,
                (select coalesce(max(next_order_number), 0) from order_counters)::text as next`,
      );
      const row: unknown = res.rows[0];
      return `${numberField(row, 'orders')}/${numberField(row, 'events')}/${textField(row, 'next')}`;
    });

  const firstTotal = 2 * PIZZA_CENTS + FEE_CENTS;
  const raisedTotal = 2 * RAISED_PIZZA_CENTS + FEE_CENTS;

  ui.print(
    `\n   (a) Zwei Pizzen zu je ${euro(PIZZA_CENTS)} als Lieferung, Liefergebühr ${euro(FEE_CENTS)}.` +
      `\n       Die KI liest vor: „Das macht ${euro(firstTotal)}.“ Der Anrufer sagt Ja.`,
  );
  const firstKey = `demo-vorgelesen-${randomUUID()}`;
  const first = await create(voiceDelivery(firstKey, firstTotal));
  ui.print(`       Ergebnis: ${first.ok ? `angelegt, Nummer ${first.order_number}` : first.error}`);
  if (!first.ok) throw new Error('Vorführung: die erste Bestellung wurde nicht angelegt');
  ui.check((await totalOf(first.order_id)) === firstTotal, `Angelegt, Summe ${euro(firstTotal)}`);
  ui.check((await createdEvents(first.order_id)) === 1, 'Genau ein Protokolleintrag „angelegt“');

  ui.print(
    `\n   (b) Der Inhaber erhöht danach den Pizzapreis auf ${euro(RAISED_PIZZA_CENTS)}.` +
      `\n       Ein zweiter Anrufer hat die alte Summe ${euro(firstTotal)} gehört und Ja gesagt.`,
  );
  const raised = await withTenant(tenant.id, (tx) =>
    updateMenuItem(
      tx,
      {
        role: 'owner',
        actor: OWNER,
        item_id: pizza.itemId,
        variant_prices: [{ variant_id: pizza.variantId, price_cents: RAISED_PIZZA_CENTS }],
      },
      deps,
    ),
  );
  ui.check(raised.ok && raised.changed, `Preis auf der Karte jetzt ${euro(RAISED_PIZZA_CENTS)}`);
  const secondKey = `demo-vorgelesen-${randomUUID()}`;
  const beforeChanged = await writeState();
  const changed = await create(voiceDelivery(secondKey, firstTotal));
  const changedTotal =
    !changed.ok && changed.error === 'total_changed' ? changed.total_cents : null;
  ui.print(
    `       Ergebnis: ${changed.ok ? 'angelegt' : changed.error}` +
      (changedTotal === null ? '' : `, neue Summe ${euro(changedTotal)}`),
  );
  ui.check(
    changedTotal === raisedTotal,
    `Nicht angelegt, flovu nennt die neue Summe ${euro(raisedTotal)}`,
  );
  ui.check(
    (await writeState()) === beforeChanged,
    'Keine Bestellung, keine Bestellnummer verbraucht, kein Protokolleintrag',
  );

  ui.print(
    `\n   (c) Die KI liest die neue Summe ${euro(raisedTotal)} vor, der Anrufer sagt wieder Ja.` +
      '\n       Sie legt mit demselben Schlüssel wie eben an, denn der erste Versuch hat nichts geschrieben.',
  );
  const second = await create(voiceDelivery(secondKey, raisedTotal));
  ui.print(
    `       Ergebnis: ${second.ok ? `angelegt, Nummer ${second.order_number}` : second.error}`,
  );
  if (!second.ok) throw new Error('Vorführung: die zweite Bestellung wurde nicht angelegt');
  ui.check(
    (await totalOf(second.order_id)) === raisedTotal,
    `Angelegt, Summe ${euro(raisedTotal)}`,
  );
  ui.check(
    Number(second.order_number) === Number(first.order_number) + 1,
    `Bestellnummer ${second.order_number} folgt direkt auf ${first.order_number}`,
  );

  ui.print(
    '\n   (d) Die Verbindung zur KI hakte, sie schickt die Bestellung aus (a) noch einmal —' +
      `\n       mit demselben Schlüssel und der alten Summe ${euro(firstTotal)}, obwohl der Preis inzwischen höher ist.`,
  );
  const beforeReplay = await writeState();
  const replay = await create(voiceDelivery(firstKey, firstTotal));
  ui.print(`       Ergebnis: ${replay.ok ? `Nummer ${replay.order_number}` : replay.error}`);
  ui.check(
    replay.ok && replay.order_id === first.order_id && replay.order_number === first.order_number,
    `Dieselbe Bestellung wie in (a), Nummer ${first.order_number}`,
  );
  ui.check((await totalOf(first.order_id)) === firstTotal, `Ihre Summe bleibt ${euro(firstTotal)}`);
  ui.check((await writeState()) === beforeReplay, 'Keine zweite Bestellung, kein neuer Eintrag');

  ui.print(
    '\n   (e) Die Annahme am Tablet schickt eine erwartete Summe mit — das ist dort nicht vorgesehen:',
  );
  const app = buildApp({ deps });
  try {
    const beforeRoute = await writeState();
    const res = await ui.expectStatus('POST /api/orders mit expected_total_cents', 400, () =>
      app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie },
        payload: {
          order_type: 'pickup',
          idempotency_key: `demo-vorgelesen-${randomUUID()}`,
          items: [{ item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 1 }],
          expected_total_cents: RAISED_PIZZA_CENTS,
        },
      }),
    );
    const body: unknown = res.json();
    const issues: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'issues') : undefined;
    const codes = Array.isArray(issues)
      ? issues.map((issue: unknown) => textField(issue, 'code'))
      : [];
    ui.print(`       Code: ${textField(body, 'error')}, Grund: ${codes.join(', ')}`);
    ui.check(
      textField(body, 'error') === 'invalid_input' && codes.join() === 'unrecognized_keys',
      'Abgelehnt als unbekanntes Feld',
    );
    ui.check((await writeState()) === beforeRoute, 'Nichts geschrieben');
  } finally {
    await app.close();
  }

  await demoQuoteNumber(migrator, ui, tenant.id, now, {
    order_type: 'delivery',
    items: [{ item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 2 }],
    contact_name: 'Erika Beispiel (erfunden)',
    contact_phone: '+49 30 23125 052',
    delivery_address: { street: 'Erfundene Gasse', house_number: '1', postal_code: POSTAL },
  });
  await demoQuoteCall(migrator, ui, tenant.id, now, pizza);
  await demoVoiceOrderCall(migrator, ui, now);
  await demoUnacknowledgedPrint(migrator, ui, now);
}

// Angebot mit Nummer (ADR 0070): Die KI legt den Entwurf ab und bekommt Nummer und Summe vom Server; nach dem Ja
// schickt sie nur die Nummer. Nur das jüngste Angebot eines Gesprächs gilt, jedes höchstens zehn Minuten.
async function demoQuoteNumber(
  migrator: Migrator,
  ui: DemoUi,
  tenantId: string,
  now: Date,
  draft: SavedQuoteDraft,
): Promise<void> {
  ui.print(
    '\n   Ab hier mit Angebotsnummer: Die KI legt die Bestellung zuerst als Angebot ab. flovu rechnet es und gibt' +
      '\n   Nummer und Summe zurück; nach dem Ja schickt die KI nur noch die Nummer, Positionen und Preise bleiben' +
      '\n   beim Server. Ein Angebot gilt zehn Minuten, und im selben Gespräch gilt nur das jüngste.',
  );
  const save = (
    conversation: string,
    quoteDraft: SavedQuoteDraft,
    at: Date,
  ): Promise<SaveOrderQuoteResult> =>
    withTenant<SaveOrderQuoteResult>(tenantId, (tx) =>
      saveOrderQuote(
        tx,
        { conversation_ref: conversation, actor: 'voice', draft: quoteDraft },
        clockAt(at),
      ),
    );
  const order = (
    quoteId: string,
    conversation: string,
    at: Date,
  ): Promise<CreateOrderFromQuoteResult> =>
    withTenant<CreateOrderFromQuoteResult>(tenantId, (tx) =>
      createOrderFromQuote(
        tx,
        { quote_id: quoteId, conversation_ref: conversation, actor: 'voice', channel: 'voice' },
        clockAt(at),
      ),
    );
  const quoteCount = (): Promise<number | null> =>
    runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(`select count(*)::int as n from order_quotes`);
      return numberField(res.rows[0], 'n');
    });
  const resultText = (result: CreateOrderFromQuoteResult): string =>
    result.ok ? `Bestellnummer ${result.order_number}` : result.error;

  const conversation = randomUUID();
  const expectedTotal = 2 * RAISED_PIZZA_CENTS + FEE_CENTS;
  ui.print(
    `\n   (f) Ein dritter Anrufer bestellt zwei Pizzen als Lieferung. Die KI legt das Angebot ab.`,
  );
  const saved = await save(conversation, draft, now);
  if (!saved.ok) throw new Error(`Vorführung: Angebot nicht abgelegt (${saved.error})`);
  ui.print(
    `       Ergebnis: Angebot ${short(saved.quote_id)}, Summe ${euro(saved.total_cents)}` +
      ` (Pizzen ${euro(saved.subtotal_cents)}, Liefergebühr ${euro(saved.delivery_fee_cents ?? 0)})`,
  );
  ui.check(saved.total_cents === expectedTotal, `flovu rechnet ${euro(expectedTotal)}`);
  ui.check(
    saved.expires_at === minutesLater(now, 10).toISOString(),
    'Das Angebot gilt zehn Minuten',
  );

  ui.print(
    `\n   (g) Die KI liest „Das macht ${euro(saved.total_cents)}.“ vor, der Anrufer sagt Ja.` +
      '\n       Die KI schickt nur die Angebotsnummer.',
  );
  const created = await order(saved.quote_id, conversation, minutesLater(now, 1));
  ui.print(`       Ergebnis: ${created.ok ? 'angelegt, ' : ''}${resultText(created)}`);
  if (!created.ok) throw new Error('Vorführung: aus dem Angebot wurde nichts angelegt');
  ui.check(
    (await orderTotalOf(migrator, tenantId, created.order_id)) === saved.total_cents,
    `Die Bestellung hat die Summe des Angebots, ${euro(saved.total_cents)}`,
  );

  ui.print('\n   (h) Die Verbindung hakte, die KI schickt dieselbe Angebotsnummer noch einmal.');
  const again = await order(saved.quote_id, conversation, minutesLater(now, 2));
  ui.print(`       Ergebnis: ${resultText(again)}`);
  ui.check(
    again.ok && again.order_id === created.order_id && again.order_number === created.order_number,
    `Dieselbe Bestellung, Nummer ${created.order_number}; keine zweite`,
  );

  ui.print(
    '\n   (i) Ein vierter Anrufer bestellt erst eine Pizza, ändert dann auf zwei. Die KI legt ein neues Angebot' +
      '\n       im selben Gespräch ab und schickt versehentlich die Nummer des ersten.',
  );
  const changing = randomUUID();
  const onePizza: SavedQuoteDraft = {
    ...draft,
    items: draft.items.map((item) => ({ ...item, quantity: 1 })),
  };
  const older = await save(changing, onePizza, now);
  const newer = await save(changing, draft, minutesLater(now, 1));
  if (!older.ok || !newer.ok) throw new Error('Vorführung: Angebote nicht abgelegt');
  ui.print(
    `       Angebot ${short(older.quote_id)} über ${euro(older.total_cents)}, danach` +
      ` ${short(newer.quote_id)} über ${euro(newer.total_cents)}`,
  );
  const superseded = await order(older.quote_id, changing, minutesLater(now, 2));
  ui.print(`       Ergebnis für das ältere: ${resultText(superseded)}`);
  ui.check(
    !superseded.ok && superseded.error === 'quote_superseded',
    'Das ältere Angebot gilt nicht mehr, nichts angelegt',
  );

  ui.print(
    '\n   (j) Ein fünfter Anrufer sagt erst nach elf Minuten Ja — sein Angebot ist abgelaufen.',
  );
  const late = randomUUID();
  const lateQuote = await save(late, draft, now);
  if (!lateQuote.ok) throw new Error('Vorführung: Angebot nicht abgelegt');
  const expired = await order(lateQuote.quote_id, late, minutesLater(now, 11));
  ui.print(`       Ergebnis: ${resultText(expired)}`);
  ui.check(
    !expired.ok && expired.error === 'quote_expired',
    'Abgelaufen, nichts angelegt; die KI rechnet ein neues Angebot',
  );

  ui.print(
    '\n   (k) Der Aufräum-Takt läuft jede Minute und löscht abgelaufene Angebote. Ein Angebot von vor' +
      '\n       fünf Minuten ist noch gültig und bleibt.',
  );
  const fresh = await save(randomUUID(), draft, minutesLater(now, 6));
  if (!fresh.ok) throw new Error('Vorführung: Angebot nicht abgelegt');
  const before = await quoteCount();
  const cleanup = await runOrderQuoteCleanup({
    now: () => minutesLater(now, 11),
    listTenants: () => Promise.resolve([tenantId]),
  });
  const after = await quoteCount();
  ui.print(
    `       Ergebnis: ${cleanup.deleted} abgelaufene gelöscht, vorher ${before} Angebote, jetzt ${after}`,
  );
  ui.check(
    before !== null && after === 1 && cleanup.deleted === before - 1,
    'Nur das noch gültige Angebot ist übrig',
  );
  const afterCleanup = await order(saved.quote_id, conversation, minutesLater(now, 12));
  ui.check(
    afterCleanup.ok && afterCleanup.order_number === created.order_number,
    `Auch nach dem Aufräumen findet eine Wiederholung die Bestellung ${created.order_number}`,
  );
}

const EVENTS_URL = '/api/voice/retell/events';
const FUNCTIONS_URL = '/api/voice/retell/functions';
// Erfundene Testnummer aus dem Bereich +49 30 23125 …; sie erscheint nie in der Ausgabe.
const CALLER = '+493023125053';
const CALL_SECONDS = 120;

function demoId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

function objectField(row: unknown, key: string): unknown {
  return typeof row === 'object' && row !== null ? Reflect.get(row, key) : undefined;
}

// `quote_order` ueber den Eingang von Retell (ADR 0070): Der Server legt das Angebot unter seiner eigenen Kennung des
// Gespraechs ab (der Zeile des Anrufs), liest eine Zusammenfassung zum Vorlesen zurueck, macht bei jeder Aenderung das
// aeltere Angebot ungueltig und verwirft am Ende des Anrufs alle Angebote. Selbst signierte Aufrufe, kein Retell.
async function demoQuoteCall(
  migrator: Migrator,
  ui: DemoUi,
  tenantId: string,
  now: Date,
  pizza: OrderableItem,
): Promise<void> {
  ui.print(
    '\n   Ab hier über den Eingang von Retell, mit selbst signierten Aufrufen: Die KI ruft quote_order mit Name und' +
      '\n   Adresse auf. flovu legt das Angebot unter seiner eigenen Kennung des Gesprächs ab und gibt den Satz zum' +
      '\n   Vorlesen zurück. Eine übermittelte Rufnummer geht vor; eine genannte zählt nur, wenn keine ankam.',
  );
  const key = `key_demo_${randomBytes(24).toString('hex')}`;
  const agentId = demoId('agent_demo');
  const registered = await registerVoiceAgentForTenant(tenantId, agentId);
  if (!registered.ok) throw new Error('Vorführung: Agent nicht eingetragen');
  const app = buildApp({
    deps: clockAt(now),
    // `inject` schickt von Loopback; nur diese Quelle steht in der Liste der Absender.
    voice: { retellApiKeys: [key], retellSourceIps: ['127.0.0.1'] },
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
  const quoteOrder = async (callId: string, args: unknown): Promise<unknown> => {
    const res = await send(FUNCTIONS_URL, { name: 'quote_order', args, call: call(callId) });
    if (res.statusCode !== 200)
      throw new Error(`Vorführung: quote_order lieferte ${res.statusCode}`);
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
  const callRowId = (callId: string): Promise<string> =>
    runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(
        `select id::text as id from voice_calls where provider_call_id = $1`,
        [callId],
      );
      return textField(res.rows[0], 'id');
    });
  const quoteState = (quoteId: string): Promise<{ conversation: string; valid: boolean } | null> =>
    runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(
        `select conversation_ref::text as conversation, superseded_at is null as valid
           from order_quotes where id = $1`,
        [quoteId],
      );
      const row: unknown = res.rows[0];
      if (row === undefined) return null;
      return {
        conversation: textField(row, 'conversation'),
        valid: objectField(row, 'valid') === true,
      };
    });
  const quotesOfCall = async (callId: string): Promise<number | null> => {
    const conversation = await callRowId(callId);
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(
        `select count(*)::int as n from order_quotes where conversation_ref::text = $1`,
        [conversation],
      );
      return numberField(res.rows[0], 'n');
    });
  };
  const resultOf = (answer: unknown): unknown => objectField(answer, 'result');
  const position = [{ item_id: pizza.itemId, variant_id: pizza.variantId, quantity: 2 }];
  const name = 'Erika Beispiel (erfunden)';
  const twoPizzas = 2 * RAISED_PIZZA_CENTS;

  try {
    const callId = demoId('call_demo');
    ui.print('\n   (l) Retell meldet den Beginn eines Anrufs.');
    await ui.expectStatus('call_started', 204, () => event('call_started', callId));

    ui.print(
      '\n   (m) Der Anrufer will zwei Pizzen abholen, auf den Namen Erika Beispiel (erfunden).',
    );
    const pickup = await quoteOrder(callId, {
      order_type: 'pickup',
      items: position,
      contact_name: name,
    });
    const pickupId = textField(resultOf(pickup), 'quote_id');
    ui.print(`       Angebot ${short(pickupId)}, Satz: „${textField(pickup, 'summary')}“`);
    ui.check(
      numberField(resultOf(pickup), 'total_cents') === twoPizzas,
      `Summe vom Server: ${euro(twoPizzas)}`,
    );
    const pickupState = await quoteState(pickupId);
    const conversation = await callRowId(callId);
    ui.check(
      pickupState?.conversation === conversation && conversation !== callId,
      'Abgelegt unter der Kennung des Anrufs bei flovu, nicht unter der Anruf-ID von Retell',
    );

    ui.print('\n   (n) Er möchte doch liefern lassen; die KI kennt die Hausnummer noch nicht.');
    const noNumber = await quoteOrder(callId, {
      order_type: 'delivery',
      items: position,
      contact_name: name,
      delivery_address: { street: 'Erfundene Gasse', postal_code: POSTAL },
    });
    ui.print(
      `       Ergebnis: ${textField(resultOf(noNumber), 'outcome')} → ${textField(resultOf(noNumber), 'next_step')},` +
        ` Satz: „${textField(noNumber, 'say')}“`,
    );
    ui.check(
      textField(resultOf(noNumber), 'next_step') === 'ask_street' &&
        !('summary' in Object(noNumber)),
      'Die KI fragt nach Straße und Hausnummer, ohne Zusammenfassung',
    );
    ui.check(
      (await quoteState(pickupId))?.valid === false,
      'Das Angebot zum Abholen gilt nicht mehr',
    );

    ui.print('\n   (o) Mit voller Adresse: Erfundene Gasse 1.');
    const delivery = await quoteOrder(callId, {
      order_type: 'delivery',
      items: position,
      contact_name: name,
      delivery_address: { street: 'Erfundene Gasse', house_number: '1', postal_code: POSTAL },
    });
    const deliveryId = textField(resultOf(delivery), 'quote_id');
    const summary = textField(delivery, 'summary');
    ui.print(`       Angebot ${short(deliveryId)}, Satz: „${summary}“`);
    ui.check(
      numberField(resultOf(delivery), 'total_cents') === twoPizzas + FEE_CENTS &&
        summary.includes('Lieferadresse Erfundene Gasse 1,') &&
        summary.includes(`in etwa ${DELIVERY_MINUTES} Minuten`),
      `Summe ${euro(twoPizzas + FEE_CENTS)} mit Liefergebühr, Straße und Lieferzeit im Satz`,
    );

    ui.print(
      '\n   (p) Die KI schickt eine Summe bzw. eine Kundenkennung mit — beides setzt nur der Server.',
    );
    for (const [label, extra] of [
      ['Summe', { total_cents: 1 }],
      ['Kundenkennung', { customer_id: demoId('customer') }],
    ] as const) {
      const rejected = await quoteOrder(callId, {
        order_type: 'delivery',
        items: position,
        contact_name: name,
        delivery_address: { street: 'Erfundene Gasse', house_number: '1', postal_code: POSTAL },
        ...extra,
      });
      const issues = objectField(rejected, 'issues');
      const codes = Array.isArray(issues)
        ? issues.map((issue: unknown) => textField(issue, 'code'))
        : [];
      ui.print(`       ${label}: ${textField(rejected, 'error')} (${codes.join(', ')})`);
      ui.check(
        textField(rejected, 'error') === 'invalid_arguments',
        `${label} abgelehnt, Wert nicht genannt`,
      );
    }
    ui.check(
      (await quoteState(deliveryId))?.valid === false,
      'Das Angebot zum Liefern gilt danach nicht mehr',
    );

    ui.print('\n   (q) Ein zweiter Anruf legt ein Angebot ab; dann legt der erste Anrufer auf.');
    const otherCall = demoId('call_demo');
    const other = await quoteOrder(otherCall, {
      order_type: 'pickup',
      items: position,
      contact_name: name,
    });
    ui.check(textField(resultOf(other), 'outcome') === 'ok', 'Angebot des zweiten Anrufs abgelegt');
    await ui.expectStatus('call_ended des ersten Anrufs', 204, () => event('call_ended', callId));
    const firstLeft = await quotesOfCall(callId);
    const otherLeft = await quotesOfCall(otherCall);
    ui.print(`       Angebote des ersten Anrufs: ${firstLeft}, des zweiten: ${otherLeft}`);
    ui.check(firstLeft === 0 && otherLeft === 1, 'Nur die Angebote des beendeten Anrufs sind weg');

    ui.print('\n   (r) Ein verspäteter quote_order für den beendeten Anruf.');
    const late = await quoteOrder(callId, {
      order_type: 'pickup',
      items: position,
      contact_name: name,
    });
    ui.print(`       Ergebnis: ${textField(late, 'error')} → ${textField(late, 'next_step')}`);
    ui.check(
      textField(late, 'next_step') === 'hand_to_human' && (await quotesOfCall(callId)) === 0,
      'Übergabe an einen Menschen, kein neues Angebot',
    );

    ui.print(
      '\n   (s) Während der zweite Anruf endet, hält gerade eine andere Transaktion seine Zeile gesperrt.' +
        '\n       flovu wartet die Sperrfrist ab und bittet Retell, das Ende später noch einmal zu schicken.',
    );
    const holder = await connectOrFail(newMigratorClient());
    try {
      await holder.query('begin');
      await holder.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      await holder.query(`select id from voice_calls where provider_call_id = $1 for update`, [
        otherCall,
      ]);
      const busy = await ui.expectStatus('call_ended bei gesperrtem Gespräch', 503, () =>
        event('call_ended', otherCall),
      );
      ui.print(`       Antwort: ${textField(busy.json(), 'error')}`);
      await holder.query('rollback');
    } finally {
      // Nach einem Fehler oben noch offen, sonst schon beendet; das Schliessen darunter raeumt in jedem Fall auf.
      await holder.query('rollback').catch(() => undefined);
      await closeQuietly(holder);
    }
    ui.check((await quotesOfCall(otherCall)) === 1, 'Nichts geändert, das Angebot liegt noch');
    await ui.expectStatus('call_ended noch einmal, jetzt frei', 204, () =>
      event('call_ended', otherCall),
    );
    ui.check((await quotesOfCall(otherCall)) === 0, 'Jetzt sind auch seine Angebote verworfen');
  } finally {
    await app.close();
  }
}
