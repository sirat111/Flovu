import type { FastifyPluginAsync, FastifyReply } from 'fastify';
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
  type CreateOfferResponse,
  type FieldIssue,
  type OfferCommandResponse,
  type OfferRejectionResponse,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { registerOfferComboRoutes, type OfferComboOutcome } from './owner-offer-combos.js';
import { registerOfferHolidayRoutes, type OfferHolidayOutcome } from './owner-offer-holidays.js';
import { keyedSender } from './owner-offer-keyed-send.js';
import {
  createKeyConflictWatch,
  DEFAULT_KEY_CONFLICT_WATCH,
  type KeyConflictWatchConfig,
} from '../key-conflict-watch.js';
import { createTenantNotes } from '../maintenance-notes.js';
import { actorOf, authOf, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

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

// Was ein Befehl der Tagespreise ergeben darf, abgeleitet aus den Antwort-Schemas: Erfolg, eine Ablehnung mit eigenem
// Status ohne Details (403, 400, 404, siehe `statusForRejection`) oder eine 409 genau in der Form von
// `OfferRejectionResponseSchema`. Die Ergebnisse des Kerns werden dagegen geprueft: Bekommt der Kern einen Code, den das
// Schema nicht kennt, kompiliert die Route nicht, statt still eine Antwort ausserhalb des Schemas zu senden. Feiertage
// und Kombis haben je ihr eigenes Ergebnis (`OfferHolidayOutcome`, `OfferComboOutcome`).
type StatusRejection = {
  readonly ok: false;
  readonly error: 'forbidden' | 'invalid_input' | 'not_found';
};
type OfferOutcome =
  CreateOfferResponse | OfferCommandResponse | StatusRejection | OfferRejectionResponse;

// Befehl ohne Schluessel (an/aus, entfernen); der Typ bindet das Ergebnis an die Antwort-Schemas wie oben.
async function sendResult(reply: FastifyReply, result: OfferOutcome): Promise<void> {
  await sendOutcome(reply, result);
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

  // Ein Waechter fuer Schluessel-Konflikte, je Art ein Sender, fest an ihr Antwort-Schema gebunden.
  const keyConflicts = createKeyConflictWatch(opts.keyConflictWatch ?? DEFAULT_KEY_CONFLICT_WATCH);
  const sendDaily = keyedSender<OfferOutcome>(keyConflicts, app.errorReport, opts.deps.now);
  const sendHoliday = keyedSender<OfferHolidayOutcome>(
    keyConflicts,
    app.errorReport,
    opts.deps.now,
  );
  const sendCombo = keyedSender<OfferComboOutcome>(keyConflicts, app.errorReport, opts.deps.now);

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
    await sendDaily(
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
    await sendDaily(request, reply, auth.tenantId, () =>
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

  // Feiertage und Kombis pflegt der Inhaber auf der Seite der Angebote; dieselbe Drossel, dasselbe Gate, dieselben
  // Merker fuer Pflege-Hinweise.
  registerOfferHolidayRoutes(app, opts.deps, sendHoliday);
  registerOfferComboRoutes(app, opts.deps, sendCombo, noteFor, opts.notesPerTenant);
};
