import type { FastifyPluginAsync } from 'fastify';
import {
  acknowledgeOrder,
  advanceOrder,
  amendOrder,
  cancelOrder,
  changeOrderNote,
  completeDeliveryAddress,
  createOrder,
  readDayOrders,
  readOrderDetail,
  readOrderHistory,
  readOutageOrders,
  readOrderTimeOptions,
  rescheduleOrder,
  readTodayOrders,
  searchOrderIdsByPhoneSuffix,
} from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import {
  readCancelPrintOutcome,
  readCopyPrintStates,
  readPrintedUnacknowledged,
  readReprintNotice,
  readReprintStates,
} from '@fluvo/module-printing';
import {
  AcknowledgeOrderBodySchema,
  AdvanceOrderBodySchema,
  AmendOrderBodySchema,
  type AmendOrderInput,
  type AmendOrderResponse,
  CancelOrderBodySchema,
  type CancelOrderInput,
  type CancelOrderResponse,
  ChangeOrderNoteBodySchema,
  type ChangeOrderNoteResult,
  CompleteDeliveryAddressBodySchema,
  type CompleteDeliveryAddressInput,
  type CompleteDeliveryAddressResponse,
  CreateOrderBodySchema,
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  type FieldIssue,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  OrderIdSchema,
  OrderListViewSchema,
  type OrderListView,
  OutageOrdersResponseSchema,
  OrderTimeOptionsSchema,
  PhoneSuffixSearchBodySchema,
  PhoneSuffixSearchResponseSchema,
  RescheduleOrderBodySchema,
  isTerminalStatus,
  type OrderStatus,
  type ReprintNotice,
  AcknowledgeOrderResultSchema,
  AdvanceOrderResultSchema,
  AmendOrderResponseSchema,
  CancelOrderResponseSchema,
  CreateOrderResultSchema,
  RescheduleOrderResultSchema,
  CompleteDeliveryAddressResponseSchema,
  ChangeOrderNoteResultSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome, type CheckedOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { createSeenOnce } from '../seen-once.js';
import { actorOf, authOf, deviceThrottleKey, operatorMay } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';
import { answerOrderPreview } from './order-preview.js';

const OPERATOR_MAY = operatorMay('orders');

// Tenant, Rolle und Akteur kommen nur aus der Sitzung; die Body-Schemas sind strict und kennen diese
// Felder nicht, sodass ein Client sie nicht unterschieben kann. `channel='manual'` setzt der Server,
// weil diese Routen die manuelle Annahme sind. Fremde Bestellungen sind per RLS unsichtbar → 404.
// `POST /orders/:id/collect` ist stillgelegt (ADR 0033, fluvo kassiert nicht): uebergeben wird per
// `advance` nach `handed_over`. Der Kern-Befehl `recordCollection` bleibt fuer eine spaetere Rueckkehr.

export interface OrderRoutesOptions {
  readonly deps: ApiDeps;
  readonly listLimit: number;
  // Drossel der Rufnummern-Suche (ADR 0036 D2), eigene Instanz neben der Anmelde-Drossel.
  readonly searchThrottle: KeyedThrottle;
  // Drossel der Bestell-Vorschau, eigene Instanz: beim Tippen darf die Vorschau der Suche kein Budget
  // nehmen und umgekehrt.
  readonly previewThrottle: KeyedThrottle;
  // Drossel des Stands für den Internetausfall, eigene Instanz: er läuft nach jedem Neuladen mit und darf
  // der Vorschau beim Tippen kein Budget nehmen.
  readonly outageSnapshotThrottle: KeyedThrottle;
  // Drosseln von „Ändern“ und „Notiz“, je eine eigene Instanz: ein Geraet, das eine Route ausschoepft, bremst die
  // andere nicht.
  readonly amendThrottle: KeyedThrottle;
  readonly noteThrottle: KeyedThrottle;
  // Drossel der Lesewege der Uebersicht (Liste, Detail, Verlauf), eine Instanz fuer alle drei: ein Budget je
  // Geraet ueber die Wege, die die Uebersicht laufend neu laedt (ADR 0061 Punkt 8, Q52).
  readonly readThrottle: KeyedThrottle;
}

// Wie viele Log-Anlaesse (unvollstaendige Bestellung, gekuerzte Liste) sich die Route merkt, um jeden
// nur einmal zu protokollieren.
const LOG_ONCE_MEMORY = 5000;

// Lesewege der Uebersicht (Liste, Detail, Verlauf): ein Budget, weil alle drei dieselbe Drossel-Instanz
// zaehlen. Sie laeuft nach der Sitzungspruefung des Plugins (der Schluessel kommt aus der Sitzung) und vor
// jeder Datenbankarbeit der Route; gezaehlt wird auch eine Anfrage mit ungueltiger `view`.
function throttledRead(opts: OrderRoutesOptions) {
  return {
    preHandler: throttlePreHandler(
      opts.readThrottle,
      deviceThrottleKey,
      opts.deps.now,
      'throttle.order_read',
    ),
  };
}

interface OrderParams {
  readonly Params: { readonly id: string };
}

interface OrdersQuery {
  readonly Querystring: { readonly view?: string };
}

// Storno und, bei Erfolg, was mit dem Bon ist — in einer Transaktion: Die Bestellzeile hält der Kern-Befehl, die
// Aufträge werden nur gelesen (das Abholen sperrt erst den Auftrag, dann die Bestellung).
async function cancelWithPrintOutcome(
  tx: Tx,
  tenantId: string,
  input: CancelOrderInput,
  deps: ApiDeps,
): Promise<CancelOrderResponse> {
  const cancelled = await cancelOrder(tx, input, deps);
  if (!cancelled.ok) return cancelled;
  const printOutcome = await readCancelPrintOutcome(tx, { tenantId, orderId: input.order_id });
  return { ...cancelled, print_outcome: printOutcome };
}

// Ändern und, bei Erfolg, wo der Bon jedes Exemplars steht (FA-11) — in einer Transaktion: Die Bestellzeile hält der
// Kern-Befehl, die Aufträge werden nur gelesen. Auch eine Wiederholung bekommt den Stand, damit die Annahme dasselbe
// anbietet.
async function amendWithPrintCopies(
  tx: Tx,
  tenantId: string,
  input: AmendOrderInput,
  deps: ApiDeps,
): Promise<AmendOrderResponse> {
  const amended = await amendOrder(tx, input, deps);
  if (!amended.ok) return amended;
  const scope = { tenantId, orderId: input.order_id };
  const printCopies = await readCopyPrintStates(tx, scope);
  return { ...amended, print_copies: printCopies, ...(await openNotice(tx, scope)) };
}

// Nachtrag und, wenn fällig, der Pflicht-Hinweis; er sperrt den Nachtrag nie.
async function completeAddressWithNotice(
  tx: Tx,
  tenantId: string,
  input: CompleteDeliveryAddressInput,
  deps: ApiDeps,
): Promise<CompleteDeliveryAddressResponse> {
  const completed = await completeDeliveryAddress(tx, input, deps);
  if (!completed.ok) return completed;
  return { ...completed, ...(await openNotice(tx, { tenantId, orderId: input.order_id })) };
}

// Offener Pflicht-Hinweis je Zeile (ADR 0022 Punkt 9), damit die Liste ihn schon zeigt: dieselbe Ableitung wie das
// Detail, für alle Lieferungen der Seite in einer Abfrage, in derselben Transaktion. Beendete Bestellungen haben nie
// einen offenen Hinweis; die Liste „erledigt“ bleibt deshalb ohne, und die Tagesliste fragt nur nach offenen.
async function markReprintNotices<
  P extends {
    readonly orders: readonly {
      readonly id: string;
      readonly order_type: string;
      readonly status?: OrderStatus;
    }[];
  },
>(tx: Tx, tenantId: string, page: P): Promise<P> {
  const deliveries = page.orders
    .filter((row) => row.order_type === 'delivery')
    .filter((row) => row.status === undefined || !isTerminalStatus(row.status))
    .map((row) => row.id);
  const states = await readReprintStates(tx, { tenantId, orderIds: deliveries });
  return {
    ...page,
    orders: page.orders.map((row) =>
      (states.get(row.id)?.notice ?? null) === null ? row : { ...row, reprint_notice_open: true },
    ),
  };
}

// „Unquittiert gedruckt“ (FA-06 2a) nur, wo der Drucker bestätigt hat: Der Kern kennt nur den Auslöser, ob etwas auf
// Papier ist, weiß das Druck-Modul.
async function keepConfirmedPrints<
  P extends {
    readonly orders: readonly {
      readonly id: string;
      readonly printed_unacknowledged?: true | undefined;
    }[];
  },
>(tx: Tx, tenantId: string, page: P): Promise<P> {
  const triggered = page.orders.filter((row) => row.printed_unacknowledged).map((row) => row.id);
  if (triggered.length === 0) return page;
  const confirmed = await readPrintedUnacknowledged(tx, { tenantId, orderIds: triggered });
  return {
    ...page,
    orders: page.orders.map((row) => {
      if (confirmed.has(row.id)) return row;
      const { printed_unacknowledged: _unconfirmed, ...rest } = row;
      return rest;
    }),
  };
}

// Die Seite einer Liste in einer Transaktion; offene und Tagesliste tragen den offenen Pflicht-Hinweis je Zeile.
async function readListPage(
  tx: Tx,
  tenantId: string,
  view: OrderListView,
  now: Date,
  options: { readonly limit: number; readonly onInvalidRow: OnInvalidRow },
) {
  const { limit, onInvalidRow } = options;
  if (view === 'done') return readTodayOrders(tx, 'done', now, limit, { onInvalidRow });
  if (view === 'open') {
    const page = await readTodayOrders(tx, 'open', now, limit, { onInvalidRow });
    return markReprintNotices(tx, tenantId, await keepConfirmedPrints(tx, tenantId, page));
  }
  return markReprintNotices(tx, tenantId, await readDayOrders(tx, now, options));
}

type OnInvalidRow = (orderId: string, issues: readonly FieldIssue[]) => void;

// Pflicht-Hinweis, solange er offen ist (ADR 0022 Punkt 9). Der Server leitet ihn aus Papier-Grundlage und Ereignissen
// ab; eine Wiederholung mit demselben Schlüssel bekommt ihn deshalb ebenso, bis die Wahl protokolliert ist.
async function openNotice(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderId: string },
): Promise<{ readonly reprint_notice?: ReprintNotice }> {
  const notice = await readReprintNotice(tx, scope);
  return notice === null ? {} : { reprint_notice: notice };
}

