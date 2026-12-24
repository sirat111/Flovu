import { readBillingDetails, saveBillingDetails, withOperator } from '@fluvo/db/operator';
import {
  type OperatorBillingDetailsResponse,
  type OperatorBillingDetailsSavedResponse,
  OperatorSaveBillingDetailsBodySchema,
  OperatorBillingDetailsResponseSchema,
  OperatorBillingDetailsSavedResponseSchema,
} from '@fluvo/schemas';
import { z } from 'zod';
import { checkReply } from '../../http-result.js';
import { sendNotFound } from '../host-split.js';
import { operatorSessionOf } from '../session-guard.js';
import type { OperatorAreaPlugin } from './types.js';

// Bereich Rechnungsdaten des Betreiber-Teils (ADR 0069, Nachtrag 2026-12-16): lesen und speichern je Kunde. Rechnername,
// Herkunft und Sitzung prüft der geschützte Teil in `routes.ts`. Ohne eingeschalteten Schalter gibt es die Wege nicht.
//
// Die Inhalte stehen nur in der Antwort auf das Lesen: nie in einer Logzeile, einer Fehlerantwort oder der Antwort auf
// das Speichern. Deshalb nennt 400 auch nicht, welches Feld ungültig war.

// Nur die Schreibweise, in der die Datenbank die Kennung führt, wie beim einzelnen Kunden.
const ParamsSchema = z.object({
  tenantId: z.uuid().refine((id) => id === id.toLowerCase()),
});

// Alle Felder in Höchstlänge sind zusammen 1026 Zeichen, in der längsten Schreibweise von JSON (`\uXXXX`) rund 6 KB, dazu
// Feldnamen und Kennung unter 1 KB. Alles darüber lehnt der Server ab, ohne es zu lesen (413).
const SAVE_BODY_LIMIT_BYTES = 16 * 1024;

export const billingDetailsArea: OperatorAreaPlugin = async (area, { billingDetails }) => {
  if (!billingDetails) return;

  area.get('/customers/:tenantId/billing-details', async (request, reply) => {
    const params = ParamsSchema.safeParse(request.params);
    if (!params.success) return sendNotFound(reply);
    const { tenantId } = params.data;
    const reading = await withOperator((tx) => readBillingDetails(tx, tenantId));
    if (reading.state === 'unknown_customer') return sendNotFound(reply);
    const body: OperatorBillingDetailsResponse = reading;
    return reply.code(200).send(checkReply(OperatorBillingDetailsResponseSchema, body));
  });

  const saving = { bodyLimit: SAVE_BODY_LIMIT_BYTES };
  area.put('/customers/:tenantId/billing-details', saving, async (request, reply) => {
    const params = ParamsSchema.safeParse(request.params);
    if (!params.success) return sendNotFound(reply);
    const body = OperatorSaveBillingDetailsBodySchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'bad_request' });
    const { tenantId } = params.data;
    // Geladen war ein anderer Kunde als der, an den gespeichert wird (zwei offene Fenster).
    if (body.data.tenant_id !== tenantId)
      return reply.code(409).send({ error: 'customer_mismatch' });
    const result = await saveBillingDetails({
      accountId: operatorSessionOf(request).accountId,
      tenantId,
      expectedVersion: body.data.expected_version,
      details: body.data.details,
    });
    if (!result.ok) {
      return result.error === 'unknown_customer'
        ? sendNotFound(reply)
        : reply.code(409).send({ error: 'version_conflict' });
    }
    const saved: OperatorBillingDetailsSavedResponse = {
      tenant_id: tenantId,
      version: result.version,
    };
    return reply.code(200).send(checkReply(OperatorBillingDetailsSavedResponseSchema, saved));
  });
};
