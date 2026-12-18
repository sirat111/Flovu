// Flut-Bremse vor dem Abheben (E26, K31): wie viele Bestell-Anrufe ein Restaurant gerade fuehrt, nur im Speicher
// dieses Prozesses (Muster ADR 0036), ohne Rufnummer. Gezaehlt wird je Anruf-ID einmal; frei wird ein Platz mit dem
// Ende des Anrufs oder nach Ablauf der Frist. Die Uhr kommt herein.

export interface InboundFloodConfig {
  // Nach dieser Zeit gilt ein Anruf ohne Ende als vorbei.
  readonly ttlMs: number;
}

export interface InboundFloodGate {
  // Wie viele Bestell-Anrufe das Restaurant zu `now` fuehrt.
  active(tenantId: string, now: Date): number;
  // Pruefen und Halten in einem Schritt ohne Unterbrechung: Gibt es noch Platz (oder haelt das Restaurant diesen
  // Anruf schon), wird der Anruf gezaehlt und `true` zurueckgegeben; sonst bleibt alles und es kommt `false`. So
  // koennen zwei fast gleichzeitige Anrufe nicht beide den letzten freien Platz nehmen.
  tryHold(tenantId: string, callId: string, limit: number, now: Date): boolean;
  // Gibt den Platz des Anrufs frei; ein unbekannter Anruf aendert nichts.
  release(tenantId: string, callId: string): void;
}

export function createInboundFloodGate(config: InboundFloodConfig): InboundFloodGate {
  // Je Restaurant die gehaltenen Anrufe mit dem Zeitpunkt des Haltens, in Millisekunden. Nur im Speicher dieses
  // Prozesses; nach einem Neustart zaehlt neu (bewusst, ADR 0036).
  const byTenant = new Map<string, Map<string, number>>();

  // Alle zu `nowMs` abgelaufenen Anrufe des Restaurants entfernen; ein leer gewordenes Restaurant faellt heraus.
  function prune(tenantId: string, nowMs: number): Map<string, number> | undefined {
    const calls = byTenant.get(tenantId);
    if (calls === undefined) return undefined;
    for (const [callId, heldAt] of calls) {
      if (nowMs - heldAt >= config.ttlMs) calls.delete(callId);
    }
    if (calls.size === 0) {
      byTenant.delete(tenantId);
      return undefined;
    }
    return calls;
  }

  return {
    active(tenantId, now) {
      return prune(tenantId, now.getTime())?.size ?? 0;
    },
    tryHold(tenantId, callId, limit, now) {
      // Rein synchron, kein `await`: Zwischen Pruefung und Halten laeuft nichts anderes, also kann kein zweiter
      // Anruf denselben letzten Platz belegen.
      const calls = prune(tenantId, now.getTime());
      // Derselbe Anruf noch einmal (Wiederholung): Er haelt seinen Platz, ohne einen zweiten zu belegen.
      if (calls !== undefined && calls.has(callId)) return true;
      if ((calls?.size ?? 0) >= limit) return false;
      const target = calls ?? new Map<string, number>();
      if (calls === undefined) byTenant.set(tenantId, target);
      target.set(callId, now.getTime());
      return true;
    },
    release(tenantId, callId) {
      byTenant.get(tenantId)?.delete(callId);
    },
  };
}
