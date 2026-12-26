// Der Schritt „Erlaubnisliste des Betreiber-Namens“ von `pnpm check:server-stack` (stack.mjs): die Fälle und was der
// Türsteher je Fall antworten muss. Eigene Datei, weil er nur Anfragen stellt; das Neuerstellen reicht stack.mjs herein.
import { setTimeout as delay } from 'node:timers/promises';
import { httpsGet, OPERATOR_HOST, POLL_MS } from './stack-requests.mjs';

// Erlaubnisliste des Betreiber-Namens am echten Türsteher (ADR 0071 Nachtrag 2026-12-11). Je Fall entsteht nur der
// Türsteher neu, mit einem anderen Wert für FLOVU_OPERATOR_ALLOW direkt an Compose, an den Skripten vorbei; Adressen aus
// den Bereichen für Dokumentation. Erwartet: Ein ungültiger, leerer oder mit Zeichen, die die YAML-Datei brechen könnten,
// versehener Wert schließt nur den Betreiber-Namen („zu“: 403 oder 404, nie 200; fluvo antwortete auf `/` mit 200), eine
// Liste ohne den Absender lehnt ab (403), eine Liste aus mehreren Einträgen wird zerlegt (200), und die
// Restaurant-Adresse antwortet in jedem Fall. Ein Eintrag mit anderen Zeichen als denen einer CIDR ersetzt das Template
// durch 255.255.255.255/32 (403); eine zeichengültige, aber ungültige CIDR verwirft Traefik samt Weg (404). Ob es
// regexMatch im Template gibt, belegt erst dieser Schritt: Fehlt die Funktion, verwirft Traefik die ganze Datei, und die
// Restaurant-Adresse fällt mit — der Schritt meldet genau das, mit dem gesehenen Status.
const CLOSED = 'zu';
const OPERATOR_ALLOW_CASES = [
  { label: 'ungültige CIDR (Präfix 33)', value: '198.51.100.7/33', expected: CLOSED },
  { label: 'leerer Wert', value: '', expected: CLOSED },
  {
    label: 'Anführungszeichen, Raute und Leerzeichen',
    value: `198.51.100.7/32', "203.0.113.9/32" #x`,
    expected: CLOSED,
  },
  { label: 'nur fremde Adressen', value: '198.51.100.7/32,2001:db8::/32', expected: 403 },
  {
    label: 'mehrere Einträge, einer passt',
    value: '198.51.100.7/32,0.0.0.0/0,::/0',
    expected: 200,
  },
];
const matches = (status, expected) =>
  expected === CLOSED ? status === 403 || status === 404 : status === expected;
const RESTAURANT_WAIT_MS = 60_000;

// Der Türsteher liest alle Wege aus demselben Ordner auf einmal: Antwortet die Restaurant-Adresse, gilt auch der
// Betreiber-Weg (oder sein Fehlen) schon.
async function restaurantStatus(httpsPort) {
  const deadline = Date.now() + RESTAURANT_WAIT_MS;
  let status = 0;
  while (Date.now() < deadline) {
    status = await httpsGet('127.0.0.1', httpsPort);
    if (status === 200) return status;
    await delay(POLL_MS);
  }
  return status;
}

const operatorPageStatus = (httpsPort) =>
  httpsGet('127.0.0.1', httpsPort, {
    hostHeader: OPERATOR_HOST,
    servername: OPERATOR_HOST,
    path: '/',
  });

/** `recreateProxy(value)` erstellt den Türsteher mit diesem Wert neu, `undefined` lässt die Zeile weg. */
export async function checkOperatorAllowList(httpsPort, recreateProxy) {
  const findings = [];
  try {
    for (const { label, value, expected } of OPERATOR_ALLOW_CASES) {
      await recreateProxy(value);
      const restaurant = await restaurantStatus(httpsPort);
      if (restaurant !== 200) {
        findings.push(
          `${label}: Restaurant-Adresse /api/health Status ${restaurant}, erwartet 200 — der Wert traf mehr als den Betreiber-Namen`,
        );
        continue;
      }
      const operator = await operatorPageStatus(httpsPort);
      const wanted = expected === CLOSED ? '403 oder 404 (zu)' : String(expected);
      if (!matches(operator, expected)) {
        const open =
          operator === 200 && expected !== 200 ? ' — der Betreiber-Name bleibt offen' : '';
        findings.push(`${label}: Betreiber-Name / Status ${operator}, erwartet ${wanted}${open}`);
      } else {
        console.log(`…      ${label}: Betreiber-Name / Status ${operator}, Restaurant-Adresse 200`);
      }
    }
  } finally {
    // Zurück auf die Vorgabe ohne Zeile in server.env, auch nach einem Abbruch mittendrin.
    await recreateProxy(undefined);
  }
  const restaurant = await restaurantStatus(httpsPort);
  const operator = await operatorPageStatus(httpsPort);
  if (restaurant !== 200 || operator !== 200) {
    findings.push(
      `ohne Zeile (Vorgabe): Restaurant-Adresse Status ${restaurant}, Betreiber-Name Status ${operator}, erwartet je 200`,
    );
  }
  return findings;
}
