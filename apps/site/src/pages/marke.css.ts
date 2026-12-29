import type { APIRoute } from 'astro';
import { auftritte } from '../auftritte.js';
import { resolveAuftrittPage } from '../lib/page.js';

// Die Markenwerte des Auftritts, der unter dieser Adresse erscheint. Nur seine eigenen: Ein Auftritt sieht nie die
// Stile eines anderen. Unbekannte Adresse: leer mit 404, ohne Echo.
export const GET: APIRoute = ({ request }) => {
  const page = resolveAuftrittPage(request.headers.get('host'), auftritte);
  const headers = { 'content-type': 'text/css; charset=utf-8' };
  if (page.kind === 'neutral') return new Response('', { status: 404, headers });
  return new Response(page.auftritt.markeCss, { status: 200, headers });
};
