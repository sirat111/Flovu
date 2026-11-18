import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerMenuApi } from '../api/owner-menu';
import { pickMenuOf, type PickMenu } from './offer-menu';

// Lädt die Karte für das Blatt „Angebot“ über die Lesewege der Speisekarte (Karte und Pflege-Lesung), wenn ein Blatt
// aufgeht oder der Server sagt, dass sich etwas geändert hat. Die neueste gelungene Ladung gewinnt, auch wenn eine
// neuere danach scheitert; scheitert ein Neuladen, bleibt die schon geladene Karte stehen. Lädt sie nach einem
// Fehlschlag erneut, bleibt der Hinweis mit seinem Knopf stehen (`reloading`), damit der Fokus nicht verloren geht.

export type OfferMenuApi = Pick<OwnerMenuApi, 'getMenu' | 'getMaintenance'>;

export type OfferMenuState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly reloading: boolean }
  | { readonly kind: 'ready'; readonly menu: PickMenu };

export function useOfferMenu(api: OfferMenuApi, onSessionExpired: () => void) {
  const [state, setState] = useState<OfferMenuState>({ kind: 'idle' });
  const stateRef = useRef(state);
  const seqRef = useRef(0);
  // Nummer der Ladung, deren Karte dasteht: Eine ältere Antwort ersetzt sie nicht.
  const shownSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Liefert die Karte, die danach dasteht; `null`: keine.
  const load = useCallback(async (): Promise<PickMenu | null> => {
    const show = (next: OfferMenuState) => {
      stateRef.current = next;
      setState(next);
    };
    seqRef.current += 1;
    const seq = seqRef.current;
    const before = stateRef.current;
    if (before.kind !== 'ready') {
      show(before.kind === 'failed' ? { kind: 'failed', reloading: true } : { kind: 'loading' });
    }
    const [menu, maintenance] = await Promise.all([api.getMenu(), api.getMaintenance()]);
    const shown = stateRef.current;
    const current = shown.kind === 'ready' ? shown.menu : null;
    if (!mountedRef.current) return current;
    if (menu.status === 'ok' && maintenance.status === 'ok') {
      if (seq < shownSeqRef.current) return current;
      shownSeqRef.current = seq;
      const fresh = pickMenuOf(menu.menu, maintenance.maintenance, current);
      show({ kind: 'ready', menu: fresh });
      return fresh;
    }
    // Ein Fehlschlag zählt nur für die neueste Anfrage; eine ältere ist von ihr überholt.
    if (seq !== seqRef.current) return current;
    if (menu.status === 'session_expired' || maintenance.status === 'session_expired') {
      onSessionExpiredRef.current();
      return current;
    }
    if (current === null) show({ kind: 'failed', reloading: false });
    return current;
  }, [api]);

  return { menuState: state, loadMenu: load };
}
