import type { RandomBytes } from './deps.js';
import { hashWithScrypt, type ScryptCost, verifyWithScrypt } from './scrypt-store.js';

// PIN-Hashing mit `crypto.scrypt` (ADR 0025), Verfahren und Format aus `scrypt-store.ts`. PIN-Klartext wird nie
// gespeichert oder geloggt.
//
// Einen 4–6-stelligen PIN schuetzen Sperre und Geraetebindung, nicht die KDF-Haerte; die Kosten sind
// deshalb moderat, damit die Anmeldung am Tresen nicht spuerbar bremst.

// N = 2^14, r = 8, p = 1. Speicherbedarf ≈ 128 · N · r = 16 MiB.
const PIN_SCRYPT_COST: ScryptCost = { n: 16384, r: 8, p: 1 };

// Format: `scrypt$<N>$<r>$<p>$<salt base64url>$<key base64url>`.
export async function hashPin(pin: string, deps: RandomBytes): Promise<string> {
  return hashWithScrypt(pin, PIN_SCRYPT_COST, deps);
}

// Fremdes oder beschaedigtes Format gilt als „PIN passt nicht", ohne Werfen und ohne Existenz-Auskunft.
export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  return verifyWithScrypt(pin, storedHash);
}
