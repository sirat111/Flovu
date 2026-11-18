import { useEffect, useRef, useState } from 'react';
import type { OwnerOffersApi } from '../api/owner-offers';
import { useWorkHold } from '../pwa/work-holds';
import { knownLabelFinder, labelFinder } from './offer-sheet-controls';
import type { RequestFocus } from './offers-page-hooks';
import { useOfferActions } from './use-offer-actions';
import { useOfferMenu, type OfferMenuApi } from './use-offer-menu';
import type { Wait } from './use-offer-send';
import { useOfferSheet } from './use-offer-sheet';
import type { ReloadOutcome } from './use-offers-load';

// Anlegen, Ändern und Entfernen auf der Seite „Angebote“: die Karte für die Auswahl, das offene Blatt, Speichern und
// Entfernen und der Hinweis oben, wenn ein Angebot beim Speichern nicht mehr da war.

export function useOfferEditing({
  api,
  menuApi,
  wait,
  reload,
  announce,
  requestFocus,
  onSessionExpired,
  clearFailure,
  onClosed,
  isToggling,
}: {
  readonly api: OwnerOffersApi;
  readonly menuApi: OfferMenuApi;
  readonly wait: Wait;
  readonly reload: () => Promise<ReloadOutcome>;
  readonly announce: (text: string, toast?: boolean) => void;
  readonly requestFocus: RequestFocus;
  readonly onSessionExpired: () => void;
  // Ein neues Blatt ist eine neue Handlung: der Hinweis vom letzten Schalten verschwindet.
  readonly clearFailure: () => void;
  // Das Blatt ist zu.
  readonly onClosed: () => void;
  readonly isToggling: () => boolean;
}) {
  const { menuState, loadMenu } = useOfferMenu(menuApi, onSessionExpired);
  const [pageNote, setPageNote] = useState<string | null>(null);
  // Die Sperre kennt erst `useOfferActions`; das Blatt fragt sie erst beim Tipp ab.
  const lockRef = useRef<() => string | null>(() => null);
  // Ebenso der Schlüssel fürs Ändern: Er gilt nur, solange sein Blatt offen ist.
  const releaseRef = useRef<() => void>(() => undefined);
  const sheets = useOfferSheet({
    requestFocus,
    loadMenu,
    onOpen: () => {
      releaseRef.current();
      setPageNote(null);
      clearFailure();
    },
    onClosed: () => {
      releaseRef.current();
      onClosed();
    },
    lockedWhy: () => lockRef.current(),
    say: announce,
  });
  // Ein offenes Blatt trägt Eingaben, die ein Neuladen der App verlöre.
  useWorkHold(sheets.sheet !== null);
  const menu = menuState.kind === 'ready' ? menuState.menu : null;
  const base = sheets.sheet?.kind === 'form' ? sheets.sheet.base : null;
  const actions = useOfferActions({
    api,
    wait,
    sheet: sheets.sheet,
    sheets,
    menu,
    loadMenu,
    labelOf: labelFinder(menu, base),
    knownLabelOf: knownLabelFinder(menu, base),
    reload,
    announce,
    requestFocus,
    onSessionExpired,
    setPageNote,
    isToggling,
  });
  const { closeLockedWhy, releaseUpdate } = actions;
  useEffect(() => {
    lockRef.current = closeLockedWhy;
    releaseRef.current = releaseUpdate;
  });
  return { menuState, loadMenu, pageNote, sheets, actions };
}
