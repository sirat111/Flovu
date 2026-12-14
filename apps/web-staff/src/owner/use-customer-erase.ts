import { useRef, useState } from 'react';
import type { EraseCustomerDataBody } from '@fluvo/schemas';
import type { EraseOutcome, OwnerCustomerDataApi } from '../api/owner-customer-data';
import type { Found } from './CustomerDataPanels';
import { keptText } from './customer-data-text';
import { RESULT_KEY, type useCustomerSearch } from './use-customer-search';

// Löschen auf der Seite „Kundendaten“: eine Löschung zur Zeit, danach zeigt die Seite, was der Server sagt. Gelöscht
// wird genau das Gefundene: alles zur gespeicherten Rufnummer, nur der Kundeneintrag, oder die Kundendaten der einen
// Bestellung.

type Search = ReturnType<typeof useCustomerSearch>;

export function eraseAllBody(found: Found): EraseCustomerDataBody {
  return found.byPhone || found.firstOrder === undefined
    ? { scope: 'all_by_phone', phone: found.label }
    : { scope: 'order', order_id: found.firstOrder.order_id };
}

export function useCustomerErase({
  api,
  search,
  found,
  onSessionExpired,
  onSheetDone,
  say,
}: {
  readonly api: OwnerCustomerDataApi;
  readonly search: Search;
  readonly found: Found | null;
  readonly onSessionExpired: () => void;
  // Schließt das Blatt; mit Fokusziel, sonst zurück zum Knopf, der es geöffnet hat.
  readonly onSheetDone: (focus?: string) => void;
  readonly say: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);

  // `null`: Es läuft schon eine.
  const run = async (body: EraseCustomerDataBody): Promise<EraseOutcome | null> => {
    if (sendingRef.current) return null;
    sendingRef.current = true;
    setBusy(true);
    let outcome: EraseOutcome;
    try {
      outcome = await api.erase(body);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
    if (outcome.status === 'session_expired') onSessionExpired();
    return outcome;
  };

  const eraseAll = async (): Promise<EraseOutcome | null> => {
    if (found === null) return null;
    const outcome = await run(eraseAllBody(found));
    if (outcome?.status === 'ok') {
      onSheetDone(RESULT_KEY);
      search.markErased({
        byPhone: found.byPhone,
        customerEntries: outcome.customerEntries,
        orders: outcome.orders,
        callbackTickets: outcome.callbackTickets,
      });
    } else if (outcome?.status === 'not_found') {
      onSheetDone(RESULT_KEY);
      say('Dazu ist nichts mehr gespeichert. Die Suche ist neu geladen.');
      void search.runSearch(found.lookup);
    }
    return outcome;
  };

  const eraseEntry = async (): Promise<EraseOutcome | null> => {
    if (found === null) return null;
    const outcome = await run({ scope: 'customer_entry', phone: found.label });
    if (outcome?.status === 'ok' || outcome?.status === 'not_found') {
      search.dropEntry({ kind: 'done', lookup: found.lookup, report: found.report });
      onSheetDone(RESULT_KEY);
      say(
        outcome.status === 'ok'
          ? ['Kundeneintrag gelöscht.', keptText(found.report) ?? ''].join(' ').trim()
          : 'Der Kundeneintrag war schon gelöscht.',
      );
    }
    return outcome;
  };

  return { busy, eraseAll, eraseEntry };
}
