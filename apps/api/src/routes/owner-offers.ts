import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  archiveOffer,
  ConcurrentKeyUseError,
  createOffer,
  readOwnerOffers,
  setOfferActive,
  updateOffer,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  ArchiveOfferInputSchema,
  CreateOfferBodySchema,
  EmptyCommandBodySchema,
  fieldIssuesOf,
  OwnerOffersResponseSchema,
  SetOfferActiveBodySchema,
  UNMATCHED_ROUTE,
  UpdateOfferBodySchema,
  type CreateOfferResponse,
  type FieldIssue,
  type OfferCommandResponse,
  type OfferRejectionResponse,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import type { ErrorReportPoint } from '../error-report/point.js';
import { registerOfferHolidayRoutes, type OfferHolidayOutcome } from './owner-offer-holidays.js';
import {
  createKeyConflictWatch,
  DEFAULT_KEY_CONFLICT_WATCH,
  type KeyConflictWatch,
  type KeyConflictWatchConfig,
} from '../key-conflict-watch.js';
import { createTenantNotes } from '../maintenance-notes.js';
import { actorOf, authOf, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Tagespreis-Angebote im Inhaberbereich (ADR 0065 Punkt 2): lesen, anlegen, aendern, an/aus, entfernen, dazu ihre
// Feiertage (owner-offer-holidays.ts). Tenant, Akteur
// und Rolle kommen nur aus der Sitzung; die strict Bodies kennen diese Felder nicht, ein mitgeschicktes ist 400. Der
// Kern prueft die Rolle selbst; das Gate hier erspart die Transaktion und laesst die Annahme nichts ueber die Form der
// Bodies lernen. Fremdes ist per RLS unsichtbar → 404, eine ungueltige ID antwortet genauso. Fachliche Ablehnungen
// sind 409 mit Code und den betroffenen Gerichten. Geloggt werden nur IDs und Feldpfade, nie ein Angebotsname.

export interface OwnerOfferRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Pflege des Inhabers: ein Budget je Geraet fuer alles Pflegen.
  readonly throttle: KeyedThrottle;
  // Wie viele Pflege-Hinweise sich die Route je Tenant merkt (einmal loggen).
  readonly notesPerTenant: number;
  // Wann ein wiederkehrender Schluessel-Konflikt gemeldet wird; ohne Angabe `DEFAULT_KEY_CONFLICT_WATCH`.
  readonly keyConflictWatch?: KeyConflictWatchConfig;
}

interface IdParams {
  readonly Params: { readonly id: string };
}

const OfferIdSchema = ArchiveOfferInputSchema.shape.offer_id;

// Was ein Befehl ergeben darf, abgeleitet aus den Antwort-Schemas: Erfolg, eine Ablehnung mit eigenem Status ohne
// Details (403, 400, 404, siehe `statusForRejection`) oder eine 409 genau in der Form von `OfferRejectionResponseSchema`.
// Die Ergebnisse des Kerns werden dagegen geprueft: Bekommt der Kern einen Code, den das Schema nicht kennt, kompiliert
// die Route nicht, statt still eine Antwort ausserhalb des Schemas zu senden.
type StatusRejection = {
  readonly ok: false;
  readonly error: 'forbidden' | 'invalid_input' | 'not_found';
};
type OfferOutcome =
  | CreateOfferResponse
  | OfferCommandResponse
  | StatusRejection
  | OfferRejectionResponse
  | OfferHolidayOutcome;

// Derselbe Schluessel lief im selben Augenblick in einer zweiten Anfrage: Der Kern hat zurueckgerollt. Wiederholbar,
// statt 500: Die Wiederholung wird wie jede Anfrage gegen den dann gespeicherten Stand entschieden.
const IN_PROGRESS = {
  ok: false,
  error: 'request_in_progress',
} as const satisfies OfferRejectionResponse;
const RETRY_AFTER_SECONDS = '1';

// Befehl ohne Schluessel (an/aus, entfernen); der Typ bindet das Ergebnis an die Antwort-Schemas wie oben.
async function sendResult(reply: FastifyReply, result: OfferOutcome): Promise<void> {
  await sendOutcome(reply, result);
}

