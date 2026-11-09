import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import {
  acknowledgeOrder,
  advanceOrder,
  amendOrder,
  cancelOrder,
  changeOrderNote,
  completeDeliveryAddress,
  createOrder,
  previewOrder,
  readDayOrders,
  readOrderDetail,
  readOrderHistory,
  readOutageOrders,
  readOrderTimeOptions,
  rescheduleOrder,
  readTodayOrders,
  searchOrderIdsByPhoneSuffix,
  type RowIssue,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  AcknowledgeOrderBodySchema,
  AcknowledgeOrderInputSchema,
  AdvanceOrderBodySchema,
  AmendOrderBodySchema,
  CancelOrderBodySchema,
  ChangeOrderNoteBodySchema,
  ChangeOrderNoteInputSchema,
  type ChangeOrderNoteResult,
  CompleteDeliveryAddressBodySchema,
  CompleteDeliveryAddressInputSchema,
  type CompleteDeliveryAddressResult,
  CreateOrderBodySchema,
  DayOrdersResponseSchema,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  OrderIdSchema,
  OrderListViewSchema,
  OrderPreviewResponseSchema,
  OrderQuoteDraftSchema,
  OutageOrdersResponseSchema,
  OrderTimeOptionsSchema,
  PhoneSuffixSearchBodySchema,
  PhoneSuffixSearchResponseSchema,
  RescheduleOrderBodySchema,
  RescheduleOrderInputSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { createSeenOnce } from '../seen-once.js';
import { actorOf, authOf } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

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
}

// Verletzt die eigene Antwort ihr Schema, ist das ein Programmfehler: 500 ueber den Fehler-Handler. Damit er
// aufklaerbar bleibt, steht vorher je Problem Feldpfad und Zod-Code im Log, nie ein Wert.
interface SchemaIssue {
  readonly path: ReadonlyArray<PropertyKey>;
  readonly code: string;
}

function logInvalidResponse(
  request: FastifyRequest,
  tenantId: string,
  issues: ReadonlyArray<SchemaIssue>,
): void {
  request.log.error(
    {
      event: 'invalid_response',
      tenant_id: tenantId,
      route: request.routeOptions.url,
      issues: issues.map((issue) => ({
        path: issue.path.map((segment) => String(segment)).join('.'),
        code: issue.code,
      })),
    },
    'order route: response does not match the schema',
  );
}

// Wie viele Log-Anlaesse (unvollstaendige Bestellung, gekuerzte Liste) sich die Route merkt, um jeden
// nur einmal zu protokollieren.
const LOG_ONCE_MEMORY = 5000;

interface OrderParams {
  readonly Params: { readonly id: string };
}

