import { STAFF_ACCESS_NAME_HEADER, staffAccessNameOf } from '@fluvo/schemas';

// Die Kopfzeile, mit der ein Fenster der Restaurant-App den Zugriff nennt, den es anzeigt; jede Anfrage im Zugriff
// außer der Sitzungsabfrage braucht sie (ADR 0075, Nachtrag 2026-12-25).
export function accessNameHeader(tenantId: string, startedAt: Date): Record<string, string> {
  return {
    [STAFF_ACCESS_NAME_HEADER]: staffAccessNameOf({
      tenant_id: tenantId,
      access_started_at: startedAt.toISOString(),
    }),
  };
}