// Ein Befehl mit Idempotenz-Schluessel. Der Konflikt steht einmal je Tenant und Route im Log; wiederholt er sich in
// kurzer Folge, geht er zusaetzlich als Unerwartetes auf den Meldeweg — nur mit Tenant und Routen-Muster, nie mit
// Angebot, Schluessel oder Namen.
function keyedSender(keyConflicts: KeyConflictWatch, report: ErrorReportPoint, now: () => Date) {
  return async (
    request: FastifyRequest,
    reply: FastifyReply,
    tenantId: string,
    run: () => Promise<OfferOutcome>,
    okStatus: 200 | 201 = 200,
  ): Promise<void> => {
    let result: OfferOutcome;
    try {
      result = await run();
    } catch (error) {
      if (!(error instanceof ConcurrentKeyUseError)) throw error;
      const route = request.routeOptions.url ?? UNMATCHED_ROUTE;
      const seen = keyConflicts.conflict(tenantId, route, now());
      if (seen.warn) {
        request.log.warn(
          { tenant_id: tenantId, route },
          'offers: idempotency key used concurrently',
        );
      }
      if (seen.report) {
        request.log.error(
          { tenant_id: tenantId, route },
          'offers: idempotency key conflict keeps recurring',
        );
        report.server('server.unexpected', error, { route, tenantId });
      }
      await reply.code(409).header('Retry-After', RETRY_AFTER_SECONDS).send(IN_PROGRESS);
      return;
    }
    await sendOutcome(reply, result, okStatus);
  };
}

export const ownerOfferRoutes: FastifyPluginAsync<OwnerOfferRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  app.addHook(
    'preHandler',
    throttlePreHandler(
      opts.throttle,
      (request) => {
        const auth = authOf(request);
        return { tenantId: auth.tenantId, deviceId: auth.deviceId };
      },
      opts.deps.now,
      'throttle.owner_offers',
    ),
  );
  const noteFor = createTenantNotes(opts.notesPerTenant);

  const sendKeyed = keyedSender(
    createKeyConflictWatch(opts.keyConflictWatch ?? DEFAULT_KEY_CONFLICT_WATCH),
    app.errorReport,
    opts.deps.now,
  );

  // Was nicht mehr stimmt, steht einmal je Tenant im Log — mit ID, Art und Feldpfaden, nie mit Werten.
  app.get('/offers', async (request, reply) => {
    const auth = authOf(request);
    const unreadable = new Map<string, readonly FieldIssue[]>();
    const result = await withTenant(auth.tenantId, (tx) =>
      readOwnerOffers(tx, opts.deps.now(), {
        onInvalid: (offerId, issues) => unreadable.set(offerId, issues),
      }),
    );
    for (const { offer_id: offerId, problem } of result.incomplete) {
      const decision = noteFor(auth.tenantId, `offer:${offerId}:${problem}`);
      if (decision === 'suppress_first') {
        request.log.warn(
          { tenant_id: auth.tenantId, limit: opts.notesPerTenant },
          'offers: further maintenance notes suppressed',
        );
      }
      if (decision !== 'log') continue;
      const issues = problem === 'invalid_offer' ? unreadable.get(offerId) : undefined;
      request.log.warn(
        {
          tenant_id: auth.tenantId,
          offer_id: offerId,
          problem,
          ...(issues === undefined ? {} : { issues }),
        },
        'offers: offer needs maintenance',
      );
    }
    const checked = OwnerOffersResponseSchema.safeParse(result);
    if (!checked.success) {
      request.log.error(
        { tenant_id: auth.tenantId, issues: fieldIssuesOf(checked.error) },
        'offers: response does not match the schema',
      );
      throw new Error('GET /offers: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.post('/offers', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateOfferBodySchema, request.body, reply);
    if (body === undefined) return reply;
    await sendKeyed(
      request,
      reply,
      auth.tenantId,
      () =>
        withTenant(auth.tenantId, (tx) =>
          createOffer(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
        ),
      201,
    );
    return reply;
  });

  app.post<IdParams>('/offers/:id', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(UpdateOfferBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const offerId = OfferIdSchema.safeParse(request.params.id);
    if (!offerId.success) return reply.code(404).send({ error: 'not_found' });
    await sendKeyed(request, reply, auth.tenantId, () =>
      withTenant(auth.tenantId, (tx) =>
        updateOffer(
          tx,
          { ...body, offer_id: offerId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
      ),
    );
    return reply;
  });

  app.post<IdParams>('/offers/:id/active', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetOfferActiveBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const offerId = OfferIdSchema.safeParse(request.params.id);
    if (!offerId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      setOfferActive(
        tx,
        { ...body, offer_id: offerId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendResult(reply, result);
    return reply;
  });

  app.post<IdParams>('/offers/:id/archive', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(EmptyCommandBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const offerId = OfferIdSchema.safeParse(request.params.id);
    if (!offerId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await withTenant(auth.tenantId, (tx) =>
      archiveOffer(
        tx,
        { offer_id: offerId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendResult(reply, result);
    return reply;
  });

  // Feiertage pflegt der Inhaber auf der Seite der Angebote; dieselbe Drossel, dasselbe Gate.
  registerOfferHolidayRoutes(app, opts.deps, sendKeyed);
};
