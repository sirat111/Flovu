import { resolveTenantByHost } from '@fluvo/db';
import { PublicMenuQuerySchema } from '@fluvo/schemas/site';
import type { FastifyReply } from 'fastify';
import { hostNameOf } from './proxy.js';

// Welches Restaurant eine Anfrage der Website meint (ADR 0078 Punkt 2, ADR 0081 Punkt 3): allein aus dem Parameter
// `host`, dem vom Gast aufgerufenen Rechnernamen, nie aus Sitzung, Kopfzeile, Body oder einem weiteren Parameter. Fehlt
// er, ist er ungueltig oder unbekannt, ist das Ergebnis dasselbe. Der Name wird in eigener Transaktion ohne Tenant
// nachgeschlagen und steht in keiner Logzeile.
export async function tenantIdOfSite(query: unknown): Promise<string | undefined> {
  const parsed = PublicMenuQuerySchema.safeParse(query);
  if (!parsed.success) return undefined;
  // Nur `Name` oder `Name:Port`, mit derselben Strenge wie bei der `Host`-Kopfzeile; den Rest prueft der Resolver.
  const name = hostNameOf(parsed.data.host);
  if (name === undefined) return undefined;
  return (await resolveTenantByHost(name))?.tenant_id;
}

// Dieselbe Antwort wie der 404-Handler der App fuer einen unbekannten Weg: kein Echo, keine Auskunft, ob es das
// Restaurant gibt.
export async function sendNeutral(reply: FastifyReply): Promise<FastifyReply> {
  return reply.code(404).send({ error: 'not_found' });
}
