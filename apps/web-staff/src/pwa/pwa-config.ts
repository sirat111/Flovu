import type { VitePWAOptions } from 'vite-plugin-pwa';

// PWA-Grundgeruest (Schritt 5). Der Service Worker cacht NUR die App-Huelle (precache ueber
// globPatterns) — keine runtimeCaching-Regel, also keine API-Antworten im Cache und keine Schreib-
// Warteschlange (ADR 0013, Papier-Betrieb bei Ausfall). Die Registrierung fuegt das Plugin NICHT als
// (Inline-)Skript ein (injectRegister: false); sie passiert in src/pwa/register.ts, damit eine
// strenge Content-Security-Policy (ADR 0035) ohne Inline-Skripte setzen kann.
export const pwaOptions: Partial<VitePWAOptions> = {
  registerType: 'autoUpdate',
  injectRegister: false,
  manifest: {
    name: 'flovu',
    short_name: 'flovu',
    lang: 'de',
    description: 'flovu Annahme',
    display: 'standalone',
    start_url: '/',
    scope: '/',
    // Feste Hex-Werte, weil ein Web-App-Manifest (reines JSON) keine CSS-Variable referenzieren kann.
    // Quelle der Wahrheit bleibt docs/.../tokens.css (ADR 0032): background_color == heller --color-bg,
    // theme_color == --brand-teal. Der Gleichlauf ist in test/pwa.test.ts gegen tokens.css abgesichert.
    background_color: '#f3faf8',
    theme_color: '#14b8a6',
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: 'icons/icon-maskable-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: 'icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  },
  workbox: {
    // Nur die statische App-Huelle wird vorab gecacht.
    globPatterns: ['**/*.{js,css,html,woff2,png,svg,ico,webmanifest}'],
    // Navigationsanfragen bekommen die Shell — ausser /api/*, das nie aus dem Cache beantwortet wird.
    navigateFallback: 'index.html',
    navigateFallbackDenylist: [/^\/api\//],
    // Bewusst keine runtimeCaching-Regel: keine API-Antworten, keine Outbox (ADR 0013).
    cleanupOutdatedCaches: true,
  },
};
