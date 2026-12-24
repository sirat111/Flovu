import type { FastifyPluginAsync } from 'fastify';
import {
  archiveOffer,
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
  UpdateOfferBodySchema,
  type FieldIssue,
  ComboRejectionResponseSchema,
  CreateOfferResponseSchema,
  OfferHolidayRejectionResponseSchema,
  OfferCommandResponseSchema,
  OfferRejectionResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { registerOfferComboRoutes } from './owner-offer-combos.js';
import { registerOfferHolidayRoutes } from './owner-offer-holidays.js';
import { keyedSender } from './owner-offer-keyed-send.js';
import {
  createKeyConflictWatch,
  DEFAULT_KEY_CONFLICT_WATCH,
  type KeyConflictWatchConfig,
} from '../key-conflict-watch.js';
import { createTenantNotes } from '../maintenance-notes.js';
import { actorOf, authOf, deviceThrottleKey, operatorMay, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

const OPERATOR_MAY = operatorMay('offers');

// Tagespreis-Angebote im Inhaberbereich (ADR 0065 Punkt 2): lesen, anlegen, aendern, an/aus, entfernen, dazu ihre
// Feiertage (owner-offer-holidays.ts) und die Kombis (owner-offer-combos.ts); an/aus und Entfernen gelten fuer beide
// Arten. Tenant, Akteur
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

export const ownerOfferRoutes: FastifyPluginAsync<OwnerOfferRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  app.addHook(
    'preHandler',
    throttlePreHandler(opts.throttle, deviceThrottleKey, opts.deps.now, 'throttle.owner_offers'),
  );
  const noteFor = createTenantNotes(opts.notesPerTenant);

  // Ein Waechter fuer Schluessel-Konflikte, je Art ein Sender, fest an ihr Antwort-Schema gebunden.
  const keyConflicts = createKeyConflictWatch(opts.keyConflictWatch ?? DEFAULT_KEY_CONFLICT_WATCH);
  const sendDaily = keyedSender(
    keyConflicts,
    app.errorReport,
    opts.deps.now,
    OfferRejectionResponseSchema,
  );
  const sendHoliday = keyedSender(
    keyConflicts,
    app.errorReport,
    opts.deps.now,
    OfferHolidayRejectionResponseSchema,
  );
  const sendCombo = keyedSender(
    keyConflicts,
    app.errorReport,
    opts.deps.now,
    ComboRejectionResponseSchema,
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

  app.post('/offers', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateOfferBodySchema, request.body, reply);
    if (body === undefined) return reply;
    await sendDaily(
      request,
      reply,
      auth.tenantId,
      () =>
        commandInTenant(
          auth.tenantId,
          [CreateOfferResponseSchema, OfferRejectionResponseSchema],
          (tx) => createOffer(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
        ),
      201,
    );
    return reply;
  });

  app.post<IdParams>('/offers/:id', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(UpdateOfferBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const offerId = OfferIdSchema.safeParse(request.params.id);
    if (!offerId.success) return reply.code(404).send({ error: 'not_found' });
    await sendDaily(request, reply, auth.tenantId, () =>
      commandInTenant(
        auth.tenantId,
        [OfferCommandResponseSchema, OfferRejectionResponseSchema],
        (tx) =>
          updateOffer(
            tx,
            { ...body, offer_id: offerId.data, role: auth.role, actor: actorOf(auth) },
            opts.deps,
          ),
      ),
    );
    return reply;
  });

  app.post<IdParams>('/offers/:id/active', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetOfferActiveBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const offerId = OfferIdSchema.safeParse(request.params.id);
    if (!offerId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(
      auth.tenantId,
      [OfferCommandResponseSchema, OfferRejectionResponseSchema],
      (tx) =>
        setOfferActive(
          tx,
          { ...body, offer_id: offerId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/offers/:id/archive', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(EmptyCommandBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const offerId = OfferIdSchema.safeParse(request.params.id);
    if (!offerId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(
      auth.tenantId,
      [OfferCommandResponseSchema, OfferRejectionResponseSchema],
      (tx) =>
        archiveOffer(
          tx,
          { offer_id: offerId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Feiertage und Kombis pflegt der Inhaber auf der Seite der Angebote; dieselbe Drossel, dasselbe Gate, dieselben
  // Merker fuer Pflege-Hinweise.
  registerOfferHolidayRoutes(app, opts.deps, sendHoliday);
  registerOfferComboRoutes(app, opts.deps, sendCombo, noteFor, opts.notesPerTenant);
};
