// Weiche Sperre der Betreiber-Anmeldung (ADR 0071 Punkt 4): 10 falsche Passwoerter in Folge je Konto und je Herkunft
// pausieren genau diese Herkunft fuer dieses Konto 15 Minuten. Wer von woanders falsche Passwoerter schickt, sperrt
// nur sich selbst. Der Zaehler liegt nur im Arbeitsspeicher des Prozesses: Ein Neustart leert ihn, der Befehl auf dem
// Server erreicht ihn nicht. Die Herkunft ist hier nur Schluessel und steht nie in Log, Protokoll oder Meldung; den
// Schluessel (IPv6 als /64) bildet der Aufrufer. Die Uhr wird hereingereicht.

export const OPERATOR_PASSWORD_PAUSE_THRESHOLD = 10;
export const OPERATOR_PASSWORD_PAUSE_MS = 15 * 60 * 1000;
// Feste Obergrenze zusaetzlich zum Verfall: Der gemeinsame Deckel laesst hoechstens 30 neue Eintraege je Minute zu,
// nach 15 Minuten verfallen sie; das hier liegt deutlich darueber.
const DEFAULT_MAX_ENTRIES = 1000;

interface PauseEntry {
  failures: number;
  lastFailureAt: number;
  pausedUntil: number | null;
}

export interface PasswordPauses {
  recordWrongPassword(login: string, sourceKey: string, now: Date): void;
  recordSuccess(login: string, sourceKey: string): void;
  isPaused(login: string, sourceKey: string, now: Date): boolean;
  size(): number;
}

// JSON statt eines Trennzeichens, damit kein Kontoname und keine Herkunft in die andere hinueberreicht.
const keyOf = (login: string, sourceKey: string): string => JSON.stringify([login, sourceKey]);

// Ein Eintrag gilt, solange seine Pause laeuft oder sein letzter Fehlversuch keine 15 Minuten her ist.
function expired(entry: PauseEntry, now: number): boolean {
  const until = Math.max(entry.pausedUntil ?? 0, entry.lastFailureAt + OPERATOR_PASSWORD_PAUSE_MS);
  return now >= until;
}

export function createPasswordPauses(options: { maxEntries?: number } = {}): PasswordPauses {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  // Einfuegereihenfolge der Map = zuletzt beruehrt zuletzt: Bei voller Tabelle faellt der am laengsten unberuehrte.
  const entries = new Map<string, PauseEntry>();

  function forgetExpired(now: number): void {
    for (const [key, entry] of entries) if (expired(entry, now)) entries.delete(key);
  }

  return {
    recordWrongPassword(login, sourceKey, now) {
      const at = now.getTime();
      forgetExpired(at);
      const key = keyOf(login, sourceKey);
      const entry = entries.get(key) ?? { failures: 0, lastFailureAt: at, pausedUntil: null };
      entries.delete(key);
      entry.failures += 1;
      entry.lastFailureAt = at;
      if (entry.failures >= OPERATOR_PASSWORD_PAUSE_THRESHOLD) {
        entry.pausedUntil = at + OPERATOR_PASSWORD_PAUSE_MS;
      }
      entries.set(key, entry);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next();
        if (oldest.done === true) break;
        entries.delete(oldest.value);
      }
    },
    recordSuccess(login, sourceKey) {
      entries.delete(keyOf(login, sourceKey));
    },
    isPaused(login, sourceKey, now) {
      const key = keyOf(login, sourceKey);
      const entry = entries.get(key);
      if (entry === undefined || entry.pausedUntil === null) return false;
      if (now.getTime() < entry.pausedUntil) return true;
      // Nach der Pause beginnt die Zaehlung neu.
      entries.delete(key);
      return false;
    },
    size() {
      return entries.size;
    },
  };
}
