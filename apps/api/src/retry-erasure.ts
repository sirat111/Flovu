import { ErasureOvertakenError } from '@fluvo/core';
import { isLockConflict } from '@fluvo/db';

// Eine Loeschung, die der laufende Betrieb ueberholt hat, ist ganz zurueckgerollt: Waehrenddessen kam eine Bestellung auf
// einen Rueckruf-Zettel, oder zwei Vorgaenge haben sich gegenseitig gesperrt (ADR 0074, „Sperren und Loeschen"). Der
// naechste Versuch sieht den neuen Stand. `undefined`: auch der zweite kam nicht durch, geloescht ist nichts.
export async function retryErasure<T>(erase: () => Promise<T>): Promise<T | undefined> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await erase();
    } catch (error) {
      if (!(error instanceof ErasureOvertakenError) && !isLockConflict(error)) throw error;
    }
  }
  return undefined;
}
