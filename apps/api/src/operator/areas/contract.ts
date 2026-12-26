import { appendContractVersion, readContractVersions, withOperator } from '@fluvo/db/operator';
import {
  OperatorAppendContractBodySchema,
  type OperatorContractAppendedResponse,
  type OperatorContractError,
  type OperatorContractResponse,
  OperatorContractResponseSchema,
  OperatorContractAppendedResponseSchema,
} from '@fluvo/schemas';
import { z } from 'zod';
import { checkReply } from '../../http-result.js';
import { sendNotFound } from '../host-split.js';
import { operatorSessionOf } from '../session-guard.js';
import { contractStartOf, withContractStates } from './contract-rules.js';
import { berlinDate } from './price-list-rules.js';
import type { OperatorAreaPlugin } from './types.js';

// Bereich Vertrag des Betreiber-Teils (ADR 0069, Nachtrag 2026-12-22): Fassungen je Kunde lesen und anfügen, nie ändern.
// Rechnername, Herkunft und Sitzung prüft der geschützte Teil in `routes.ts`. Ohne eingeschalteten Schalter gibt es die
// Wege nicht.
//
// Die Beträge stehen nur in der Antwort auf das Lesen: nie in einer Logzeile, einer Fehlerantwort oder der Antwort auf
// das Anfügen. Deshalb nennt 400 auch nicht, welches Feld ungültig war.

// Nur die Schreibweise, in der die Datenbank die Kennung führt, wie beim einzelnen Kunden.
const ParamsSchema = z.object({
  tenantId: z.uuid().refine((id) => id === id.toLowerCase()),
});

// Eine Fassung mit allen Modulen ist unter 1 KB. Alles weit darüber lehnt der Server ab, ohne es zu lesen (413).
const APPEND_BODY_LIMIT_BYTES = 16 * 1024;

// Am Typ geprüft: Ein Grund, den das Schema nicht kennt, scheitert schon beim Übersetzen.
const BAD_REQUEST: OperatorContractError = { error: 'bad_request' };
const CUSTOMER_MISMATCH: OperatorContractError = { error: 'customer_mismatch' };
const VERSION_CONFLICT: OperatorContractError = { error: 'version_conflict' };
const LATER_VERSIONS: OperatorContractError = { error: 'later_versions' };

export const contractArea: OperatorAreaPlugin = async (area, { contract, now }) => {
  if (!contract) return;

  area.get('/customers/:tenantId/contract', async (request, reply) => {
    const params = ParamsSchema.safeParse(request.params);
    if (!params.success) return sendNotFound(reply);
    const reading = await withOperator((tx) => readContractVersions(tx, params.data.tenantId));
    if (reading.state === 'unknown_customer') return sendNotFound(reply);
    const today = berlinDate(now());
    const latest = reading.versions.reduce<number | null>(
      (highest, version) => Math.max(highest ?? 0, version.version_no),
      null,
    );
    const body: OperatorContractResponse = {
      tenant_id: reading.tenant_id,
      today,
      contract_start: contractStartOf(reading.versions, today),
      latest_version_no: latest,
      versions: withContractStates(reading.versions, today),
    };
    return reply.code(200).send(checkReply(OperatorContractResponseSchema, body));
  });

  area.post(
    '/customers/:tenantId/contract',
    { bodyLimit: APPEND_BODY_LIMIT_BYTES },
    async (request, reply) => {
      const params = ParamsSchema.safeParse(request.params);
      if (!params.success) return sendNotFound(reply);
      const body = OperatorAppendContractBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(BAD_REQUEST);
      const { tenantId } = params.data;
      // Geladen war ein anderer Kunde als der, für den angefügt wird (zwei offene Fenster).
      if (body.data.tenant_id !== tenantId) {
        return reply.code(409).send(CUSTOMER_MISMATCH);
      }
      const result = await appendContractVersion({
        accountId: operatorSessionOf(request).accountId,
        tenantId,
        expectedVersionNo: body.data.expected_version_no,
        terms: body.data.terms,
        ...(body.data.cancel_later === true ? { cancelLater: true } : {}),
      });
      if (!result.ok) {
        if (result.error === 'unknown_customer') return sendNotFound(reply);
        if (result.error === 'later_versions') return reply.code(409).send(LATER_VERSIONS);
        return reply.code(409).send(VERSION_CONFLICT);
      }
      const appended: OperatorContractAppendedResponse = {
        tenant_id: tenantId,
        version_no: result.version_no,
      };
      return reply.code(201).send(checkReply(OperatorContractAppendedResponseSchema, appended));
    },
  );
};
