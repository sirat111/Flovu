import type { APIRoute } from 'astro';
import css from '../bausteine/bausteine.css?raw';

// Die gemeinsamen Stile aller Seiten, über die Middleware ausgeliefert und damit mit denselben Kopfzeilen wie jede
// Seite (siehe `Seite.astro`).
export const GET: APIRoute = () =>
  new Response(css, { status: 200, headers: { 'content-type': 'text/css; charset=utf-8' } });
