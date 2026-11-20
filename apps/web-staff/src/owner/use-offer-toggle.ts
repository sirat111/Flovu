import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerOffersApi } from '../api/owner-offers';
import { useWorkHold } from '../pwa/work-holds';
import {
  PAGE_TITLE_KEY,
  resultOf,
  toggleKey,
  type AfterReload,
  type Toggleable,
} from './offer-toggle-text';
import type { ListReloadOutcome } from './use-offers-load';

// An und aus an der Karte: eins zur Zeit, danach immer neu laden, auch nach einem unklaren Ausgang. Der Knopf bleibt
// gesperrt, bis der neue Stand da ist; erst dann kommt die Rückmeldung. Was eine Handlung verlangt, bleibt als Hinweis
// stehen (an der Karte oder, wenn es das Angebot nicht mehr gibt, oben), bis zur nächsten Handlung.

export const BUSY_WHY = 'Wird gerade gespeichert.';

// Ein Hinweis, wie er dasteht; `offerId` leer: oben auf der Seite.
export interface ShownFailure {
  readonly offerId: string | null;
  readonly text: string;
}

// Ein bleibender Hinweis nach dem Schalten. Bezieht er sich auf einen alten Stand, gilt er nur bis zum nächsten
// gelungenen Laden; danach steht `whenFresh` da (`null`: nichts).
export interface OfferFailure extends ShownFailure {
  readonly stale: { readonly version: number; readonly whenFresh: string | null } | null;
}

// Was vom Hinweis gilt, wenn die Seite den Stand `version` zeigt.
export function shownFailure(
  failure: OfferFailure | null,
  version: number | null,
): ShownFailure | null {
  if (failure === null) return null;
  const { stale } = failure;
  if (stale === null || version === null || version <= stale.version) return failure;
  return stale.whenFresh === null ? null : { offerId: failure.offerId, text: stale.whenFresh };
}

function afterReload<D>(
  reloaded: ListReloadOutcome<D>,
  offerId: string,
  listed: (data: D, offerId: string) => boolean,
): AfterReload {
  if (reloaded.kind !== 'ok') return 'stale';
  return listed(reloaded.data, offerId) ? 'fresh' : 'gone';
}

// Wohin der Fokus nach dem Schalten geht, wenn nicht auf den Schalter an der Karte. `success`: nach Erfolg statt des
// Schalters (etwa der Schalter im Blatt). `always`: nach jedem Ausgang, solange das Angebot noch dasteht (etwa
// „Bearbeiten“, wenn das Blatt beim Schalten zugeht und sein Knopf verschwindet).
export interface ToggleFocus {
  readonly success?: string;
  readonly always?: string;
}

function focusAfter(
  resultFocus: string | undefined,
  cardKey: string,
  focus: ToggleFocus,
): string | undefined {
  if (resultFocus === PAGE_TITLE_KEY) return resultFocus;
  if (focus.always !== undefined) return focus.always;
  if (focus.success !== undefined && resultFocus === cardKey) return focus.success;
  return resultFocus;
}

// Für Tagespreise und Kombis: `reload` lädt die Liste der Art, `listed` sagt, ob das Angebot darin steht; `keyOf` ist
// der Schalter an seiner Karte.
export function useOfferToggle<D>({
  api,
  reload,
  listed,
  keyOf = toggleKey,
  announce,
  onSessionExpired,
  requestFocus,
}: {
  readonly api: OwnerOffersApi;
  readonly reload: () => Promise<ListReloadOutcome<D>>;
  readonly listed: (data: D, offerId: string) => boolean;
  readonly keyOf?: (offerId: string) => string;
  // `toast`: auch als Meldung unten zeigen (nur bei Erfolg).
  readonly announce: (text: string, toast?: boolean) => void;
  readonly onSessionExpired: () => void;
  readonly requestFocus: (key: string) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failure, setFailure] = useState<OfferFailure | null>(null);
  // Gilt sofort, noch im selben Tipp; `busyId` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  // Nach dem Verlassen der Seite wird weder neu geladen noch etwas gesetzt.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useWorkHold(busyId !== null);

  const finish = async (offer: Toggleable, active: boolean, focus: ToggleFocus) => {
    const outcome = await api.setActive(offer.id, active);
    if (!mountedRef.current) return;
    // Kein Neuladen: Es fände dieselbe abgelaufene Sitzung und meldete sie ein zweites Mal ab.
    if (outcome.status === 'session_expired') {
      onSessionExpired();
      return;
    }
    const reloaded = await reload();
    if (!mountedRef.current || reloaded.kind === 'session_expired') return;
    const result = resultOf(offer, active, outcome, afterReload(reloaded, offer.id, listed));
    setFailure(
      result.at === null
        ? null
        : {
            offerId: result.at === 'card' ? offer.id : null,
            text: result.text,
            stale:
              result.whenFresh === undefined || reloaded.kind !== 'failed'
                ? null
                : { version: reloaded.shownVersion, whenFresh: result.whenFresh },
          },
    );
    const target = focusAfter(
      result.focus === toggleKey(offer.id) ? keyOf(offer.id) : result.focus,
      keyOf(offer.id),
      focus,
    );
    if (target !== undefined) requestFocus(target);
    announce(result.text, result.at === null);
  };

  const toggle = async (offer: Toggleable, focus: ToggleFocus = {}) => {
    if (sendingRef.current) {
      announce(BUSY_WHY);
      return;
    }
    sendingRef.current = true;
    setBusyId(offer.id);
    setFailure(null);
    try {
      await finish(offer, !offer.active, focus);
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setBusyId(null);
    }
  };

  const clearFailure = useCallback(() => setFailure(null), []);
  // Gilt sofort, auch bevor `busyId` gezeichnet ist: Speichern und Entfernen im Blatt fragen hier nach.
  const isToggling = useCallback(() => sendingRef.current, []);
  return { busyId, failure, toggle, clearFailure, isToggling };
}
