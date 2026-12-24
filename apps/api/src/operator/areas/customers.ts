import { listTenantDirectory, type TenantDirectoryListing, withOperator } from '@fluvo/db/operator';
import {
  type OperatorCustomer,
  OperatorCustomerAccessBodySchema,
  type OperatorCustomerAccessResponse,
  type OperatorCustomerResponse,
  type OperatorCustomersResponse,
  OperatorCustomerAccessResponseSchema,
  OperatorCustomersResponseSchema,
  OperatorCustomerResponseSchema,
} from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { checkReply } from '../../http-result.js';
import { sendNotFound } from '../host-split.js';
import { operatorSessionOf } from '../session-guard.js';
import type { CustomerAccessEntry, OperatorAreaPlugin } from './types.js';

// Bereich Kunden des Betreiber-Teils (ADR 0069, Nachtrag 2026-12-10): die Kundenliste, ein einzelner Kunde und, wenn der
// Zugriff an ist, der Weg in dessen Betrieb (ADR 0075). Alle Wege lesen nur das Verzeichnis der Restaurants, als `fluvo_operator` über alle Restaurants; eine Restaurant-Tabelle
// erreicht diese Rolle nicht. Rechnername, Herkunft und Sitzung prüft der geschützte Teil in `routes.ts`, in den sich
// der Bereich einhängt.
//
// Der Name eines Restaurants gilt bis zur Klärung von Q98 als Personendatum. Er steht nur in der Antwort an den
// angemeldeten Betreiber: nie in einer Logzeile, einer Fehlermeldung oder einer Adresse. Der einzelne Kunde wird
// deshalb über seine Kennung angesprochen.
//
// Liste und einzelner Kunde sind GET und ändern nichts: Die Herkunftsprüfung gilt nicht für GET, ein GET mit
// Nebenwirkung wäre von einer fremden Seite auslösbar.

const TenantIdParamSchema = z.object({ tenantId: z.uuid() });

// Reihenfolge der Namen wie im Deutschen: Groß- und Kleinschreibung und Umlaute trennen nicht. Hier statt in der
// Abfrage festgelegt, damit sie nicht von der Sortierfolge der Datenbank abhängt.
const byGermanName = new Intl.Collator('de', { sensitivity: 'base' });

// Nach Name; geleerte Namen danach; unvollständige Einträge am Ende. Bei gleichem Rang entscheidet die Kennung, damit
// die Reihenfolge zwischen zwei Aufrufen nicht springt.
function customersOf(listing: TenantDirectoryListing): OperatorCustomer[] {
  const byId = (a: { tenantId: string }, b: { tenantId: string }): number =>
    a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0;
  const complete = [...listing.entries].sort((a, b) => {
    if (a.name === null || b.name === null) {
      if (a.name === b.name) return byId(a, b);
      return a.name === null ? 1 : -1;
    }
    return byGermanName.compare(a.name, b.name) || byId(a, b);
  });
  const incomplete = [...listing.invalidTenantIds].sort();
  return [
    ...complete.map((entry): OperatorCustomer => ({
      entry: 'complete',
      tenant_id: entry.tenantId,
      name: entry.name,
      created_at: entry.createdAt,
    })),
    ...incomplete.map((tenantId): OperatorCustomer => ({
      entry: 'incomplete',
      tenant_id: tenantId,
    })),
  ];
}

async function readCustomers(): Promise<OperatorCustomer[]> {
  return customersOf(await withOperator((tx) => listTenantDirectory(tx)));
}

async function customerOf(params: unknown): Promise<OperatorCustomer | undefined> {
  const parsed = TenantIdParamSchema.safeParse(params);
  if (!parsed.success) return undefined;
  return (await readCustomers()).find((c) => c.tenant_id === parsed.data.tenantId);
}

// Geleert wird der Name nur, wenn das Restaurant gelöscht ist: Der Eintrag bleibt, aber es gibt keinen Betrieb mehr. Ein
// unvollständiger Eintrag gehört dagegen zu einem bestehenden Restaurant.
function canEnter(customer: OperatorCustomer): boolean {
  return customer.entry === 'incomplete' || customer.name !== null;
}

// `POST /customers/:tenantId/access`: Code prüfen, Einmal-Ticket ausstellen. Das Restaurant wird vor dem Code geprüft,
// damit eine falsche Adresse keinen Code verbraucht. Ein falscher Code ist 422 und nicht 401, denn die Sitzung gilt
// weiter; 401 heißt auch hier: neu anmelden.
function registerAccessRoute(area: FastifyInstance, access: CustomerAccessEntry): void {
  area.post('/customers/:tenantId/access', async (request, reply) => {
    const body = OperatorCustomerAccessBodySchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: 'bad_request' });
    const customer = await customerOf(request.params);
    if (customer === undefined || !canEnter(customer)) return sendNotFound(reply);
    const entered = await access.enter(request, operatorSessionOf(request), {
      tenantId: customer.tenant_id,
      code: body.data.code,
    });
    if (entered.ok) {
      const answer: OperatorCustomerAccessResponse = {
        ticket: entered.ticket,
        redeem_url: entered.redeemUrl,
      };
      return reply.code(200).send(checkReply(OperatorCustomerAccessResponseSchema, answer));
    }
    switch (entered.reason) {
      case 'wrong_code':
        return reply.code(422).send({ error: 'wrong_code' });
      case 'session_ended':
        return reply.code(401).send({ error: 'unauthorized' });
      case 'key_mismatch':
        return reply.code(503).send({ error: 'unavailable' });
    }
  });
}

export const customersArea: OperatorAreaPlugin = async (area, { customerAccess, contract }) => {
  area.get('/customers', async (_request, reply) => {
    const body: OperatorCustomersResponse = { customers: await readCustomers() };
    return reply.code(200).send(checkReply(OperatorCustomersResponseSchema, body));
  });

  // Eine Kennung, die keine ist, und eine, die niemand trägt, bekommen dieselbe Antwort wie ein unbekannter Weg: ohne
  // Namen und ohne die Eingabe.
  area.get('/customers/:tenantId', async (request, reply) => {
    const customer = await customerOf(request.params);
    if (customer === undefined) return sendNotFound(reply);
    // Beide Angebote stehen nur da, wenn ihr Schalter an ist; sonst ist die Antwort dieselbe wie ohne sie.
    const body: OperatorCustomerResponse = {
      customer,
      ...(customerAccess !== undefined && canEnter(customer) ? { can_enter: true } : {}),
      ...(contract ? { has_contract: true } : {}),
    };
    return reply.code(200).send(checkReply(OperatorCustomerResponseSchema, body));
  });

  if (customerAccess !== undefined) registerAccessRoute(area, customerAccess);
};
