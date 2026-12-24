import type { ErrorSource } from '@fluvo/schemas';

// Deckel der Nachrichten an den Waechter (ADR 0060 Abschnitt 5): je Zeitfenster und Quelle getrennt, Meldungen
// von Geraeten zusaetzlich je Tenant. So verdraengt ein Geraet mit wenigen gefaelschten Meldungen nie eine
// Servermeldung. Was ein Deckel zurueckhaelt, wird gezaehlt und beim Wechsel des Fensters einmal genannt.

export interface CapLimits {
  readonly capWindowMs: number;
  readonly capPerSource: number;
  readonly capPerTenant: number;
  readonly maxTenants: number;
}

export interface WithheldSummary {
  readonly startedAt: number;
  readonly endedAt: number;
  readonly server: number;
  readonly client: number;
}

export interface CapGate {
  // Schliesst ein abgelaufenes Fenster; nennt, was es zurueckhielt, falls etwas.
  roll(t: number): WithheldSummary | null;
  // Zaehlt gegen die Deckel; `false` heisst zurueckgehalten.
  admit(source: ErrorSource, tenantId: string | undefined, t: number): boolean;
  // Zaehlt Meldungen als zurueckgehalten, ohne die Deckel zu befragen (voller Buendel-Speicher, verlorene
  // Nachricht).
  withhold(source: ErrorSource, t: number, count?: number): void;
}

interface CapWindow {
  readonly startedAt: number;
  readonly endsAt: number;
  readonly sent: Record<ErrorSource, number>;
  readonly withheld: Record<ErrorSource, number>;
  readonly tenants: Map<string, number>;
}

export function createCapGate(limits: CapLimits): CapGate {
  let current: CapWindow | null = null;

  function fresh(t: number): CapWindow {
    return {
      startedAt: t,
      endsAt: t + limits.capWindowMs,
      sent: { server: 0, client: 0 },
      withheld: { server: 0, client: 0 },
      tenants: new Map(),
    };
  }

  function windowAt(t: number): CapWindow {
    if (current === null || t >= current.endsAt) current = fresh(t);
    return current;
  }

  function admitTenant(window: CapWindow, tenantId: string | undefined): boolean {
    const key = tenantId ?? '';
    const used = window.tenants.get(key);
    // Ist der Speicher der Tenants voll, gilt ein neuer Tenant als gedeckelt (Speicher begrenzt).
    if (used === undefined && window.tenants.size >= limits.maxTenants) return false;
    if ((used ?? 0) >= limits.capPerTenant) return false;
    window.tenants.set(key, (used ?? 0) + 1);
    return true;
  }

  return {
    roll(t) {
      if (current === null || t < current.endsAt) {
        windowAt(t);
        return null;
      }
      const ended = current;
      current = fresh(t);
      const { server, client } = ended.withheld;
      return server + client === 0
        ? null
        : { startedAt: ended.startedAt, endedAt: ended.endsAt, server, client };
    },
    admit(source, tenantId, t) {
      const window = windowAt(t);
      const allowed =
        window.sent[source] < limits.capPerSource &&
        (source === 'server' || admitTenant(window, tenantId));
      if (allowed) window.sent[source] += 1;
      else window.withheld[source] += 1;
      return allowed;
    },
    withhold(source, t, count = 1) {
      windowAt(t).withheld[source] += count;
    },
  };
}
