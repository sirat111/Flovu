import { useCallback } from 'react';
import type { CallbackTicketView, DeliveryPlace } from '@fluvo/schemas';
import type { CallbackTicketsApi } from '../api/callback-tickets';
import type { NewOrderApi } from '../api/new-order';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { useOrderPages } from '../late/use-order-pages';
import { DEFAULT_ORDER_TYPE, type DraftsStore } from '../new-order/use-drafts-store';
import type { ShellLive } from '../live/use-shell-live';
import { useWriteLock } from '../operator/write-lock';
import type { ShellView } from '../view-url';
import {
  fillFromTicket,
  takenOverAgainText,
  takenOverText,
  type FilledPlace,
} from './ticket-draft';
import { useCallbackTickets } from './use-callback-tickets';
import type { OverviewCallbacks } from './use-overview-callbacks';

// Was die Hülle für die Rückruf-Zettel hält: die Liste samt „Erledigt“ (sie überdauert den Wechsel der Ansicht) und die
// Übernahme in eine Eingabe.

export interface TakeOverOptions {
  readonly openFilled: DraftsStore['openFilled'];
  // Gibt den Platz einer schon angelegten Bestellung frei und sagt welcher; `null`, wenn es keinen gibt.
  readonly makeRoom: () => string | null;
  readonly show: (view: ShellView) => void;
  // Meldung zu der Eingabe, die jetzt offen ist.
  readonly announce: (text: string, draftId: string) => void;
  readonly fullText: string;
}

const PAGE_LOADING_TEXT = '„Neue Bestellung“ lädt noch. Bitte gleich noch einmal tippen.';
const PAGE_FAILED_TEXT =
  '„Neue Bestellung“ hat nicht geladen und wird neu geholt. Bitte gleich noch einmal tippen. Hilft das nicht, dieses Blatt schließen und „Neue Bestellung“ öffnen.';

// „In Annahme übernehmen“. Ist das Tablet voll, bleibt die Übersicht stehen, und das Blatt nennt den Grund. Die Meldung
// auf `/neu` sagt, was der Zettel nicht weiß. Übernommen wird erst, wenn die Seite der Eingabe da ist: Eine Eingabe, die
// niemand sehen kann, hielte sonst die neue Fassung auf, die sie brächte.
export function useTakeOver({
  openFilled,
  makeRoom,
  show,
  announce,
  fullText,
}: TakeOverOptions): OverviewCallbacks['onTakeOver'] {
  const canResolve = useWriteLock() === null;
  const { state: page, load } = useOrderPages();
  return useCallback(
    (ticket: CallbackTicketView, places: readonly DeliveryPlace[] | null): string | null => {
      if (page.kind !== 'ready') {
        load();
        return page.kind === 'failed' ? PAGE_FAILED_TEXT : PAGE_LOADING_TEXT;
      }
      let place: FilledPlace = 'none';
      const fill = () =>
        openFilled(ticket.ticket_id, ticket.draft?.order_type ?? DEFAULT_ORDER_TYPE, (empty) => {
          const filled = fillFromTicket(empty, ticket, places);
          place = filled.place;
          return filled.draft;
        });
      let result = fill();
      const freed = result.kind === 'full' ? makeRoom() : null;
      if (freed !== null) result = fill();
      if (result.kind === 'full') return fullText;
      show('new');
      const taken =
        result.kind === 'resumed'
          ? takenOverAgainText(ticket)
          : takenOverText(ticket, place, canResolve);
      announce(freed === null ? taken : `${freed} ${taken}`, result.draftId);
      return null;
    },
    [openFilled, makeRoom, show, announce, fullText, canResolve, page.kind, load],
  );
}

export function useShellCallbacks(
  api: CallbackTicketsApi | undefined,
  {
    ordering,
    connection,
    view,
    live,
    onSessionExpired,
    onTakeOver,
  }: {
    readonly ordering: NewOrderApi;
    readonly connection: ConnectionStatus;
    readonly view: ShellView;
    readonly live: Pick<ShellLive, 'state' | 'heardCallbacks'>;
    readonly onSessionExpired: () => void;
    readonly onTakeOver: OverviewCallbacks['onTakeOver'];
  },
): OverviewCallbacks {
  const tickets = useCallbackTickets(api, {
    onSessionExpired,
    offline: isOffline(connection),
    paused: view !== 'orders',
    checking: connection === 'checking',
    revision: live.state?.callbacks_revision,
    heard: live.heardCallbacks,
  });
  return { view: tickets, ordering, onTakeOver };
}
