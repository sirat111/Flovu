import { scrypt, timingSafeEqual } from 'node:crypto';
import type { RandomBytes } from './deps.js';

// Ablage eines Geheimnisses mit dem eingebauten `crypto.scrypt` statt argon2, um keine Abhaengigkeit aufzunehmen
// (ADR 0025). Geteilt von PIN-Ablage und Betreiber-Passwort (ADR 0070 Punkt 3): dasselbe Verfahren und dasselbe Format,
// aber eigene Kosten je Aufrufer. Der gespeicherte Hash traegt Parameter und Salt in sich; der Klartext wird nie
// gespeichert oder geloggt.

// N = CPU-/Speicherkosten (Zweierpotenz), r = Blockgroesse, p = Parallelitaet. Speicherbedarf ≈ 128 · N · r.
export interface ScryptCost {
  readonly n: number;
  readonly r: number;
  readonly p: number;
}

const SALT_BYTES = 16;
const KEY_BYTES = 32;
const FORMAT_TAG = 'scrypt';
const FIELD_SEPARATOR = '$';

// Obergrenzen beim Lesen eines gespeicherten Hashes: Parameter stammen aus der DB, werden aber dennoch
// begrenzt, damit ein verfaelschter Eintrag nie eine extrem teure Ableitung ausloest.
const MAX_COST_N = 1 << 20;
const MAX_BLOCK_SIZE_R = 32;
const MAX_PARALLELIZATION_P = 16;

function deriveKey(secret: string, salt: Buffer, cost: ScryptCost): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      secret,
      salt,
      KEY_BYTES,
      // Nodes Standard-`maxmem` (32 MiB) reicht fuer hoehere Kosten nicht; die Grenze folgt dem Bedarf.
      { N: cost.n, r: cost.r, p: cost.p, maxmem: 128 * cost.n * cost.r * cost.p + 1024 * 1024 },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      },
    );
  });
}

// Format: `scrypt$<N>$<r>$<p>$<salt base64url>$<key base64url>`.
export async function hashWithScrypt(
  secret: string,
  cost: ScryptCost,
  deps: RandomBytes,
): Promise<string> {
  const salt = deps.randomBytes(SALT_BYTES);
  const key = await deriveKey(secret, salt, cost);
  return [
    FORMAT_TAG,
    String(cost.n),
    String(cost.r),
    String(cost.p),
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join(FIELD_SEPARATOR);
}

interface ParsedScryptHash {
  readonly cost: ScryptCost;
  readonly salt: Buffer;
  readonly key: Buffer;
}

function parsePositiveInt(text: string, max: number): number | null {
  if (!/^[0-9]+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 && value <= max ? value : null;
}

// `null` bei fremdem oder beschaedigtem Format; der Aufrufer behandelt das wie „passt nicht",
// ohne Werfen und ohne Existenz-Auskunft.
function parseScryptHash(stored: string): ParsedScryptHash | null {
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
  return { cost: { n, r, p }, salt, key };
}

// Vergleich in konstanter Zeit, damit die Laufzeit nichts ueber den Hash verraet.
export async function verifyWithScrypt(secret: string, stored: string): Promise<boolean> {
  const parsed = parseScryptHash(stored);
  if (parsed === null) return false;
  const candidate = await deriveKey(secret, parsed.salt, parsed.cost);
  return timingSafeEqual(candidate, parsed.key);
}
