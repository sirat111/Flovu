import type { MiddlewareHandler } from 'astro';
import { applySecurityHeaders } from './lib/security-headers.js';

// Jede gerenderte Antwort bekommt die engen Kopfzeilen und verliert jedes Cookie. Eine neue Antwort, weil die
// Kopfzeilen einer fertigen Antwort unveränderlich sein können. Ohne `astro:middleware`: Das virtuelle Modul kann die
// Prüfung der Importgrenze nicht auflösen; `defineMiddleware` gibt die Funktion ohnehin nur zurück.
export const onRequest: MiddlewareHandler = async (_context, next) => {
  const response = await next();
  const secured = new Response(response.body, response);
  applySecurityHeaders(secured.headers);
  return secured;
};
