import { useCallback, useRef, useState } from 'react';
import type { OwnerCombosResponse } from '@fluvo/schemas';
import type { OwnerOffersApi } from '../api/owner-offers';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { comboToggleKey } from './combo-check';
import type { PickMenu } from './offer-menu';
import type { RequestFocus } from './offers-page-hooks';
import { useComboEditing } from './use-combo-editing';
import { useComboToppings } from './use-combo-toppings';
import type { OfferMenuState } from './use-offer-menu';
import type { Wait } from './use-offer-send';
import { shownFailure, useOfferToggle } from './use-offer-toggle';
import { useListLoad, type ListFetchResult } from './use-offers-load';
import { LOADING } from './use-offers-retry';

// Die Kombis der Seite „Angebote“ (ADR 0065, Nachtrag 2026-11-19): eigener Leseweg (`GET /offers/combos`), eigenes
// Schalten an der Karte und eigenes „Erneut versuchen“; Blatt und Beläge in `useComboSheet`. Die Kombis laden oder
// scheitern unabhängig von den Tagespreisen.

export function useComboList({
  api,
  connection,
  now,
  announce,
  requestFocus,
  onSessionExpired,
  offersToggling,
}: {
  readonly api: OwnerOffersApi;
  readonly connection: ConnectionStatus;
  readonly now: () => Date;
  readonly announce: (text: string, toast?: boolean) => void;
  readonly requestFocus: RequestFocus;
  readonly onSessionExpired: () => void;
  // Schaltet gerade ein Tagespreis?
  readonly offersToggling: () => boolean;
}) {
  const fetchList = useCallback(async (): Promise<ListFetchResult<OwnerCombosResponse>> => {
    const result = await api.getCombos();
    return result.status === 'ok' ? { status: 'ok', data: result.combos } : result;
  }, [api]);
  const { load, reload } = useListLoad({ fetchList, connection, now, onSessionExpired });
  const toggle = useOfferToggle({
    api,
    reload,
    listed: (data, offerId) => data.combos.some((combo) => combo.id === offerId),
    keyOf: comboToggleKey,
    announce,
    onSessionExpired,
    requestFocus,
  });
  const { isToggling } = toggle;
  // Tagespreise und Kombis schalten über dieselben Routen: eins zur Zeit.
  const anyToggling = useCallback(
    () => offersToggling() || isToggling(),
    [offersToggling, isToggling],
  );
  // Bleibender Hinweis über der Liste, etwa wenn eine Kombi beim Speichern nicht mehr da war.
  const [note, setNote] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);
  const retry = async () => {
    if (retryingRef.current) {
      announce(LOADING);
      return;
    }
    retryingRef.current = true;
    setRetrying(true);
    announce(LOADING);
    try {
      const outcome = await reload();
      if (outcome.kind === 'failed') announce('Die Kombis laden gerade nicht.');
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  };
  return {
    load,
    reload,
    toggle,
    anyToggling,
    note,
    setNote,
    retrying,
    retry,
    data: load.kind === 'ready' ? load.data : null,
    failure: shownFailure(toggle.failure, load.kind === 'ready' ? load.version : null),
  };
}

export type ComboListState = ReturnType<typeof useComboList>;

export function useComboSheet({
  api,
  connection,
  wait,
  list,
  menuState,
  loadMenu,
  announce,
  requestFocus,
  onSessionExpired,
  clearFailure,
  onClosed,
  isToggling,
}: {
  readonly api: OwnerOffersApi;
  readonly connection: ConnectionStatus;
  readonly wait: Wait;
  readonly list: ComboListState;
  readonly menuState: OfferMenuState;
  readonly loadMenu: () => Promise<PickMenu | null>;
  readonly announce: (text: string, toast?: boolean) => void;
  readonly requestFocus: RequestFocus;
  readonly onSessionExpired: () => void;
  // Ein neues Blatt ist eine neue Handlung: Hinweise der Tagespreise verschwinden.
  readonly clearFailure: () => void;
  readonly onClosed: () => void;
  readonly isToggling: () => boolean;
}) {
  const menu = menuState.kind === 'ready' ? menuState.menu : null;
  const toppings = useComboToppings({ api, connection, menu, onSessionExpired });
  const { clearFailure: clearComboFailure } = list.toggle;
  const { setNote } = list;
  const editing = useComboEditing({
    api,
    wait,
    menu,
    loadMenu,
    toppings,
    reload: list.reload,
    announce,
    requestFocus,
    onSessionExpired,
    onOpen: () => {
      clearComboFailure();
      clearFailure();
      setNote(null);
    },
    setPageNote: setNote,
    onClosed,
    isToggling,
  });
  return { toppings, editing };
}
