import { listTenantDirectory, type TenantDirectoryListing, withOperator } from '@fluvo/db/operator';
import type {
  OperatorCustomer,
  OperatorCustomerResponse,
  OperatorCustomersResponse,
} from '@fluvo/schemas';
import { z } from 'zod';
import { sendNotFound } from '../host-split.js';
import type { OperatorAreaPlugin } from './types.js';

// Bereich Kunden des Betreiber-Teils (ADR 0069, Nachtrag 2026-12-10): die Kundenliste und ein einzelner Kunde. Beide
// Wege lesen nur das Verzeichnis der Restaurants, als `fluvo_operator` über alle Restaurants; eine Restaurant-Tabelle
// erreicht diese Rolle nicht. Rechnername, Herkunft und Sitzung prüft der geschützte Teil in `routes.ts`, in den sich
// der Bereich einhängt.
//
// Der Name eines Restaurants gilt bis zur Klärung von Q98 als Personendatum. Er steht nur in der Antwort an den
// angemeldeten Betreiber: nie in einer Logzeile, einer Fehlermeldung oder einer Adresse. Der einzelne Kunde wird
// deshalb über seine Kennung angesprochen.
//
// Beide Wege sind GET und ändern nichts: Die Herkunftsprüfung gilt nicht für GET, ein GET mit Nebenwirkung wäre von
// einer fremden Seite auslösbar.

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

export const customersArea: OperatorAreaPlugin = async (area) => {
  area.get('/customers', async (_request, reply) => {
    const body: OperatorCustomersResponse = { customers: await readCustomers() };
    return reply.code(200).send(body);
  });

  // Eine Kennung, die keine ist, und eine, die niemand trägt, bekommen dieselbe Antwort wie ein unbekannter Weg: ohne
  // Namen und ohne die Eingabe.
  area.get('/customers/:tenantId', async (request, reply) => {
    const params = TenantIdParamSchema.safeParse(request.params);
    if (!params.success) return sendNotFound(reply);
    const customer = (await readCustomers()).find((c) => c.tenant_id === params.data.tenantId);
    if (customer === undefined) return sendNotFound(reply);
    const body: OperatorCustomerResponse = { customer };
    return reply.code(200).send(body);
  });
};
