import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { StreetRowSchema, streetRowsToCsv, type StreetRow } from '@fluvo/schemas';
import { z } from 'zod';
import { evaluateOverpassResponse } from './overpass-response.js';
import { readJsonWithLimit } from './read-limited-json.js';
import { overpassElementsToStreetRows, type OverpassElement } from './overpass-to-rows.js';
import { summarizeRun, type PostalCodeResult } from './run-summary.js';

// Aufbereitungswerkzeug OSM → CSV (AP-034, Schritt 2b). Holt fuer eine PLZ-Liste die Strassen ueber
// die oeffentliche Overpass-Schnittstelle und schreibt das neutrale CSV, das `importStreets` liest.
// Laeuft selten und getrennt vom Betrieb; gesendet wird nur die PLZ, nie eine Kundenadresse.
// Aufruf, Lizenzhinweis und bekannte Grenzen: README.md im selben Ordner.

// Mehrere oeffentliche Server: die Instanzen antworten unter Last oft mit 429/5xx (AP-033).
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const MAX_ATTEMPTS = 6;
const BASE_DELAY_MS = 5_000;
const REQUEST_TIMEOUT_MS = 240_000;
// Obergrenze je Antwort. Eine grosse Stadt-PLZ liefert mit `out tags` wenige MB; 64 MiB laesst viel
// Luft und schuetzt trotzdem vor einem Server, der ohne Ende sendet.
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

const PostalCodeArgSchema = z.string().regex(/^\d{4,5}$/);

// PLZ nur nach Pruefung (4–5 Ziffern) in die Abfrage — keine anderen Zeichen im Overpass-QL.
// Weg A: benannte Wege in der PLZ-Flaeche; Weg B: Adressen mit Strasse und dieser PLZ in der Flaeche.
function overpassQuery(postalCode: string): string {
  return `[out:json][timeout:180];
area["boundary"="postal_code"]["postal_code"="${postalCode}"]->.plz;
(
  way(area.plz)["highway"]["name"];
  nwr(area.plz)["addr:street"]["addr:postcode"="${postalCode}"];
);
out tags;`;
}

// Wiederholbar sind Ueberlast und Serverfehler; ein 4xx (z. B. kaputte Abfrage) wird nicht besser.
function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

async function fetchElements(postalCode: string): Promise<readonly OverpassElement[]> {
  let lastFailure = 'kein Versuch';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const endpoint = ENDPOINTS[attempt % ENDPOINTS.length];
    if (endpoint === undefined) break;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        body: new URLSearchParams({ data: overpassQuery(postalCode) }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        // Auch HTTP 200 kann ein Serverabbruch sein (`remark`) — dann wie ein 5xx wiederholen.
        const read = await readJsonWithLimit(response, MAX_RESPONSE_BYTES);
        if (read.kind === 'too-large') {
          // Nicht wiederholen: eine echte Antwort dieser Groesse waere bei jedem Server gleich gross.
          throw new Error(
            `Overpass-Antwort fuer PLZ ${postalCode} groesser als ${MAX_RESPONSE_BYTES / 1024 / 1024} MiB`, // fluvo-pii-ok: PLZ ist Abfrageparameter, keine Kundenadresse
          );
        }
        const verdict = evaluateOverpassResponse(read.body);
        if (verdict.kind === 'ok') return verdict.elements;
        if (verdict.kind === 'invalid') {
          throw new Error(`Overpass-Antwort ungueltig fuer PLZ ${postalCode}`); // fluvo-pii-ok: PLZ ist Abfrageparameter, keine Kundenadresse
        }
        lastFailure = verdict.reason;
      } else if (!isRetryable(response.status)) {
        throw new Error(`Overpass antwortet ${response.status} fuer PLZ ${postalCode}`); // fluvo-pii-ok: PLZ ist Abfrageparameter, keine Kundenadresse
      } else {
        lastFailure = `HTTP ${response.status}`;
      }
    } catch (error) {
      // Netz- und Zeitfehler (auch abgebrochenes JSON) sind wiederholbar; ein nicht wiederholbarer
      // HTTP-Status und eine ungueltige Antwort brechen sofort ab.
      if (
        !(error instanceof TypeError) &&
        !(error instanceof DOMException) &&
        !(error instanceof SyntaxError)
      ) {
        throw error;
      }
      lastFailure = error.name;
    }
    const delay = BASE_DELAY_MS * 2 ** attempt;
    console.error(
      `PLZ ${postalCode}: Versuch ${attempt + 1} gescheitert (${lastFailure}), warte ${delay / 1000} s`, // fluvo-pii-ok: PLZ ist Abfrageparameter, keine Kundenadresse
    );
    await sleep(delay);
  }
  throw new Error(
    `PLZ ${postalCode}: Overpass nach ${MAX_ATTEMPTS} Versuchen nicht erreichbar (${lastFailure})`, // fluvo-pii-ok: PLZ ist Abfrageparameter, keine Kundenadresse
  );
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { out: { type: 'string' } },
    allowPositionals: true,
  });
  const out = values.out;
  if (out === undefined || positionals.length === 0) {
    console.error(
      'Aufruf: node --import ./apps/api/demo/enable-ts.mjs tools/osm-streets/src/cli.ts --out <datei.csv> <PLZ> [PLZ …]',
    );
    process.exitCode = 2;
    return;
  }
  const postalCodes = positionals.map((p) => PostalCodeArgSchema.parse(p));

  const rows: StreetRow[] = [];
  const results: PostalCodeResult[] = [];
  for (const postalCode of postalCodes) {
    const converted = overpassElementsToStreetRows(await fetchElements(postalCode), postalCode);
    // Dieselbe Pruefung wie der Import: was hier durchfaellt (z. B. ueberlanger Name), wuerde dort
    // den ganzen Lauf abbrechen. Gezaehlt und am Ende gemeldet, nicht still verworfen.
    let accepted = 0;
    let rejected = 0;
    for (const row of converted) {
      const parsed = StreetRowSchema.safeParse(row);
      if (parsed.success) {
        rows.push(parsed.data);
        accepted++;
      } else {
        rejected++;
      }
    }
    results.push({ postalCode, accepted, rejected });
    console.error(`PLZ ${postalCode}: ${accepted} Strassen`); // fluvo-pii-ok: PLZ ist Abfrageparameter, keine Kundenadresse
  }
  await writeFile(out, streetRowsToCsv(rows), 'utf8');
  const summary = summarizeRun(results);
  for (const line of summary.lines) console.error(line);
  process.exitCode = summary.exitCode;
}

await main();
