import { useMemo } from 'react';
import type { NewOrderApi } from '../api/new-order';
import { useOrderPreview, type OrderPreview } from '../new-order/use-order-preview';
import { amendPreviewContextOf, isTicketLocked, type AmendTicket } from './amend-ticket';

// Vorschau zum Zettel einer Änderung: dieselbe wie auf „Neue Bestellung“, nur sagt der Body dem Server zusätzlich,
// welche Positionen unberührt sind (ADR 0022). Er rechnet sie aus der eingefrorenen Zeile der Bestellung statt aus
// der Karte, genau wie beim Speichern; ein Gericht, das inzwischen aus ist, sperrt so nur noch neue und geänderte
// Positionen. Ändert sich nur, was übernommen ist (etwa eine Notiz an einem Teil einer übernommenen Kombi), wird
// ebenso neu gefragt. `sumKey`: Stand von Zettel und Übernahme zusammen, damit auch eine solche neue Summe angesagt
// wird; eine Kombi-Wahl prüft weiter gegen `versionKey`. Beträge kommen weiter nur vom Server (Regel 5). Am
// gesperrten Zettel ruht die Vorschau: Mit der gespeicherten Änderung gilt die Fassung nicht mehr, auf der er beruht.
export function useAmendPreview(
  api: NewOrderApi,
  ticket: AmendTicket,
  onSessionExpired: () => void,
  delayMs: number | undefined,
  offline: boolean,
): OrderPreview & { readonly sumKey: string } {
  const context = amendPreviewContextOf(ticket);
  const contextKey = context === null ? '' : JSON.stringify(context);
  const amendApi = useMemo<NewOrderApi>(
    () =>
      context === null
        ? api
        : { ...api, previewOrder: (body) => api.previewOrder({ ...body, amend: context }) },
    // `context` gehört zu `contextKey`: gleicher Schlüssel, gleicher Inhalt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, contextKey],
  );
  const preview = useOrderPreview(
    amendApi,
    ticket.draft,
    onSessionExpired,
    delayMs,
    undefined,
    undefined,
    offline,
    contextKey,
    isTicketLocked(ticket),
  );
  return { ...preview, sumKey: `${preview.versionKey}|${contextKey}` };
}
