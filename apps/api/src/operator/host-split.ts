import type { FastifyReply, FastifyRequest } from 'fastify';
import { hostNameOf } from '../proxy.js';

// Harte Aufteilung nach Rechnername (ADR 0070 Punkt 1): Unter dem Betreiber-Namen gibt es nur `/api/operator/*`,
// unter jedem anderen Namen nie. Gelesen wird die rohe `Host`-Kopfzeile, nie der von Fastify abgeleitete Rechnername, der hinter dem
// Tuersteher einer mitgeschickten `X-Forwarded-Host`-Angabe folgt (ADR 0061 Punkt 7). Beide Richtungen antworten
// wie ein unbekannter Weg, ohne Hinweis auf den jeweils anderen Bereich.

export const OPERATOR_API_PREFIX = '/api/operator';

export function isOperatorPath(url: string): boolean {
  const path = url.split('?', 1)[0] ?? '';
  return path === OPERATOR_API_PREFIX || path.startsWith(`${OPERATOR_API_PREFIX}/`);
}

export function isOperatorHost(request: FastifyRequest, operatorHost: string): boolean {
  return hostNameOf(request.raw.headers.host) === operatorHost;
}

// Dieselbe Antwort wie der 404-Handler der App fuer einen unbekannten Weg.
export async function sendNotFound(reply: FastifyReply): Promise<FastifyReply> {
  return reply.code(404).send({ error: 'not_found' });
}

// Erster Schritt nach Tuersteher- und Namens-Sperre, vor Drosseln, Sitzung und Datenbank. Den Pfad vergleicht er
// wortwoertlich; eine anders kodierte Schreibweise faellt unter dem Betreiber-Namen damit auf 404. Dass eine solche
// Schreibweise unter dem Restaurant-Namen keinen Betreiber-Weg erreicht, prueft zusaetzlich der Betreiber-Teil selbst
// (`routes.ts`).
export function createOperatorHostSplit(operatorHost: string) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    const operator = isOperatorHost(request, operatorHost);
    if (operator === isOperatorPath(request.url)) return undefined;
    return sendNotFound(reply);
  };
}
