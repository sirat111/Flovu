// Bremsen vor der Betreiber-Anmeldung (ADR 0070 Punkt 3 und 4), prozesslokal nach dem Muster aus ADR 0036. Sie
// greifen vor scrypt und Datenbank; eine gebremste Anfrage bekommt 429 und schreibt keine Protokollzeile. Die Herkunft
// ist nur Schluessel im Arbeitsspeicher und steht nie in Log, Protokoll oder Meldung. Die Uhr wird hereingereicht.

// Je Herkunft (IPv4-Adresse, bei IPv6 das /64-Netz): 10 Anfragen je Minute.
export const OPERATOR_SIGN_IN_PER_SOURCE_LIMIT = 10;
// Fuer alle Quellen zusammen: 30 Fehlversuche je Minute. Erfolgreiche Anmeldungen zaehlen nicht.
export const OPERATOR_SIGN_IN_FAILURE_CAP = 30;
export const OPERATOR_SIGN_IN_WINDOW_MS = 60_000;
// Obergrenze gespeicherter Herkuenfte der Stufe je Herkunft; darueber faellt die am laengsten unberuehrte heraus.
export const OPERATOR_SIGN_IN_MAX_SOURCES = 10_000;

export interface OperatorSignInLimits {
  readonly perSourceLimit: number;
  readonly failureCap: number;
  readonly windowMs: number;
}

export const DEFAULT_OPERATOR_SIGN_IN_LIMITS: OperatorSignInLimits = {
  perSourceLimit: OPERATOR_SIGN_IN_PER_SOURCE_LIMIT,
  failureCap: OPERATOR_SIGN_IN_FAILURE_CAP,
  windowMs: OPERATOR_SIGN_IN_WINDOW_MS,
};

// Gemeinsamer Deckel: Das Fenster beginnt mit dem ersten Fehlversuch und laeuft eine Minute; ist der Deckel darin
// erreicht, bekommen alle bis zum Ende des Fensters 429.
export interface FailureCap {
  isReached(now: Date): boolean;
  // `true` genau beim Fehlversuch, mit dem der Deckel in diesem Fenster erreicht wird: fuer genau eine Meldung.
  recordFailure(now: Date): boolean;
}

export function createFailureCap(cap: number, windowMs: number): FailureCap {
  let count = 0;
  let resetAt = 0;
  return {
    isReached(now) {
      return now.getTime() < resetAt && count >= cap;
    },
    recordFailure(now) {
      const t = now.getTime();
      if (t >= resetAt) {
        count = 0;
        resetAt = t + windowMs;
      }
      count += 1;
      return count === cap;
    },
  };
}

// Hoechstens eine Passwortpruefung gleichzeitig im Prozess (ADR 0070 Punkt 3): Eine Pruefung mit den Betreiber-Kosten
// braucht rund 128 MiB, der Programm-Container hat 512 MiB, und darin laufen auch die Anmeldungen der Restaurants. Ist
// der Platz belegt, wird nicht gewartet: Die zweite Anmeldung bekommt sofort 429. Der Deckel oben begrenzt, wie oft
// das einen echten Versuch trifft.
export interface CheckSlot {
  tryTake(): boolean;
  release(): void;
}

export function createCheckSlot(): CheckSlot {
  let taken = false;
  return {
    tryTake() {
      if (taken) return false;
      taken = true;
      return true;
    },
    release() {
      taken = false;
    },
  };
}
