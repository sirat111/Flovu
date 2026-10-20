// Prozesslokale In-Memory-Drossel (ADR 0036 D2). Gilt fuer genau einen Serverprozess (der Pilot laeuft
// als eine Instanz, ADR 0035) — kein Redis, keine neue Abhaengigkeit (Regel 1). Die Uhr wird je Aufruf
// hereingereicht, damit der Zustand ohne echte Wartezeiten testbar bleibt.
//
// Der Speicher ist in der Groesse begrenzt: eine Obergrenze an Schluesseln mit Verdraengung (der am
// laengsten nicht getroffene Schluessel faellt heraus) plus ein globaler Prozess-Deckel. So loest eine
// Flut unbekannter Token kein unbegrenztes Wachstum aus (Speicher-Erschoepfung).

export interface ThrottleConfig {
  // Erlaubte Treffer je Schluessel innerhalb eines Fensters.
  readonly limit: number;
  // Fensterlaenge in Millisekunden.
  readonly windowMs: number;
  // Obergrenze gespeicherter Schluessel; darueber wird der aelteste verdraengt.
  readonly maxKeys: number;
  // Erlaubte Treffer ueber ALLE Schluessel innerhalb eines Fensters.
  readonly globalLimit: number;
}

// Warum ein Treffer gebremst wurde. Das Pro-Schluessel-Limit hat Vorrang in der Begruendung: ein
// gleichzeitig erreichter globaler Deckel bleibt unbenannt, solange schon der Schluessel selbst bremst.
export type ThrottleReason = 'key_limited' | 'global_limited';

export interface ThrottleDecision {
  // `false` → 429. Der Treffer wird nur gezaehlt, wenn er erlaubt ist.
  readonly allowed: boolean;
  // `null`, wenn erlaubt; sonst die Begruendung.
  readonly reason: ThrottleReason | null;
  // `true` genau beim ERSTEN globalen Deckel-Treffer je Fenster — fuer genau eine Logzeile je Fenster,
  // damit eine Flut das Log nicht flutet.
  readonly logGlobalCap: boolean;
}

export interface Throttle {
  hit(key: string, now: Date): ThrottleDecision;
  // Zahl gespeicherter Schluessel (fuer den Verdraengungs-Nachweis im Test).
  size(): number;
}

interface Window {
  count: number;
  resetAt: number;
  // Nur fuer das globale Fenster von Belang: ob die eine Deckel-Warnung dieses Fensters schon fiel.
  warnedGlobalCap: boolean;
}

export function createThrottle(config: ThrottleConfig): Throttle {
  // Map haelt die Einfuege-/Zugriffsreihenfolge: bei jedem Treffer wird der Schluessel ans Ende gesetzt,
  // sodass der aelteste (am laengsten nicht getroffene) vorne steht und zuerst verdraengt wird.
  const keys = new Map<string, Window>();
  let globalWindow: Window = { count: 0, resetAt: 0, warnedGlobalCap: false };

  function windowFor(existing: Window | undefined, t: number): Window {
    if (existing === undefined || t >= existing.resetAt) {
      return { count: 0, resetAt: t + config.windowMs, warnedGlobalCap: false };
    }
    return existing;
  }

  return {
    hit(key: string, now: Date): ThrottleDecision {
      const t = now.getTime();
      globalWindow = windowFor(globalWindow, t);
      const entry = windowFor(keys.get(key), t);

      const keyOk = entry.count < config.limit;
      const globalOk = globalWindow.count < config.globalLimit;
      const allowed = keyOk && globalOk;
      if (allowed) {
        entry.count += 1;
        globalWindow.count += 1;
      }

      // Schluessel ans Ende ruecken (juengster Zugriff) und ueberzaehlige vorne verdraengen.
      keys.delete(key);
      keys.set(key, entry);
      while (keys.size > config.maxKeys) {
        const oldest = keys.keys().next().value;
        if (oldest === undefined) break;
        keys.delete(oldest);
      }

      if (allowed) return { allowed: true, reason: null, logGlobalCap: false };
      // Bremst schon der Schluessel selbst, bleibt es dabei — der globale Deckel wird dann nicht gemeldet.
      if (!keyOk) return { allowed: false, reason: 'key_limited', logGlobalCap: false };
      const logGlobalCap = !globalWindow.warnedGlobalCap;
      globalWindow.warnedGlobalCap = true;
      return { allowed: false, reason: 'global_limited', logGlobalCap };
    },
    size(): number {
      return keys.size;
    },
  };
}
