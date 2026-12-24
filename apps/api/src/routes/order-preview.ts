import type { FastifyReply, FastifyRequest } from 'fastify';
import { previewAmendment, previewOrder, type AmendmentPreview } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  ComboCarryRejectionSchema,
  OrderPreviewBodySchema,
  OrderPreviewResponseSchema,
} from '@fluvo/schemas';
import { checkReply, parseBody, statusForRejection } from '../http-result.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Antwort von `POST /orders/preview` (ADR 0040). Mit `amend` im Body ist es die Vorschau beim Aendern (ADR 0022,
// Nachtrag 2026-11-13): Die uebernommenen Positionen rechnet der Kern aus der Bestellung, nicht aus der Karte.
// Die Bestellung kommt nur aus dem Tenant der Sitzung; eine fremde ist 404, eine ueberholte Fassung 409.
export async function answerOrderPreview(
  request: FastifyRequest,
  reply: FastifyReply,
  now: Date,
): Promise<FastifyReply> {
  const auth = authOf(request);
  const body = await parseBody(OrderPreviewBodySchema, request.body, reply);
  if (body === undefined) return reply;
  const { amend, ...draft } = body;
  // Der Akteur kommt aus der Sitzung; der Kern schlaegt Kombis nur dem Personal vor.
  const options = { actor: actorOf(auth) };
  const result: AmendmentPreview = await withTenant(auth.tenantId, async (tx) =>
    amend === undefined
      ? { ok: true, preview: await previewOrder(tx, draft, now, options) }
      : previewAmendment(tx, draft, amend, now, options),
  );
  // Eine Kombi-Gruppe, die nicht als Ganzes mitgeht, nennt ihre Stelle wie beim Speichern (409 mit Code und Stelle).
  if (!result.ok && result.error === 'combo_partially_carried') {
    return reply.code(409).send(checkReply(ComboCarryRejectionSchema, result));
  }
  if (!result.ok) return reply.code(statusForRejection(result.error)).send({ error: result.error });
  const checked = OrderPreviewResponseSchema.safeParse(result.preview);
  if (!checked.success) {
    logInvalidResponse(request, 'invalid_preview_response', auth.tenantId, checked.error);
    throw new Error('POST /orders/preview: Antwort entspricht nicht dem Antwort-Schema');
  }
  return reply.code(200).send(checked.data);
}
