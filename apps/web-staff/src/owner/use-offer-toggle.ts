import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerOffer } from '@fluvo/schemas';
import type { OwnerOffersApi } from '../api/owner-offers';
import { useWorkHold } from '../pwa/work-holds';
import { resultOf, type AfterReload } from './offer-toggle-text';
import type { ReloadOutcome } from './use-offers-load';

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

function afterReload(reloaded: ReloadOutcome, offerId: string): AfterReload {
  if (reloaded.kind !== 'ok') return 'stale';
  return reloaded.data.offers.some((offer) => offer.id === offerId) ? 'fresh' : 'gone';
}

export function useOfferToggle({
  api,
  reload,
  announce,
  onSessionExpired,
  requestFocus,
}: {
  readonly api: OwnerOffersApi;
  readonly reload: () => Promise<ReloadOutcome>;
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

  const finish = async (offer: OwnerOffer, active: boolean) => {
    const outcome = await api.setActive(offer.id, active);
    if (!mountedRef.current) return;
    // Kein Neuladen: Es fände dieselbe abgelaufene Sitzung und meldete sie ein zweites Mal ab.
    if (outcome.status === 'session_expired') {
      onSessionExpired();
      return;
    }
    const reloaded = await reload();
    if (!mountedRef.current || reloaded.kind === 'session_expired') return;
    const result = resultOf(offer, active, outcome, afterReload(reloaded, offer.id));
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
    if (result.focus !== undefined) requestFocus(result.focus);
    announce(result.text, result.at === null);
  };

  const toggle = async (offer: OwnerOffer) => {
    if (sendingRef.current) {
      announce(BUSY_WHY);
      return;
    }
    sendingRef.current = true;
    setBusyId(offer.id);
    setFailure(null);
    try {
      await finish(offer, !offer.active);
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setBusyId(null);
    }
  };

  const clearFailure = useCallback(() => setFailure(null), []);
  return { busyId, failure, toggle, clearFailure };
}
