import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createStaffAccessStore } from '../src/staff-access/session-store.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Der Server prüft jede Antwort mit Inhalt streng gegen ihr Schema, bevor er sie schickt (ADR 0025, Nachtrag zur
// Antwort-Seite). Zwei Sicherungen halten das fest:
//
//  1. Jede Route der App steht in genau einer Liste unten. Eine neue Route, die nirgends eingeordnet ist, macht den
//     Test rot: Wer sie baut, entscheidet ausdrücklich, ob sie eine geprüfte Antwort schickt oder warum nicht.
//  2. Im Quelltext des Servers geht an `send(…)` nur, was geprüft oder fest ist: nichts, ein Fehler-Code, das
//     Ergebnis einer Schema-Prüfung (`checked.data`, `checkReply(…)`) oder eine feste Konstante. Jede andere Stelle
//     steht unten mit ihrem Grund. Ergebnisse von Befehlen gehen über `sendOutcome`, das nur annimmt, was
//     `checkOutcome` geprüft hat; das sichert der Typ.
//
// Grenze: Ein Handler, der seine Antwort zurückgibt, statt sie an `send` zu geben, fällt nicht unter die zweite
// Sicherung. Das tut nur die Gesundheitsprüfung mit ihrer festen Antwort (Liste `FIXED_ONLY`).
//
// Ohne Datenbank: Gezählt wird beim Registrieren.

type Key = `${'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'} ${string}`;

// Jede Antwort mit Inhalt geht geprüft hinaus: Lese-Antworten und Ergebnisse von Befehlen der Restaurant-App und der
// Betreiber-App. Fehlerantworten tragen nur einen Code.
const CHECKED: readonly Key[] = [
  'GET /api/ai-intake',
  'GET /api/business-days/closing',
  'GET /api/business-days/today',
  'GET /api/callback-tickets',
  'GET /api/delivery-places',
  'GET /api/delivery-zones',
  'GET /api/devices',
  'GET /api/live/state',
  'GET /api/menu',
  'GET /api/menu/maintenance',
  'GET /api/offers',
  'GET /api/offers/combos',
  'GET /api/opening-hours',
  'GET /api/operator/customers',
  'GET /api/operator/customers/:tenantId',
  'GET /api/operator/customers/:tenantId/billing-details',
  'GET /api/operator/customers/:tenantId/contract',
  'GET /api/operator/price-list',
  'GET /api/operator/price-list/effective',
  'GET /api/operator/session',
  'GET /api/orders',
  'GET /api/orders/:id',
  'GET /api/orders/:id/history',
  'GET /api/orders/:id/print-copies',
  'GET /api/orders/:id/time',
  'GET /api/orders/outage-snapshot',
  'GET /api/owner-log',
  'GET /api/owner-log/orders/:id',
  'GET /api/owner/large-order',
  'GET /api/owner/retention',
  'GET /api/owner/transfer-phone',
  'GET /api/owner/website-limits',
  'GET /api/printing/status',
  'GET /api/public/menu',
  'GET /api/session',
  'GET /api/tenant-profile',
  'GET /api/users',
  'POST /api/auth/login',
  'POST /api/auth/people',
  'POST /api/business-days/close',
  'POST /api/business-days/reopen',
  'POST /api/callback-tickets/:id/resolve',
  'POST /api/closures',
  'POST /api/closures/:id/remove',
  'POST /api/customers/search',
  'POST /api/delivery-zones',
  'POST /api/delivery-zones/:id',
  'POST /api/delivery-zones/:id/archive',
  'POST /api/devices',
  'POST /api/devices/:id/revoke',
  'POST /api/devices/sign-of-life',
  'POST /api/incomplete-orders/review',
  'POST /api/invitations',
  'POST /api/invitations/redeem',
  'POST /api/menu/categories',
  'POST /api/menu/categories/:id/archive',
  'POST /api/menu/categories/:id/name',
  'POST /api/menu/categories/:id/position',
  'POST /api/menu/categories/:id/sizes',
  'POST /api/menu/choice-groups/:id/archive',
  'POST /api/menu/choice-groups/:id/choices',
  'POST /api/menu/choice-groups/:id/name',
  'POST /api/menu/choices/:id',
  'POST /api/menu/choices/:id/archive',
  'POST /api/menu/ingredients/:id',
  'POST /api/menu/ingredients/:id/archive',
  'POST /api/menu/items',
  'POST /api/menu/items/:id/archive',
  'POST /api/menu/items/:id/availability',
  'POST /api/menu/items/:id/choice-groups',
  'POST /api/menu/items/:id/choice-groups/copy',
  'POST /api/menu/items/:id/details',
  'POST /api/menu/items/:id/ingredients',
  'POST /api/menu/items/:id/legal',
  'POST /api/menu/items/:id/options',
  'POST /api/menu/items/:id/prices',
  'POST /api/menu/items/:id/restore',
  'POST /api/menu/items/:id/single-price',
  'POST /api/menu/items/:id/single-price/size',
  'POST /api/menu/items/:id/size-price',
  'POST /api/menu/items/:id/size-price/remove',
  'POST /api/menu/options/:id/archive',
  'POST /api/menu/options/:id/prices',
  'POST /api/menu/options/:id/restore',
  'POST /api/menu/search',
  'POST /api/menu/sizes/:id/archive',
  'POST /api/menu/sizes/:id/name',
  'POST /api/menu/sizes/:id/position',
  'POST /api/offer-holidays',
  'POST /api/offer-holidays/:id/archive',
  'POST /api/offers',
  'POST /api/offers/:id',
  'POST /api/offers/:id/active',
  'POST /api/offers/:id/archive',
  'POST /api/offers/combos',
  'POST /api/offers/combos/:id',
  'POST /api/offers/combos/toppings',
  'POST /api/opening-hours/:weekday',
  'POST /api/operator/customers/:tenantId/access',
  'POST /api/operator/customers/:tenantId/contract',
  'POST /api/operator/price-list',
  'POST /api/orders',
  'POST /api/orders/:id/acknowledge',
  'POST /api/orders/:id/advance',
  'POST /api/orders/:id/amend',
  'POST /api/orders/:id/cancel',
  'POST /api/orders/:id/changed-bon',
  'POST /api/orders/:id/delivery-address',
  'POST /api/orders/:id/note',
  'POST /api/orders/:id/reprint',
  'POST /api/orders/:id/reprint-decision',
  'POST /api/orders/:id/time',
  'POST /api/orders/preview',
  'POST /api/orders/search',
  'POST /api/pickup-time',
  'POST /api/privacy/erase',
  'POST /api/privacy/search',
  'POST /api/public/site/preview',
  'POST /api/streets/search',
  'POST /api/tenant-profile',
  'POST /api/users',
  'POST /api/users/:id/deactivate',
  'POST /api/users/:id/pin',
  'PUT /api/ai-intake',
  'PUT /api/operator/customers/:tenantId/billing-details',
  'PUT /api/owner/large-order',
  'PUT /api/owner/retention',
  'PUT /api/owner/transfer-phone',
  'PUT /api/owner/website-limits',
];

