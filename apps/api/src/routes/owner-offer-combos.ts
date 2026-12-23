import type { FastifyInstance } from 'fastify';
import {
  createComboOffer,
  readOwnerCombos,
  readSelectionToppings,
  updateComboOffer,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  ArchiveOfferInputSchema,
  ComboToppingsBodySchema,
  ComboToppingsResponseSchema,
  CreateComboOfferBodySchema,
  fieldIssuesOf,
  OwnerCombosResponseSchema,
  UpdateComboOfferBodySchema,
  type ComboRejectionResponse,
  type CreateOfferResponse,
  type FieldIssue,
  type OfferCommandResponse,
  type OwnerComboWarning,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import type { createTenantNotes } from '../maintenance-notes.js';
import { actorOf, authOf, operatorMay } from '../plugins/auth.js';
import type { KeyedSend } from './owner-offer-keyed-send.js';

const OPERATOR_MAY = operatorMay('offers');

// Kombi-Angebote im Inhaberbereich (ADR 0065, Nachtrag 2026-11-19): lesen, anlegen, aendern, dazu die Belaege zur
// Auswahl fuer einen Bestandteil, der noch nicht gespeichert ist. An/aus und Entfernen
// laufen ueber die Routen der Angebote (`/offers/:id/active`, `/offers/:id/archive`), die fuer beide Arten gelten. Die
// Routen haengen im Plugin der Angebote und erben dort Sitzung, Inhaber-Gate und Drossel. Tenant, Akteur und Rolle
// kommen nur aus der Sitzung; die strict Bodies kennen sie nicht. Fremdes, ein Tagespreis und eine ungueltige ID sind
// 404. Fachliche Ablehnungen sind 409 in der Form von `ComboRejectionResponseSchema`. Geloggt werden nur IDs, Codes
// und Feldpfade, nie der Name einer Kombi oder eines Belags.

// Was die Befehle ergeben duerfen, abgeleitet aus den Antwort-Schemas wie bei den Tagespreisen: Bekommt der Kern einen
// Code, den das Schema nicht kennt, kompiliert die Route nicht.
export type OfferComboOutcome =
  | CreateOfferResponse
  | OfferCommandResponse
  | ComboRejectionResponse
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' | 'not_found' };

// Eine Warnung der Liste oder eine Kombi, die sich nicht lesen laesst — nur ID, Art und Stelle.
type MaintenanceNote = {
  readonly offer_id: string;
  readonly problem: OwnerComboWarning['code'] | 'unreadable';
  readonly component_index: number | null;
};

interface IdParams {
  readonly Params: { readonly id: string };
}

const OfferIdSchema = ArchiveOfferInputSchema.shape.offer_id;

export function registerOfferComboRoutes(
  app: FastifyInstance,
  deps: ApiDeps,
  sendKeyed: KeyedSend<OfferComboOutcome>,
  noteFor: ReturnType<typeof createTenantNotes>,
  notesPerTenant: number,
): void {
  // Was gepflegt werden sollte, steht einmal je Tenant, Kombi, Art und Stelle im Log — nie mit Werten.
  app.get('/offers/combos', async (request, reply) => {
    const auth = authOf(request);
    const unreadable = new Map<string, readonly FieldIssue[]>();
    const result = await withTenant(auth.tenantId, (tx) =>
      readOwnerCombos(tx, deps.now(), {
        onInvalid: (offerId, issues) => unreadable.set(offerId, issues),
      }),
    );
    const notes: MaintenanceNote[] = [
      ...result.combos.flatMap((combo) =>
        combo.warnings.map((w): MaintenanceNote => ({
          offer_id: combo.id,
          problem: w.code,
          component_index: w.component_index,
        })),
      ),
      ...result.unreadable.map((id): MaintenanceNote => ({
        offer_id: id,
        problem: 'unreadable',
        component_index: null,
      })),
    ];
    for (const note of notes) {
      const decision = noteFor(
        auth.tenantId,
        `combo:${note.offer_id}:${note.problem}:${String(note.component_index)}`,
      );
      if (decision === 'suppress_first') {
        request.log.warn(
          { tenant_id: auth.tenantId, limit: notesPerTenant },
          'offers: further maintenance notes suppressed',
        );
      }
      if (decision !== 'log') continue;
      const issues =
        note.problem === 'invalid_offer' || note.problem === 'unreadable'
          ? unreadable.get(note.offer_id)
          : undefined;
      request.log.warn(
        // fluvo-pii-ok: der Wartungshinweis trägt nur Angebots-ID, Problemcode und Stelle
        { tenant_id: auth.tenantId, ...note, ...(issues === undefined ? {} : { issues }) },
        'offers: combo needs maintenance',
      );
    }
    const checked = OwnerCombosResponseSchema.safeParse(result);
    if (!checked.success) {
      request.log.error(
        { tenant_id: auth.tenantId, issues: fieldIssuesOf(checked.error) },
        'offers: combo response does not match the schema',
      );
      throw new Error('GET /offers/combos: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Die Belaege einer Auswahl, waehrend der Inhaber sie im Blatt zusammenstellt. Ein POST nur wegen des Bodys: Er
  // aendert nichts und braucht keinen Schluessel. Dieselbe Drossel wie alles Pflegen.
  app.post('/offers/combos/toppings', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ComboToppingsBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      readSelectionToppings(tx, { ...body, role: auth.role }),
    );
    if (!result.ok) {
      await sendOutcome(reply, result);
      return reply;
    }
    const checked = ComboToppingsResponseSchema.safeParse({
      available_toppings: result.available_toppings,
    });
    if (!checked.success) {
      request.log.error(
        { tenant_id: auth.tenantId, issues: fieldIssuesOf(checked.error) },
        'offers: combo toppings response does not match the schema',
      );
      throw new Error('POST /offers/combos/toppings: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.post('/offers/combos', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateComboOfferBodySchema, request.body, reply);
    if (body === undefined) return reply;
    await sendKeyed(
      request,
      reply,
      auth.tenantId,
      () =>
        withTenant(auth.tenantId, (tx) =>
          createComboOffer(tx, { ...body, role: auth.role, actor: actorOf(auth) }, deps),
        ),
      201,
    );
    return reply;
  });

  app.post<IdParams>('/offers/combos/:id', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(UpdateComboOfferBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const offerId = OfferIdSchema.safeParse(request.params.id);
    if (!offerId.success) return reply.code(404).send({ error: 'not_found' });
    await sendKeyed(request, reply, auth.tenantId, () =>
      withTenant(auth.tenantId, (tx) =>
        updateComboOffer(
          tx,
          { ...body, offer_id: offerId.data, role: auth.role, actor: actorOf(auth) },
          deps,
        ),
      ),
    );
    return reply;
  });
}
