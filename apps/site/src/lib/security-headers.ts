// Kopfzeilen jeder Antwort der Website (ADR 0078 Punkt 6, Vorbild `apps/api/src/plugins/security-headers.ts`). Die
// Seiten haben kein Skript und laden nichts von außen; Stile, Bilder und Schriften kommen nur von der Website selbst.
// Formulare gibt es erst mit der Bestellstrecke; bis dahin nimmt die Seite keins an. Nichts wird zwischengespeichert,
// damit eine Preisänderung nach dem Neuladen sichtbar ist. Cookies setzt die Website nie; sollte eines entstehen,
// wird es hier entfernt.

export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'none'",
  "manifest-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export function applySecurityHeaders(headers: Headers): void {
  for (const [name, value] of Object.entries(HEADERS)) headers.set(name, value);
  headers.delete('set-cookie');
}
