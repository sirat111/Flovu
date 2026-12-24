import {
  appendPriceListVersion,
  findPriceListVersionOn,
  listPriceListVersions,
  withOperator,
} from '@fluvo/db/operator';
import {
  CreatePriceListVersionBodySchema,
  type CreatePriceListVersionError,
  type CreatePriceListVersionResponse,
  type OperatorPriceListOnDateResponse,
  type OperatorPriceListResponse,
  PriceListDateSchema,
  OperatorPriceListResponseSchema,
  OperatorPriceListOnDateResponseSchema,
  CreatePriceListVersionResponseSchema,
} from '@fluvo/schemas';
import { z } from 'zod';
import { checkReply } from '../../http-result.js';
import { operatorSessionOf } from '../session-guard.js';
import { berlinDate, withPriceListStatus } from './price-list-rules.js';
import type { OperatorAreaPlugin } from './types.js';

// Bereich Preisliste des Betreiber-Teils (ADR 0069): alle Fassungen, die Fassung zu einem Stichtag und eine neue
// Fassung. Rechnername, Herkunft und Sitzung prüft der geschützte Teil in `routes.ts`, in den sich der Bereich
// einhängt. Ändern und Löschen gibt es nicht; berichtigt wird mit einer neuen Fassung desselben Datums.
//
// Beträge und Sätze stehen nur in der Antwort an den angemeldeten Betreiber, nie in einer Logzeile oder Fehlermeldung.
// Die beiden Lesewege schreiben nichts: Die Herkunftsprüfung gilt nicht für GET.

const EffectiveQuerySchema = z.object({ on: PriceListDateSchema }).strict();

const BAD_REQUEST: CreatePriceListVersionError = { error: 'bad_request' };
const VALID_FROM_IN_PAST: CreatePriceListVersionError = { error: 'valid_from_in_past' };

export const priceListArea: OperatorAreaPlugin = async (area, { now }) => {
  area.get('/price-list', async (_request, reply) => {
    const today = berlinDate(now());
    const versions = await withOperator((tx) => listPriceListVersions(tx));
    const body: OperatorPriceListResponse = {
      today,
      versions: withPriceListStatus(versions, today),
    };
    return reply.code(200).send(checkReply(OperatorPriceListResponseSchema, body));
  });

  area.get('/price-list/effective', async (request, reply) => {
    const query = EffectiveQuerySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send(BAD_REQUEST);
    const { on } = query.data;
    const version = await withOperator((tx) => findPriceListVersionOn(tx, on));
    const body: OperatorPriceListOnDateResponse = { on, version };
    return reply.code(200).send(checkReply(OperatorPriceListOnDateResponseSchema, body));
  });

  area.post('/price-list', async (request, reply) => {
    const terms = CreatePriceListVersionBodySchema.safeParse(request.body);
    if (!terms.success) return reply.code(400).send(BAD_REQUEST);
    const today = berlinDate(now());
    if (terms.data.valid_from < today) return reply.code(400).send(VALID_FROM_IN_PAST);
    const { accountId } = operatorSessionOf(request);
    // In der Transaktion geprüft: Verletzt die Antwort ihr Schema, ist keine Fassung angelegt.
    const checked = await withOperator(async (tx) => {
      const stored = await appendPriceListVersion(tx, { terms: terms.data, accountId });
      // Die eben angelegte Fassung ist die jüngste ihres Datums, ihr Zustand hängt also an keiner anderen.
      const [version] = withPriceListStatus([stored], today);
      if (version === undefined) throw new Error('price list: a version without a status');
      const body: CreatePriceListVersionResponse = { version };
      return { data: checkReply(CreatePriceListVersionResponseSchema, body) };
    });
    return reply.code(201).send(checked.data);
  });
};
