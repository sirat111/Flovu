import {
  RETELL_DIGEST_HEX_LENGTH,
  RETELL_MAX_SKEW_MS,
  RETELL_SIGNATURE_PATTERN,
} from '@fluvo/schemas';
import { createHmac, timingSafeEqual } from 'node:crypto';

// Signatur von Retell (Doku Stand 2026-12-01): Kopfzeile `x-retell-signature: v=<ts>,d=<hex>`, wobei `d` der
// HMAC-SHA256 mit dem API-Schluessel ueber die rohen Body-Bytes und direkt danach `ts` als Dezimalzahl ist, ohne
// Trenner. `ts` sind Unix-Millisekunden; weicht er mehr als `RETELL_MAX_SKEW_MS` von der Uhr ab, gilt die Signatur
// nicht. Geprueft wird gegen eine Liste von Schluesseln, damit ein Schluesselwechsel ohne Ausfall geht.

export interface RetellSignatureCheck {
  readonly rawBody: Buffer;
  readonly header: string | readonly string[] | undefined;
  readonly keys: readonly string[];
  readonly now: Date;
}

// Gerechnet wird ueber den Zeitstempel so, wie er in der Kopfzeile steht: Genau diese Ziffern hat der Absender
// signiert.
function digestOf(rawBody: Buffer, apiKey: string, timestamp: string): Buffer {
  return createHmac('sha256', apiKey)
    .update(rawBody)
    .update(Buffer.from(timestamp, 'utf8'))
    .digest();
}

// Der Wert der Kopfzeile fuer diesen Body, Schluessel und Zeitstempel.
export function computeRetellSignature(
  rawBody: Buffer,
  apiKey: string,
  timestampMs: number,
): string {
  const timestamp = String(timestampMs);
  return `v=${timestamp},d=${digestOf(rawBody, apiKey, timestamp).toString('hex')}`;
}

// Eine Kopfzeile, die fehlt oder mehrfach kommt, gilt nicht.
function singleHeader(header: string | readonly string[] | undefined): string | undefined {
  if (typeof header === 'string') return header;
  return header?.length === 1 ? header[0] : undefined;
}

// `true` nur, wenn die Kopfzeile genau einmal da ist, ihr Format stimmt, der Zeitstempel frisch ist und ein Schluessel
// der Liste dieselbe Pruefsumme ergibt (Vergleich in konstanter Zeit).
export function verifyRetellSignature(check: RetellSignatureCheck): boolean {
  const header = singleHeader(check.header);
  if (header === undefined) return false;
  const match = RETELL_SIGNATURE_PATTERN.exec(header);
  const timestamp = match?.[1];
  const digestHex = match?.[2];
  if (timestamp === undefined || digestHex === undefined) return false;
  if (digestHex.length !== RETELL_DIGEST_HEX_LENGTH) return false;
  const timestampMs = Number(timestamp);
  if (!Number.isSafeInteger(timestampMs)) return false;
  if (Math.abs(check.now.getTime() - timestampMs) > RETELL_MAX_SKEW_MS) return false;
  const given = Buffer.from(digestHex, 'hex');
  // Alle Schluessel werden geprueft, auch nach einem Treffer: Die Dauer verraet nicht, welcher passte.
  let matched = false;
  for (const key of check.keys) {
    if (timingSafeEqual(digestOf(check.rawBody, key, timestamp), given)) matched = true;
  }
  return matched;
}