// Antworten ohne Inhalt (204, Weiterleitung); im Fehlerfall nur ein Code.
const WITHOUT_CONTENT: readonly Key[] = [
  'POST /api/auth/logout',
  'POST /api/client-errors',
  'POST /api/operator/session',
  'POST /api/operator/session/end',
  'POST /api/staff-access/end',
  'POST /api/staff-access/redeem',
];

// Nur feste Antworten: `{ ok: true }` oder `{ ok: false }`, kein Wert aus Daten.
const FIXED_ONLY: readonly Key[] = ['GET /api/health'];

// Bewusst ausgenommen: Schnittstellen zu Geräten und Anbietern, die keine Oberfläche liest.
// Drucker (Star CloudPRNT): Die Form der Antwort gibt das Protokoll des Druckers vor; sie trägt den Bon.
const PRINTER: readonly Key[] = [
  'DELETE /api/cloudprnt',
  'GET /api/cloudprnt',
  'POST /api/cloudprnt',
];
// Telefon-KI (Retell): Die Antwort geht an den Anbieter und ist dessen Vertrag; sie entsteht im Sprach-Modul.
// `POST /api/voice/retell/inbound` gehört dazu und ist nur mit seinen Nähten registriert.
const VOICE: readonly Key[] = ['POST /api/voice/retell/events', 'POST /api/voice/retell/functions'];
// Live-Meldung: ein Ereignis-Strom, keine JSON-Antwort; er trägt nur das Signal „neu laden“.
const STREAM: readonly Key[] = ['GET /api/live/stream'];

