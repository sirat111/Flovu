import type { IncompleteSourceName } from '@fluvo/schemas';

// Eine nicht lesbare Quelle der unvollständigen Bestellungen (ADR 0041, Ergänzung 2026-11-10) ist ein Fehler: Der
// Inhaber sieht dann nicht alles. Ins Log kommen die Quelle und der Fehler über den Serializer (nur Typ, Code und
// Programmstellen, nie die Meldung mit Werten). Einmal je Tenant, Quelle und Ursache und Prozess, sonst stünde ein
// dauerhafter Fehler bei jedem Abruf der Übersicht im Log.

interface ErrorLog {
  error(fields: Readonly<Record<string, unknown>>, message: string): void;
}

function causeOf(error: unknown): string {
  if (typeof error !== 'object' || error === null) return typeof error;
  const code: unknown = Reflect.get(error, 'code');
  if (typeof code === 'string') return `code:${code}`;
  const name: unknown = Reflect.get(error, 'name');
  return typeof name === 'string' ? `type:${name}` : 'unknown';
}

export function unreadableSourceLogger(
  log: ErrorLog,
  firstTime: (key: string) => boolean,
  tenantId: string,
): (source: IncompleteSourceName, error: unknown) => void {
  return (source, error) => {
    if (!firstTime(`${tenantId}:incomplete:${source}:${causeOf(error)}`)) return;
    log.error({ err: error, source }, 'owner incomplete orders: source not readable');
  };
}
