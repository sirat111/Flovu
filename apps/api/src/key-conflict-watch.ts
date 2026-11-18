import { createTenantNotes } from './maintenance-notes.js';
import { createRejectionCounter } from './throttle.js';

// Derselbe Idempotenz-Schluessel lief im selben Augenblick in zwei Anfragen (`ConcurrentKeyUseError`). Die Route
// antwortet mit einem wiederholbaren Konflikt; die App wiederholt nach `Retry-After`. Das ist ein seltener Zufall, und
// die Wiederholung loest ihn auf, sobald die erste Anfrage durch ist. Loest ein Programmierfehler den Fall dauerhaft
// aus, wiederholte die App dagegen endlos und still. Deshalb: einmal je Restaurant und Route ins Log, und tritt der
// Konflikt fuer dasselbe Restaurant und dieselbe Route in kurzer Folge immer wieder auf, eine Meldung auf den Meldeweg.

export interface KeyConflictWatchConfig {
  // Ab dem wievielten Konflikt im Fenster gemeldet wird; gemeldet wird je Fenster einmal.
  readonly threshold: number;
  readonly windowMs: number;
  // Wie viele Paare aus Restaurant und Route sich der Zaehler merkt; das am laengsten ruhende faellt heraus.
  readonly maxKeys: number;
}

// Fuenf in einer Minute: Ein echter Zufall entsteht nur, solange die erste Anfrage noch in ihrer Transaktion steckt
// (Millisekunden), und die Wiederholung nach einer Sekunde bekommt deren Antwort. Je Handgriff sind das ein, zwei
// Konflikte; fuenf in einer Minute fuer dasselbe Restaurant und dieselbe Route heissen, dass die Wiederholung den Fall
// nicht aufloest. Die Schluessel-Obergrenze begrenzt den Speicher eines Prozesses (ADR 0035).
export const DEFAULT_KEY_CONFLICT_WATCH: KeyConflictWatchConfig = {
  threshold: 5,
  windowMs: 60_000,
  maxKeys: 10_000,
};

// Mehr Routen mit Schluessel hat ein Restaurant nicht; je Route ein Hinweis.
const ROUTES_PER_TENANT = 16;

export interface KeyConflictDecision {
  // Der erste Konflikt dieses Restaurants auf dieser Route: eine Warnzeile.
  readonly warn: boolean;
  // Der Konflikt hat im Fenster die Schwelle erreicht: eine Meldung auf den Meldeweg.
  readonly report: boolean;
}

export interface KeyConflictWatch {
  conflict(tenantId: string, route: string, now: Date): KeyConflictDecision;
  // Zahl gemerkter Paare aus Restaurant und Route im Zaehler (fuer den Nachweis der Obergrenze).
  size(): number;
}

export function createKeyConflictWatch(config: KeyConflictWatchConfig): KeyConflictWatch {
  // Die Hinweise sind je Restaurant gekappt und merken sich hoechstens 1000 Restaurants (`createTenantNotes`).
  const noteFor = createTenantNotes(ROUTES_PER_TENANT);
  const counter = createRejectionCounter({
    limit: config.threshold,
    windowMs: config.windowMs,
    maxKeys: config.maxKeys,
  });
  return {
    conflict(tenantId, route, now) {
      const warn = noteFor(tenantId, route) === 'log';
      const key = `${tenantId} ${route}`;
      // Genau der Konflikt, mit dem das Fenster die Schwelle erreicht, meldet; die folgenden im selben Fenster nicht.
      const reachedBefore = counter.blockedFor(key, now) !== undefined;
      counter.record(key, now);
      const reachedNow = counter.blockedFor(key, now) !== undefined;
      return { warn, report: reachedNow && !reachedBefore };
    },
    size: () => counter.size(),
  };
}