const LISTS = [CHECKED, WITHOUT_CONTENT, FIXED_ONLY, PRINTER, VOICE, STREAM];

const SRC = fileURLToPath(new URL('../src', import.meta.url));

// Dateien, deren Antworten nicht an eine Oberfläche gehen (Listen `PRINTER` und `VOICE`), und die Datei, die geprüfte
// Ergebnisse sendet.
const OUT_OF_SCOPE: readonly RegExp[] = [
  /^routes\/cloudprnt\.ts$/,
  /^routes\/voice-/,
  /^http-result\.ts$/,
];

// Was sonst an `send(…)` geht, mit Grund.
const OTHER_SENDS: Readonly<Record<string, readonly string[]>> = {
  // Der Ereignis-Strom der Live-Meldung (Liste `STREAM`).
  'routes/live.ts': ['stream'],
};

// Nichts, ein Fehler-Code, das Ergebnis einer Schema-Prüfung oder eine feste Konstante.
const CHECKED_OR_FIXED = /^$|^\{\s*error:|^checked\.data$|^checkReply\(|^[A-Z][A-Z0-9_]*$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name) ? [path] : [];
  });
}

// Die Argumente aller `.send(…)` einer Datei, Leerraum zusammengezogen.
function sendArguments(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\.send\(/g)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (end < text.length && depth > 0) {
      const char = text[end];
      if (char === '(') depth += 1;
      if (char === ')') depth -= 1;
      end += 1;
    }
    found.push(
      text
        .slice(start, end - 1)
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/,$/, ''),
    );
  }
  return found;
}

function isKey(value: string): value is Key {
  return /^(GET|POST|PUT|PATCH|DELETE) \//.test(value);
}

describe('replies of the server are checked before they leave', () => {
  let app: FastifyInstance;
  const seen: Key[] = [];

  beforeAll(async () => {
    const store = createStaffAccessStore({ randomBytes: (size: number) => randomBytes(size) });
    app = buildApp({
      operator: {
        host: 'betrieb.flovu.test',
        port: 443,
        totpKey: Buffer.alloc(32, 0x5a),
        checkSession: async () => true,
        billingDetails: true,
        contract: true,
        customerAccess: {
          restaurantOrigin: 'https://app.flovu.test',
          store,
          audit: async () => undefined,
          sweep: { ticker: manualTicker().ticker },
        },
      },
      // Mit Schlüsseln, damit auch die Eingänge der Telefon-KI registriert sind.
      voice: { retellApiKeys: ['erfundener-retell-schluessel'], retellSourceIps: ['192.0.2.10'] },
      // Und mit einem Dienst-Schlüssel, damit der Bereich der Website besteht.
      site: { keys: ['erfundener-dienst-schluessel-der-website'] },
    });
    app.addHook('onRoute', (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) {
        const key = `${method} ${route.url}`;
        // HEAD legt Fastify zu jedem GET selbst an; es trägt keinen Inhalt.
        if (isKey(key)) seen.push(key);
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('files every route in exactly one list', () => {
    const filed = LISTS.flat();
    expect(new Set(filed).size).toBe(filed.length);
    expect([...seen].sort()).toEqual([...filed].sort());
  });

  it('sees the routes of the restaurant app, of the operator area and of the machines', () => {
    expect(seen).toContain('POST /api/orders');
    expect(seen).toContain('PUT /api/operator/customers/:tenantId/billing-details');
    expect(seen).toContain('POST /api/voice/retell/functions');
  });

  const files = sourceFiles(SRC).map((path) => ({
    name: relative(SRC, path).replaceAll('\\', '/'),
    text: readFileSync(path, 'utf8'),
  }));

  it('finds the source files of the server', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((file) => file.name === 'routes/orders.ts')).toBe(true);
  });

  it('sends only what is checked or fixed, except at the listed places', () => {
    const others = Object.fromEntries(
      files
        .filter((file) => !OUT_OF_SCOPE.some((pattern) => pattern.test(file.name)))
        .map(
          (file) =>
            [
              file.name,
              sendArguments(file.text).filter((argument) => !CHECKED_OR_FIXED.test(argument)),
            ] as const,
        )
        .filter(([, sends]) => sends.length > 0),
    );
    expect(others).toEqual(OTHER_SENDS);
  });
});
