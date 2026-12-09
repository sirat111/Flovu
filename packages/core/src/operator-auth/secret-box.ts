import { createCipheriv, createDecipheriv } from 'node:crypto';
import type { RandomBytes } from '../deps.js';

// Das Geheimnis des zweiten Faktors liegt verschluesselt in der Datenbank (ADR 0070 Punkt 4): Ein Abzug oder eine
// Sicherung allein erzeugt so keine Codes. AES-256-GCM mit dem Schluessel `FLOVU_OPERATOR_TOTP_KEY` (genau 32 Byte),
// je Verschluesselung eine neue Zufallszahl von 12 Byte, die Konto-ID als mitgepruefte Zusatzdaten, damit sich ein
// Geheimnis nicht auf ein anderes Konto umkopieren laesst. Ablage `v1$<nonce>$<chiffre>$<tag>`; `v1` laesst einen
// spaeteren Schluesselwechsel zu.

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

// Das Geheimnis eines Kontos oeffnet sich mit dem eingestellten Schluessel nicht: ein Fehler der Aufstellung (falscher
// oder gewechselter Schluessel), kein Fehlversuch. Eine eigene Klasse, damit Log und Meldung ihn ueber den Klassennamen
// von anderen 500ern unterscheiden; der Text nennt weder Geheimnis noch Schluessel noch Konto.
export class OperatorTotpKeyMismatch extends Error {
  override readonly name = 'OperatorTotpKeyMismatch';

  constructor() {
    super('operator totp secret does not open with the configured key');
  }
}

const associatedData = (accountId: string): Buffer =>
  Buffer.from(`operator-totp:${accountId}`, 'utf8');

export function sealTotpSecret(
  secret: Buffer,
  accountId: string,
  key: Buffer,
  deps: RandomBytes,
): string {
  const nonce = deps.randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(associatedData(accountId));
  const encrypted = Buffer.concat([cipher.update(secret), cipher.final()]);
  return [
    VERSION,
    nonce.toString('base64url'),
    encrypted.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
  ].join('$');
}

function decodePart(text: string | undefined): Buffer | null {
  if (text === undefined || !BASE64URL.test(text)) return null;
  return Buffer.from(text, 'base64url');
}

// `null`, wenn Form, Schluessel, Konto oder ein Teil nicht stimmt: GCM prueft das Ganze, ein veraenderter Teil oeffnet
// nie.
export function openTotpSecret(sealed: string, accountId: string, key: Buffer): Buffer | null {
  const parts = sealed.split('$');
  if (parts.length !== 4 || parts[0] !== VERSION || key.length !== KEY_BYTES) return null;
  const nonce = decodePart(parts[1]);
  const encrypted = decodePart(parts[2]);
  const tag = decodePart(parts[3]);
  if (nonce?.length !== NONCE_BYTES || encrypted === null || tag?.length !== TAG_BYTES) return null;
  const decipher = createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(associatedData(accountId));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch {
    // `final` wirft genau dann, wenn die Echtheitspruefung scheitert; das ist hier ein erwartbarer Fall.
    return null;
  }
}

// Der Schluessel aus der Umgebung: genau 32 Byte in base64url, sonst `null`. Die Startpruefung meldet nur den Namen.
export function parseTotpKey(text: string): Buffer | null {
  if (!BASE64URL.test(text)) return null;
  const key = Buffer.from(text, 'base64url');
  return key.length === KEY_BYTES ? key : null;
}
