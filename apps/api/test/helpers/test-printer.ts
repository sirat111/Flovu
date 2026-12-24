import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { PrinterCredentials } from './printing-fixture.js';

// Ein Star-Drucker (CloudPRNT) als Test-Geraet gegen `app.inject`, ohne Netz. Er verhaelt sich wie das Geraet am
// Testserver (tools/risikotests/ap-002/cloudprnt-testserver.mjs) und laut Skill fluvo-printing:
// - Abfrage: POST mit seinem Status als JSON (`statusCode` URL-kodiert, z. B. `200%20OK`),
// - Abholen: GET mit `uid`, `type` (Medientyp) und `mac` in der Query,
// - Bestaetigen: DELETE mit `code` (URL-kodiert) in der Query,
// und weist sich bei JEDER Anfrage per HTTP Basic aus (Geraete-ID und Schluessel, ADR 0058).
// Eine Auftragskennung (`jobToken` der Abfrage) gibt er nur mit `returnsJobToken` zurueck, als `token` in der Query von
// GET und DELETE; ohne ist er ein Geraet, das keine Kennung kennt.
// MAC und Status sind erfunden.

export const CLOUDPRNT_URL = '/api/cloudprnt';
export const STAR_MEDIA_TYPE = 'application/vnd.star.starprnt';
// Lokal verwaltete Adresse (zweites Bit des ersten Bytes gesetzt): gehoert keinem Hersteller, erkennbar erfunden.
export const PRINTER_MAC = '02:00:00:00:00:01';
// Eigene Kennung des Geraets in der Query (nicht die Geraete-ID von fluvo); erfunden.
export const PRINTER_UID = 'erfundene-drucker-uid-0001';
// Status-Bytes des Druckers (ASB), wie sie das Geraet schickt; fuer den Server bedeutungslos.
const PRINTER_STATUS = '23 86 00 00 00 00 00 00 00';
export const OK_CODE = '200%20OK';

export function basicAuthorization(deviceId: string, token: string): string {
  return `Basic ${Buffer.from(`${deviceId}:${token}`, 'utf8').toString('base64')}`;
}

export interface TestPrinterOptions {
  // Quell-IP des Geraets (Drosseln je Herkunft).
  readonly remoteAddress?: string;
  // Weitere Query-Felder fuer GET und DELETE, schon kodiert (z. B. ein Geraet, das Zugangsdaten in die URL setzt).
  readonly extraQuery?: Readonly<Record<string, string>>;
  // Der Drucker merkt sich die Auftragskennung seiner letzten Abfrage und gibt sie zurueck.
  readonly returnsJobToken?: boolean;
}

export interface TestPrinter {
  readonly credentials: PrinterCredentials;
  // Abfrage; ohne Angabe meldet der Drucker `200 OK`. `null` laesst `statusCode` weg (optional beim Geraet).
  poll(statusCode?: string | null): Promise<LightMyRequestResponse>;
  // Abholen; ohne Angabe der StarPRNT-Typ, `null` laesst `type` weg. `jobToken` ersetzt die gemerkte Kennung, `null`
  // laesst sie weg.
  fetchJob(type?: string | null, jobToken?: string | null): Promise<LightMyRequestResponse>;
  // Bestaetigen; `code` wird so geschickt, wie er uebergeben wird (schon URL-kodiert). `null` laesst ihn weg.
  confirm(code: string | null, jobToken?: string | null): Promise<LightMyRequestResponse>;
  // Ein Takt wie am Geraet: Abfrage, bei `jobReady` Abholen und Bestaetigen mit `200 OK`. Gibt die Druckdaten
  // zurueck oder `null`, wenn nichts bereitlag. Jede andere Antwort ist ein Fehler des Servers.
  printNext(): Promise<Uint8Array | null>;
}

export function testPrinter(
  app: FastifyInstance,
  credentials: PrinterCredentials,
  options: TestPrinterOptions = {},
): TestPrinter {
  const mac = PRINTER_MAC;
  const uid = encodeURIComponent(PRINTER_UID);
  const authorization = basicAuthorization(credentials.deviceId, credentials.token);
  const remote =
    options.remoteAddress === undefined ? {} : { remoteAddress: options.remoteAddress };

  let offeredToken: string | null = null;

  function rememberToken(polled: LightMyRequestResponse): void {
    if (options.returnsJobToken !== true || polled.statusCode !== 200) return;
    const answer: unknown = polled.json();
    const token: unknown =
      typeof answer === 'object' && answer !== null ? Reflect.get(answer, 'jobToken') : undefined;
    offeredToken = typeof token === 'string' ? token : null;
  }

  function tokenField(jobToken: string | null): Record<string, string> {
    return jobToken === null ? {} : { token: encodeURIComponent(jobToken) };
  }

  function query(fields: Record<string, string | null>): string {
    const parts = Object.entries({ ...fields, ...options.extraQuery })
      .filter((entry): entry is [string, string] => entry[1] !== null)
      .map(([key, value]) => `${key}=${value}`);
    return parts.length === 0 ? '' : `?${parts.join('&')}`;
  }

  const printer: TestPrinter = {
    credentials,
    async poll(statusCode = OK_CODE) {
      const body: Record<string, unknown> = {
        status: PRINTER_STATUS,
        printerMAC: mac,
        printingInProgress: false,
      };
      if (statusCode !== null) body.statusCode = statusCode;
      const polled = await app.inject({
        method: 'POST',
        url: CLOUDPRNT_URL,
        headers: { authorization, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
        ...remote,
      });
      rememberToken(polled);
      return polled;
    },
    fetchJob(type = STAR_MEDIA_TYPE, jobToken = offeredToken) {
      const encodedType = type === null ? null : encodeURIComponent(type);
      const fields = { uid, type: encodedType, mac: encodeURIComponent(mac) };
      return app.inject({
        method: 'GET',
        url: `${CLOUDPRNT_URL}${query({ ...fields, ...tokenField(jobToken) })}`,
        headers: { authorization },
        ...remote,
      });
    },
    confirm(code, jobToken = offeredToken) {
      const fields = { code, uid, mac: encodeURIComponent(mac) };
      return app.inject({
        method: 'DELETE',
        url: `${CLOUDPRNT_URL}${query({ ...fields, ...tokenField(jobToken) })}`,
        headers: { authorization },
        ...remote,
      });
    },
    async printNext() {
      const polled = await printer.poll();
      if (polled.statusCode !== 200) throw new Error(`poll answered ${polled.statusCode}`);
      const answer: unknown = polled.json();
      if (typeof answer !== 'object' || answer === null || !('jobReady' in answer)) {
        throw new Error('poll answer without jobReady');
      }
      if (answer.jobReady !== true) return null;
      const fetched = await printer.fetchJob();
      if (fetched.statusCode !== 200) throw new Error(`fetch answered ${fetched.statusCode}`);
      const confirmed = await printer.confirm(OK_CODE);
      if (confirmed.statusCode !== 200) throw new Error(`confirm answered ${confirmed.statusCode}`);
      return new Uint8Array(fetched.rawPayload);
    },
  };
  return printer;
}

// Liegt `needle` als zusammenhaengende Bytefolge in `haystack`? Fuer Text im Bon (Codepage 1252).
export function containsBytes(
  haystack: Uint8Array,
  needle: Uint8Array | readonly number[],
): boolean {
  return Buffer.from(haystack).includes(Buffer.from(Uint8Array.from(needle)));
}
