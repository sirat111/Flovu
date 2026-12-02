import { createHmac } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { z } from 'zod';

// Signierte Testanfragen an die Eingaenge von Retell, ohne Retell-Konto. Die Signatur rechnet der Test selbst nach der
// Doku (HMAC-SHA256 ueber rohen Body und direkt danach den Zeitstempel), nicht mit dem Code unter Test. Erfundene
// Schluessel, IDs und Nummern aus dem Bereich `+49 30 23125 0xx`.

export const RETELL_EVENTS_URL = '/api/voice/retell/events';
export const RETELL_FUNCTIONS_URL = '/api/voice/retell/functions';

export const KEY_CURRENT = 'key_unecht_aktuell_0123456789abcdef';
export const KEY_NEXT = 'key_unecht_naechster_fedcba9876543210';
export const KEY_FOREIGN = 'key_unecht_fremd_00000000000000000';
export const RETELL_KEYS: readonly string[] = [KEY_CURRENT, KEY_NEXT];
// Die Absender, die der Test zulaesst: Loopback (Standard von `inject`) und ein Dokumentationsnetz fuer Tests je Quelle.
export const RETELL_SOURCE_IPS: readonly string[] = ['127.0.0.1', '198.51.100.0/24'];

// Erkennbar unechte Personendaten fuer die Datenschutz-Pruefung.
export const FAKE_PHONE = '+493023125042';
export const FAKE_PHONE_OTHER = '+493023125043';
export const TRANSCRIPT_MARKER = 'ERFUNDENES-TRANSKRIPT-7Q3Z';

// Jede Schreibweise einer erfundenen Nummer, die in einem Log oder einer Antwort auftauchen koennte.
export function phoneSpellings(phone: string): readonly string[] {
  const digits = phone.slice(1);
  return [phone, digits, `0${digits.slice(2)}`, digits.slice(-7), '23125 04'];
}

export function retellSignature(raw: string, key: string, ts: number): string {
  const digest = createHmac('sha256', key)
    .update(Buffer.concat([Buffer.from(raw, 'utf8'), Buffer.from(String(ts), 'utf8')]))
    .digest('hex');
  return `v=${ts},d=${digest}`;
}

export interface SignedPost {
  // Signiert wird `signedRaw`, gesendet `raw`; ohne `signedRaw` beides gleich.
  readonly raw: string;
  readonly signedRaw?: string;
  readonly key?: string;
  readonly ts: number;
  // `null`: ohne Signatur-Kopfzeile; ein Text: genau diese Kopfzeile.
  readonly header?: string | null;
  readonly ip?: string;
}

export function postRetell(
  app: FastifyInstance,
  url: string,
  post: SignedPost,
): Promise<LightMyRequestResponse> {
  const signature =
    post.header === undefined
      ? retellSignature(post.signedRaw ?? post.raw, post.key ?? KEY_CURRENT, post.ts)
      : post.header;
  return app.inject({
    method: 'POST',
    url,
    headers: {
      'content-type': 'application/json',
      ...(signature === null ? {} : { 'x-retell-signature': signature }),
    },
    payload: post.raw,
    ...(post.ip === undefined ? {} : { remoteAddress: post.ip }),
  });
}

// Ein Anruf, wie Retell ihn mitschickt, mit Nummern, Transkript und Metadaten, die nie durchkommen duerfen.
export function retellCall(
  callId: string,
  agentId: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    call_id: callId,
    agent_id: agentId,
    agent_version: 1,
    call_type: 'phone_call',
    from_number: FAKE_PHONE,
    to_number: FAKE_PHONE_OTHER,
    start_timestamp: Date.parse('2026-12-01T09:58:00.000Z'),
    transcript: `Anrufer: ${TRANSCRIPT_MARKER}, meine Nummer ist ${FAKE_PHONE}`,
    transcript_object: [{ role: 'user', content: TRANSCRIPT_MARKER, words: [] }],
    metadata: { marker: TRANSCRIPT_MARKER, phone: FAKE_PHONE },
    retell_llm_dynamic_variables: { user_number: FAKE_PHONE },
    ...extra,
  };
}

// Die ganze Antwort ausser dem Datum: Status, Body Byte fuer Byte und alle Kopfzeilen. Zwei Ablehnungen mit gleichem
// Abdruck sind fuer den Absender nicht unterscheidbar.
export function fingerprint(res: LightMyRequestResponse): string {
  const headers = Object.entries(res.headers)
    .filter(([name]) => name !== 'date')
    .sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify([res.statusCode, res.rawPayload.toString('base64'), headers]);
}

export function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

// Jede Logzeile als Objekt, an der Grenze mit Zod geprueft: pino schreibt je Zeile ein JSON-Objekt.
const LogEntrySchema = z.record(z.string(), z.unknown());

export function logEntries(lines: readonly string[]): ReadonlyArray<Record<string, unknown>> {
  return lines.map((line): Record<string, unknown> => LogEntrySchema.parse(JSON.parse(line)));
}
