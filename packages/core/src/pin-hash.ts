import { scrypt, timingSafeEqual } from 'node:crypto';

// Reine PIN-Helfer (AP-026, Plan B3; ADR 0025 Punkt 3). `hashPin`/`verifyPin` kapseln das
// PIN-Hashing mit Node-eingebautem `crypto.scrypt` und einem zufaelligen Salt JE PIN (keine neue
// Abhaengigkeit — argon2 bewusst nicht aufgenommen). Der Zufall (Salt) wird als `deps.randomBytes`
// HEREINGEREICHT (testbar, deterministisch). Der gespeicherte Hash traegt Parameter und Salt in sich;
// `verifyPin` liest sie daraus. KEIN PIN-Klartext wird je gespeichert oder geloggt (Regel 8, FA-19-T9).
//
// Die eigentliche Absicherung eines 4–6-stelligen PINs leisten Sperre (5 Versuche / 5 min) und
// Gerätebindung, nicht die KDF-Haerte — die Kosten sind deshalb moderat gewaehlt, damit die Anmeldung am
// Tresen nicht spuerbar bremst.

// Hereingereichte Zufallsquelle (wie `Clock`/`IdSource` fuer Uhr/ID). Node `crypto.randomBytes` erfuellt
// diese Form; im Test wird sie deterministisch ersetzt.
export interface RandomBytes {
  randomBytes(size: number): Buffer;
}

// Benannte Kostenparameter (scrypt): N = CPU-/Speicherkosten (2^14), r = Blockgroesse, p = Parallelitaet.
// Speicherbedarf ≈ 128 · N · r = 16 MiB — unter Nodes Standard-`maxmem` (32 MiB).
const SCRYPT_COST_N = 16384;
const SCRYPT_BLOCK_SIZE_R = 8;
const SCRYPT_PARALLELIZATION_P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const FORMAT_TAG = 'scrypt';
const FIELD_SEPARATOR = '$';

// Obergrenzen beim Lesen eines gespeicherten Hashes: Parameter stammen aus der DB, werden aber dennoch
// begrenzt, damit ein verfaelschter Eintrag nie eine extrem teure Ableitung ausloest.
const MAX_COST_N = 1 << 20;
const MAX_BLOCK_SIZE_R = 32;
const MAX_PARALLELIZATION_P = 16;

function deriveKey(pin: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      pin,
      salt,
      KEY_BYTES,
      { N: n, r, p, maxmem: 128 * n * r * p + 1024 * 1024 },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      },
    );
  });
}

// Erzeugt den zu speichernden PIN-Hash (scrypt + zufaelliger Salt aus `deps.randomBytes`). Zwei gleiche
// PINs ergeben wegen des Salts VERSCHIEDENE Hashes. Format:
// `scrypt$<N>$<r>$<p>$<salt base64url>$<key base64url>`.
export async function hashPin(pin: string, deps: RandomBytes): Promise<string> {
  const salt = deps.randomBytes(SALT_BYTES);
  const key = await deriveKey(
    pin,
    salt,
    SCRYPT_COST_N,
    SCRYPT_BLOCK_SIZE_R,
    SCRYPT_PARALLELIZATION_P,
  );
  return [
    FORMAT_TAG,
    String(SCRYPT_COST_N),
    String(SCRYPT_BLOCK_SIZE_R),
    String(SCRYPT_PARALLELIZATION_P),
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join(FIELD_SEPARATOR);
}

interface ParsedPinHash {
  readonly n: number;
  readonly r: number;
  readonly p: number;
  readonly salt: Buffer;
  readonly key: Buffer;
}

function parsePositiveInt(text: string, max: number): number | null {
  if (!/^[0-9]+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 && value <= max ? value : null;
}

// Liest einen gespeicherten Hash. `null` bei fremdem/beschaedigtem Format — der Aufrufer behandelt das
// wie „PIN passt nicht" (kein Werfen, keine Existenz-Auskunft).
function parsePinHash(stored: string): ParsedPinHash | null {
  const parts = stored.split(FIELD_SEPARATOR);
  if (parts.length !== 6 || parts[0] !== FORMAT_TAG) return null;
  const n = parsePositiveInt(parts[1] ?? '', MAX_COST_N);
  const r = parsePositiveInt(parts[2] ?? '', MAX_BLOCK_SIZE_R);
  const p = parsePositiveInt(parts[3] ?? '', MAX_PARALLELIZATION_P);
  // scrypt verlangt N als Zweierpotenz > 1.
  if (n === null || r === null || p === null || n < 2 || (n & (n - 1)) !== 0) return null;
  const salt = Buffer.from(parts[4] ?? '', 'base64url');
  const key = Buffer.from(parts[5] ?? '', 'base64url');
  if (salt.length === 0 || key.length !== KEY_BYTES) return null;
  return { n, r, p, salt, key };
}

// Prueft einen PIN gegen den gespeicherten Hash (Salt und Parameter aus dem Hash, kein neuer Zufall
// noetig). Vergleich in konstanter Zeit.
export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  const parsed = parsePinHash(storedHash);
  if (parsed === null) return false;
  const candidate = await deriveKey(pin, parsed.salt, parsed.n, parsed.r, parsed.p);
  return timingSafeEqual(candidate, parsed.key);
}