interface OrdersQuery {
  readonly Querystring: { readonly view?: string };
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
  app.get<OrdersQuery>('/orders', async (request, reply) => {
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
    const rowIssues = new Map<string, readonly RowIssue[]>();
    const onInvalidRow = (orderId: string, issues: readonly RowIssue[]): void => {
      rowIssues.set(orderId, issues);
    };
    const page =
      view.data === 'open'
        ? await withTenant(auth.tenantId, (tx) =>
            readTodayOrders(tx, 'open', now, limit, { onInvalidRow }),
          )
        : view.data === 'done'
          ? await withTenant(auth.tenantId, (tx) =>
              readTodayOrders(tx, 'done', now, limit, { onInvalidRow }),
            )
          : await withTenant(auth.tenantId, (tx) =>
              readDayOrders(tx, now, { limit, onInvalidRow }),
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
      logInvalidResponse(request, auth.tenantId, checked.error.issues);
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
    (request) => {
      const auth = authOf(request);
      return { tenantId: auth.tenantId, deviceId: auth.deviceId };
    },
    opts.deps.now,
    'throttle.outage_snapshot',
  );

  app.get(
    '/orders/outage-snapshot',
    { preHandler: throttleOutageSnapshot },
    async (request, reply) => {
      const auth = authOf(request);
      const rowIssues = new Map<string, readonly RowIssue[]>();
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
        logInvalidResponse(request, auth.tenantId, checked.error.issues);
        throw new Error('GET /orders/outage-snapshot: Antwort entspricht nicht dem Lese-Schema');
      }
      return reply.code(200).send(checked.data);
    },
  );

  // Detail einer Bestellung. Fremd/unbekannt/ungueltige ID → identisches 404 (kein Orakel; RLS macht
  // fremd == unbekannt, der Leser behandelt eine ungueltige UUID ebenso als `not_found`).
  app.get<OrderParams>('/orders/:id', async (request, reply) => {
    const auth = authOf(request);
    const result = await withTenant(auth.tenantId, (tx) => readOrderDetail(tx, request.params.id));
    if (!result.ok) return reply.code(404).send({ error: 'not_found' });
    const checked = OrderDetailSchema.safeParse(result.detail);
    if (!checked.success) {
      logInvalidResponse(request, auth.tenantId, checked.error.issues);
      throw new Error('GET /orders/:id: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Verlauf einer Bestellung. Fremd/unbekannt/ungueltige ID → dasselbe 404 wie beim Detail. Ein
  // Eintrag, der die Verlaufsform verletzt, fehlt in der Antwort (`omitted` zaehlt ihn) und steht
  // personenfrei im Log (Bestell-ID, Folgenummer, Art, Feldpfad und Code), je Eintrag einmal; ebenso
  // ein Eintrag, der nur seinen Kanal verlor.
  app.get<OrderParams>('/orders/:id/history', async (request, reply) => {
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
      logInvalidResponse(request, auth.tenantId, checked.error.issues);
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
    (request) => {
      const auth = authOf(request);
      return { tenantId: auth.tenantId, deviceId: auth.deviceId };
    },
    opts.deps.now,
    'throttle.search',
  );

  app.post('/orders/search', { preHandler: throttleSearch }, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(PhoneSuffixSearchBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const now = opts.deps.now();
    const result = await withTenant(auth.tenantId, (tx) =>
      searchOrderIdsByPhoneSuffix(tx, now, body.phone_suffix, { limit: opts.listLimit }),
    );
    const checked = PhoneSuffixSearchResponseSchema.safeParse(result);
    if (!checked.success) {
      logInvalidResponse(request, auth.tenantId, checked.error.issues);
      throw new Error('POST /orders/search: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Vorschau einer Bestellung (ADR 0040): Rechnung und Urteil, ohne etwas anzulegen. Ablehnungen sind
  // das Ergebnis (200), kein Fehler — die Annahme zeigt sie an, bevor sie anlegt. Der Body kennt nur
  // Bestellart, Positionen und PLZ/Ortsteil; Uhr und Zeitzone kommen vom Server. Die Vorschau ist nur
  // Hinweis: `POST /orders` rechnet beim Anlegen neu.
  const throttlePreview = throttlePreHandler(
    opts.previewThrottle,
    (request) => {
      const auth = authOf(request);
      return { tenantId: auth.tenantId, deviceId: auth.deviceId };
    },
    opts.deps.now,
    'throttle.preview',
  );

  app.post('/orders/preview', { preHandler: throttlePreview }, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(OrderQuoteDraftSchema, request.body, reply);
    if (body === undefined) return reply;
    const now = opts.deps.now();
    const preview = await withTenant(auth.tenantId, (tx) => previewOrder(tx, body, now));
    const checked = OrderPreviewResponseSchema.safeParse(preview);
    if (!checked.success) {
      // Aufklaerbar ohne Werte: nur Tenant, Routen-Muster und je Problem Feldpfad und Zod-Code — der
      // Wert selbst (z. B. ein Zonenname) bleibt draussen. Danach 500 ueber den Fehler-Handler.
      request.log.error(
        {
          event: 'invalid_preview_response',
          tenant_id: auth.tenantId,
          route: request.routeOptions.url,
          issues: checked.error.issues.map((issue) => ({
            path: issue.path.map((segment) => String(segment)).join('.'),
            code: issue.code,
          })),
        },
        'order preview: response does not match the schema',
      );
      throw new Error('POST /orders/preview: Antwort entspricht nicht dem Antwort-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.post('/orders', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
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

  app.post<OrderParams>('/orders/:id/advance', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AdvanceOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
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
  app.post<OrderParams>('/orders/:id/acknowledge', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AcknowledgeOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const orderId = AcknowledgeOrderInputSchema.shape.order_id.safeParse(request.params.id);
    if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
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
  app.post<OrderParams>('/orders/:id/delivery-address', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CompleteDeliveryAddressBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const orderId = CompleteDeliveryAddressInputSchema.shape.order_id.safeParse(request.params.id);
    if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
    let result: CompleteDeliveryAddressResult;
    try {
      result = await withTenant(auth.tenantId, (tx) =>
        completeDeliveryAddress(
          tx,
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
  const writeThrottleKey = (request: FastifyRequest) => {
    const auth = authOf(request);
    return { tenantId: auth.tenantId, deviceId: auth.deviceId };
  };
  const throttleAmend = throttlePreHandler(
    opts.amendThrottle,
    writeThrottleKey,
    opts.deps.now,
    'throttle.amend',
  );
  const throttleNote = throttlePreHandler(
    opts.noteThrottle,
    writeThrottleKey,
    opts.deps.now,
    'throttle.note',
  );

  // Notiz aendern (FA-11 3d): nur Klasse a, keine Fassung und kein Betrag. Annahme und Inhaber duerfen beide.
  // Der Text steht nur im Body. Ungueltige ID wie fremd/unbekannt: 404.
  app.post<OrderParams>(
    '/orders/:id/note',
    { preHandler: throttleNote },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(ChangeOrderNoteBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const orderId = ChangeOrderNoteInputSchema.shape.order_id.safeParse(request.params.id);
      if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
      let result: ChangeOrderNoteResult;
      try {
        result = await withTenant(auth.tenantId, (tx) =>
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
      logInvalidResponse(request, auth.tenantId, checked.error.issues);
      throw new Error('GET /orders/:id/time: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Zeit umstellen (FA-05): ein Merkmal, keine Fassung und kein Betrag. Annahme und Inhaber duerfen beide.
  // Ungueltige ID wie fremd/unbekannt: 404.
  app.post<OrderParams>('/orders/:id/time', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RescheduleOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const orderId = RescheduleOrderInputSchema.options[0].shape.order_id.safeParse(
      request.params.id,
    );
    if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      rescheduleOrder(
        tx,
        { ...body, order_id: orderId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<OrderParams>('/orders/:id/cancel', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CancelOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      cancelOrder(
        tx,
        { ...body, order_id: request.params.id, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Ungueltige ID wie fremd/unbekannt: 404, wie bei Notiz und Quittieren.
  app.post<OrderParams>(
    '/orders/:id/amend',
    { preHandler: throttleAmend },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(AmendOrderBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const orderId = OrderIdSchema.safeParse(request.params.id);
      if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
      const result = await withTenant(auth.tenantId, (tx) =>
        amendOrder(
          tx,
          { ...body, order_id: orderId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
      );
      await sendOutcome(reply, result);
      return reply;
    },
  );
};