export const orderRoutes: FastifyPluginAsync<OrderRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  // Je App-Instanz: die Uebersicht wird laufend neu geladen; ein dauerhaft kaputter Beleg oder eine
  // dauerhaft gekuerzte Liste soll nur einmal im Log stehen, nicht bei jedem Abruf. Schluessel tragen
  // den Tenant, damit sich Restaurants nie gegenseitig beeinflussen.
  const firstTime = createSeenOnce(LOG_ONCE_MEMORY);

  // Uebersicht: offene Bestellungen oder „erledigt heute"; Seite „Heute": alle des Geschaeftstags
  // (`view=day`). `view` ist Pflicht; fehlt sie oder ist sie ungueltig → 400. Inkonsistente Belege
  // kippen die Liste nicht (Decision D): sie stehen im `incomplete`-Feld und werden hier personenfrei
  // protokolliert (ID, Problemart, bei `invalid_list_row` Feldpfad und Zod-Code), je Bestellung und
  // Problemart einmal und als Warnung — die Liste funktioniert ja weiter. Die Antwort wird vor dem
  // Senden gegen das Lese-Schema geprueft.
  app.get<OrdersQuery>('/orders', throttledRead(opts), async (request, reply) => {
    const auth = authOf(request);
    const view = OrderListViewSchema.safeParse(request.query.view);
    if (!view.success) {
      return reply
        .code(400)
        .send({ error: 'invalid_input', issues: [{ path: 'view', code: 'invalid' }] });
    }
    const now = opts.deps.now();
    const limit = opts.listLimit;
    // Ursachen ausgesonderter Zeilen (nur Pfad und Code) — fuers Log, nie fuer die Antwort.
    const rowIssues = new Map<string, readonly FieldIssue[]>();
    const onInvalidRow = (orderId: string, issues: readonly FieldIssue[]): void => {
      rowIssues.set(orderId, issues);
    };
    const page = await withTenant(auth.tenantId, (tx) =>
      readListPage(tx, auth.tenantId, view.data, now, { limit, onInvalidRow }),
    );
    // Personenfrei: nur Bestell-ID und Problemart (kein Name/keine Adresse) — IDs duerfen geloggt werden.
    for (const item of page.incomplete) {
      if (!firstTime(`${auth.tenantId}:${item.id}:${item.problem}`)) continue;
      const issues = rowIssues.get(item.id);
      request.log.warn(
        { order_id: item.id, problem: item.problem, ...(issues === undefined ? {} : { issues }) },
        'order overview: incomplete order skipped',
      );
    }
    // Die Tagesliste gilt je Geschaeftstag: ohne das Datum im Schluessel stuende nach dem ersten
    // gekuerzten Tag nie wieder eine Kuerzung im Log.
    const truncatedScope = 'business_date' in page ? `day:${page.business_date}` : view.data;
    if (page.truncated && firstTime(`${auth.tenantId}:truncated:${truncatedScope}`)) {
      request.log.warn(
        { view: view.data, limit: opts.listLimit },
        'order overview: list truncated',
      );
    }
    const schema =
      view.data === 'open'
        ? OpenOrdersResponseSchema
        : view.data === 'done'
          ? DoneOrdersResponseSchema
          : DayOrdersResponseSchema;
    const checked = schema.safeParse(page);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
      throw new Error('GET /orders: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Stand für den Internetausfall (ADR 0013, Q10): alle offenen Bestellungen mit Gerichten in einem Aufruf,
  // ohne Name, Rufnummer, PLZ und Freitext; was das Tablet davon speichert, begrenzt die Form. Eine eigene
  // Route, damit die Listen-Antwort der Übersicht bleibt, wie sie ist. Beide Rollen dürfen lesen, weil auch der
  // Inhaber in der Annahme arbeitet (ADR 0050 Punkt 5). Inkonsistente Belege wie in der Liste personenfrei
  // protokolliert, je Bestellung und Problemart einmal. Statischer Pfad, gewinnt gegen `/orders/:id`.
  const throttleOutageSnapshot = throttlePreHandler(
    opts.outageSnapshotThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.outage_snapshot',
  );

  app.get(
    '/orders/outage-snapshot',
    { preHandler: throttleOutageSnapshot },
    async (request, reply) => {
      const auth = authOf(request);
      const rowIssues = new Map<string, readonly FieldIssue[]>();
      const now = opts.deps.now();
      const page = await withTenant(auth.tenantId, (tx) =>
        readOutageOrders(tx, now, {
          limit: opts.listLimit,
          onInvalidRow: (orderId, issues) => rowIssues.set(orderId, issues),
        }),
      );
      for (const item of page.incomplete) {
        if (!firstTime(`${auth.tenantId}:outage:${item.id}:${item.problem}`)) continue;
        const issues = rowIssues.get(item.id);
        request.log.warn(
          { order_id: item.id, problem: item.problem, ...(issues === undefined ? {} : { issues }) },
          'outage snapshot: incomplete order skipped',
        );
      }
      if (page.truncated && firstTime(`${auth.tenantId}:outage:truncated`)) {
        request.log.warn({ limit: opts.listLimit }, 'outage snapshot: list truncated');
      }
      const checked = OutageOrdersResponseSchema.safeParse({ ...page, tenant_id: auth.tenantId });
      if (!checked.success) {
        logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
        throw new Error('GET /orders/outage-snapshot: Antwort entspricht nicht dem Lese-Schema');
      }
      return reply.code(200).send(checked.data);
    },
  );

  // Detail einer Bestellung. Fremd/unbekannt/ungueltige ID → identisches 404 (kein Orakel; RLS macht
  // fremd == unbekannt, der Leser behandelt eine ungültige UUID ebenso als `not_found`). Ein offener Pflicht-Hinweis
  // steht mit darin, damit die Annahme ihn nach Neuladen wieder zeigt.
  app.get<OrderParams>('/orders/:id', throttledRead(opts), async (request, reply) => {
    const auth = authOf(request);
    const result = await withTenant(auth.tenantId, async (tx) => {
      const read = await readOrderDetail(tx, request.params.id);
      if (!read.ok) return read;
      const scope = { tenantId: auth.tenantId, orderId: read.detail.id };
      return { ...read, detail: { ...read.detail, ...(await openNotice(tx, scope)) } };
    });
    if (!result.ok) return reply.code(404).send({ error: 'not_found' });
    const checked = OrderDetailSchema.safeParse(result.detail);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
      throw new Error('GET /orders/:id: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Verlauf einer Bestellung. Fremd/unbekannt/ungueltige ID → dasselbe 404 wie beim Detail. Ein
  // Eintrag, der die Verlaufsform verletzt, fehlt in der Antwort (`omitted` zaehlt ihn) und steht
  // personenfrei im Log (Bestell-ID, Folgenummer, Art, Feldpfad und Code), je Eintrag einmal; ebenso
  // ein Eintrag, der nur seinen Kanal verlor.
  app.get<OrderParams>('/orders/:id/history', throttledRead(opts), async (request, reply) => {
    const auth = authOf(request);
    const orderId = request.params.id;
    const result = await withTenant(auth.tenantId, (tx) => readOrderHistory(tx, orderId));
    if (!result.ok) return reply.code(404).send({ error: 'not_found' });
    for (const entry of result.skipped) {
      if (!firstTime(`${auth.tenantId}:history:${orderId}:${entry.seq}`)) continue;
      request.log.warn(
        { order_id: orderId, seq: entry.seq, type: entry.type, issues: entry.issues },
        'order history: entry skipped',
      );
    }
    for (const entry of result.degraded) {
      if (!firstTime(`${auth.tenantId}:history:${orderId}:${entry.seq}:degraded:${entry.field}`))
        continue;
      request.log.warn(
        { order_id: orderId, seq: entry.seq, type: entry.type, field: entry.field },
        'order history: entry degraded',
      );
    }
    const checked = OrderHistoryResponseSchema.safeParse({
      entries: result.history,
      omitted: result.skipped.length,
    });
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
      throw new Error('GET /orders/:id/history: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Suche nach dem Ende der Rufnummer (Seite „Heute"). Der Begriff ist ein Personendatum und steht
  // deshalb nur im JSON-Body, nie in Pfad oder Query; ein Query-Parameter wird nicht gelesen, ohne
  // Body-Feld ist es 400. Die Antwort traegt nur IDs und das Kuerzungs-Flag der Tagesseite. Geloggt
  // wird nur, was der Request-Logger ohnehin schreibt (Methode, Routen-Muster, Status) — weder
  // Begriff noch Trefferzahl.
  //
  // Gedrosselt je Geraet, je Tenant und global (ADR 0036 D2): die Suche ist der einzige Leseweg, der
  // eine Rufnummer als Eingabe nimmt — ohne Bremse liesse sich die Tagesmenge Ziffer fuer Ziffer
  // abfragen. Schluessel ist das Geraet, nicht die Sitzung: eine Neuanmeldung gibt kein frisches
  // Budget. Gezaehlt wird vor der Body-Pruefung, damit auch ungueltige Versuche Budget kosten. Die
  // Geraete-ID lebt nur im Speicher der Drossel und wird nie geloggt.
  const throttleSearch = throttlePreHandler(
    opts.searchThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.search',
  );

  app.post(
    '/orders/search',
    { ...OPERATOR_MAY, preHandler: throttleSearch },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(PhoneSuffixSearchBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const now = opts.deps.now();
      const result = await withTenant(auth.tenantId, (tx) =>
        searchOrderIdsByPhoneSuffix(tx, now, body.phone_suffix, { limit: opts.listLimit }),
      );
      const checked = PhoneSuffixSearchResponseSchema.safeParse(result);
      if (!checked.success) {
        logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
        throw new Error('POST /orders/search: Antwort entspricht nicht dem Lese-Schema');
      }
      return reply.code(200).send(checked.data);
    },
  );

  // Vorschau einer Bestellung (ADR 0040): Rechnung und Urteil, ohne etwas anzulegen. Ablehnungen sind
  // das Ergebnis (200), kein Fehler — die Annahme zeigt sie an, bevor sie anlegt. Der Body kennt nur
  // Bestellart, Positionen und PLZ/Ortsteil; Uhr und Zeitzone kommen vom Server. Die Vorschau ist nur
  // Hinweis: `POST /orders` rechnet beim Anlegen neu.
  const throttlePreview = throttlePreHandler(
    opts.previewThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.preview',
  );

  app.post('/orders/preview', { ...OPERATOR_MAY, preHandler: throttlePreview }, (request, reply) =>
    answerOrderPreview(request, reply, opts.deps.now()),
  );

  app.post('/orders', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [CreateOrderResultSchema], (tx) =>
      createOrder(
        tx,
        // Wer eine Bestellung von Hand eintippt, hat sie gesehen: sie entsteht direkt quittiert.
        { ...body, channel: 'manual', acknowledged: true, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<OrderParams>('/orders/:id/advance', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AdvanceOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [AdvanceOrderResultSchema], (tx) =>
      advanceOrder(
        tx,
        { ...body, order_id: request.params.id, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Quittieren (Merkmal, kein Zustand). Eine ungueltige ID antwortet wie fremd/unbekannt mit 404 statt
  // 400, damit die Route kein Orakel fuer ID-Formen ist (gleiches Verhalten wie `GET /orders/:id`).
  app.post<OrderParams>('/orders/:id/acknowledge', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AcknowledgeOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const orderId = OrderIdSchema.safeParse(request.params.id);
    if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [AcknowledgeOrderResultSchema], (tx) =>
      acknowledgeOrder(
        tx,
        { ...body, order_id: orderId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Nachtrag fehlender Strasse und Hausnummer (ADR 0022, Nachtrag 2026-11-04). Annahme und Inhaber duerfen
  // beide, wie beim Quittieren. Die Adresse steht nur im Body. Ungueltige ID wie fremd/unbekannt: 404.
  app.post<OrderParams>('/orders/:id/delivery-address', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CompleteDeliveryAddressBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const orderId = OrderIdSchema.safeParse(request.params.id);
    if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
    let result: CheckedOutcome;
    try {
      result = await commandInTenant(auth.tenantId, [CompleteDeliveryAddressResponseSchema], (tx) =>
        completeAddressWithNotice(
          tx,
          auth.tenantId,
          { ...body, order_id: orderId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
      );
    } catch (error) {
      // Damit ein Serverfehler auffindbar bleibt: Nur IDs, kein Wert. Der Fehler selbst geht an den
      // Fehler-Handler, dessen Serializer die Meldung schwaerzt.
      request.log.error(
        {
          event: 'complete_delivery_address_failed',
          tenant_id: auth.tenantId,
          order_id: orderId.data,
        },
        'complete delivery address: command failed',
      );
      throw error;
    }
    await sendOutcome(reply, result);
    return reply;
  });

  // Aendern und Notiz sind je Geraet gedrosselt wie Suche und Vorschau, jede Route mit eigenem Budget. Gezaehlt
  // wird vor der Body-Pruefung, damit auch ungueltige Versuche Budget kosten.
  const throttleAmend = throttlePreHandler(
    opts.amendThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.amend',
  );
  const throttleNote = throttlePreHandler(
    opts.noteThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.note',
  );

  // Notiz aendern (FA-11 3d): nur Klasse a, keine Fassung und kein Betrag. Annahme und Inhaber duerfen beide.
  // Der Text steht nur im Body. Ungueltige ID wie fremd/unbekannt: 404.
  app.post<OrderParams>(
    '/orders/:id/note',
    { ...OPERATOR_MAY, preHandler: throttleNote },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(ChangeOrderNoteBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const orderId = OrderIdSchema.safeParse(request.params.id);
      if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
      let result: CheckedOutcome;
      try {
        result = await commandInTenant(auth.tenantId, [ChangeOrderNoteResultSchema], (tx) =>
          changeOrderNote(
            tx,
            { ...body, order_id: orderId.data, role: auth.role, actor: actorOf(auth) },
            opts.deps,
          ),
        );
      } catch (error) {
        // Damit ein Serverfehler auffindbar bleibt: Nur IDs, kein Wert. Der Fehler selbst geht an den
        // Fehler-Handler, dessen Serializer die Meldung schwaerzt.
        request.log.error(
          { event: 'change_order_note_failed', tenant_id: auth.tenantId, order_id: orderId.data },
          'change order note: command failed',
        );
        throw error;
      }
      await sendOutcome(reply, result);
      return reply;
    },
  );

  // Was sich an der Zeit umstellen laesst, mit den Uhrzeiten des Servers: Das Tablet rechnet keine. Fremd,
  // unbekannt und ungueltige ID: dasselbe 404 wie beim Detail.
  app.get<OrderParams>('/orders/:id/time', async (request, reply) => {
    const auth = authOf(request);
    const now = opts.deps.now();
    const result = await withTenant(auth.tenantId, (tx) =>
      readOrderTimeOptions(tx, request.params.id, now),
    );
    if (!result.ok) {
      return reply.code(result.reason === 'not_found' ? 404 : 409).send({ error: result.reason });
    }
    const checked = OrderTimeOptionsSchema.safeParse(result.options);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
      throw new Error('GET /orders/:id/time: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Zeit umstellen (FA-05): ein Merkmal, keine Fassung und kein Betrag. Annahme und Inhaber duerfen beide.
  // Ungueltige ID wie fremd/unbekannt: 404.
  app.post<OrderParams>('/orders/:id/time', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RescheduleOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const orderId = OrderIdSchema.safeParse(request.params.id);
    if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [RescheduleOrderResultSchema], (tx) =>
      rescheduleOrder(
        tx,
        { ...body, order_id: orderId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Bei Erfolg sagt die Antwort, was mit dem Bon ist (ADR 0009: kein Storno-Bon), gelesen in derselben Transaktion
  // direkt nach dem Storno. Auch eine Wiederholung bekommt ihn, damit die Annahme denselben Satz sagt.
  app.post<OrderParams>('/orders/:id/cancel', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CancelOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const input = { ...body, order_id: request.params.id, role: auth.role, actor: actorOf(auth) };
    const result = await commandInTenant(auth.tenantId, [CancelOrderResponseSchema], (tx) =>
      cancelWithPrintOutcome(tx, auth.tenantId, input, opts.deps),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Ungültige ID wie fremd/unbekannt: 404, wie bei Notiz und Quittieren. Bei Erfolg sagt die Antwort je Exemplar, wo
  // sein Bon steht.
  app.post<OrderParams>(
    '/orders/:id/amend',
    { ...OPERATOR_MAY, preHandler: throttleAmend },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(AmendOrderBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const orderId = OrderIdSchema.safeParse(request.params.id);
      if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
      const input = { ...body, order_id: orderId.data, role: auth.role, actor: actorOf(auth) };
      const result = await commandInTenant(auth.tenantId, [AmendOrderResponseSchema], (tx) =>
        amendWithPrintCopies(tx, auth.tenantId, input, opts.deps),
      );
      await sendOutcome(reply, result);
      return reply;
    },
  );
};
