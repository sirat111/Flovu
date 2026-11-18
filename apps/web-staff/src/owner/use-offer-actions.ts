import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfferCommandOutcome, OwnerOffersApi } from '../api/owner-offers';
import { useWorkHold } from '../pwa/work-holds';
import type { PickMenu } from './offer-menu';
import { offerSaver } from './offer-saver';
import { GONE_TEXT, KEYS } from './offer-sheet-text';
import { PAGE_TITLE_KEY } from './offer-toggle-text';
import type { RequestFocus } from './offers-page-hooks';
import { BUSY_WHY } from './use-offer-toggle';
import type { ReloadOutcome } from './use-offers-load';
import { useOfferSend, type Wait } from './use-offer-send';
import type { OfferSheetState, useOfferSheet } from './use-offer-sheet';

// Speichern und Entfernen im Blatt „Angebot“: eins zur Zeit, auch gegenüber dem Schalter; danach immer neu laden (auch
// nach einem unklaren Ausgang), Rückmeldung erst mit dem neuen Stand und nur an dem Blatt, für das gesendet wurde.
// Prüfen vor dem Senden sagt nur, was fehlt; was gilt, sagt der Server. Nach dem Verlassen der Seite wird nichts mehr
// gesetzt.

export interface OfferActionInputs {
  readonly api: OwnerOffersApi;
  readonly wait: Wait;
  readonly sheet: OfferSheetState | null;
  readonly sheets: Pick<
    ReturnType<typeof useOfferSheet>,
    'drop' | 'update' | 'openToken' | 'setAskError'
  >;
  readonly menu: PickMenu | null;
  readonly loadMenu: () => Promise<PickMenu | null>;
  readonly labelOf: (itemId: string) => string;
  readonly knownLabelOf: (itemId: string) => string | null;
  readonly reload: () => Promise<ReloadOutcome>;
  readonly announce: (text: string, toast?: boolean) => void;
  readonly requestFocus: RequestFocus;
  readonly onSessionExpired: () => void;
  readonly setPageNote: (text: string | null) => void;
  // Schaltet gerade ein Angebot? Dann wartet Speichern bzw. Entfernen.
  readonly isToggling: () => boolean;
}

function removeFailText(outcome: OfferCommandOutcome, reloaded: ReloadOutcome): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal versuchen.`;
    case 'invalid':
      return 'Das ließ sich so nicht entfernen.';
    default:
      return reloaded.kind === 'ok'
        ? 'Keine sichere Antwort vom Server. Die Liste ist neu geladen — bitte prüfen, ob das Angebot noch dasteht.'
        : 'Keine sichere Antwort vom Server, und die Liste ließ sich nicht neu laden. Bitte gleich noch einmal versuchen.';
  }
}

export function useOfferActions(inputs: OfferActionInputs) {
  const { api, sheet, sheets, reload, announce, requestFocus } = inputs;
  const [busy, setBusy] = useState(false);
  const sendingRef = useRef(false);
  const mountedRef = useRef(true);
  const isTogglingRef = useRef(inputs.isToggling);
  useEffect(() => {
    isTogglingRef.current = inputs.isToggling;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useWorkHold(busy);
  const { sendKeyed, heldInput, release } = useOfferSend(inputs.wait);
  // Neben dem Schlüssel auf der Seite: Ein unklares Anlegen überlebt das Schließen des Blatts.
  const unclearCreateRef = useRef<string | null>(null);
  const isMounted = () => mountedRef.current;

  // Sperrgrund für Eingaben im Blatt: Was getippt wird, ginge in der Antwort verloren.
  const editLockedWhy = useCallback(() => (sendingRef.current ? BUSY_WHY : null), []);
  // Sperrgrund für Schließen und Wechseln: auch, solange geschaltet wird.
  const closeLockedWhy = useCallback(
    () => (sendingRef.current || isTogglingRef.current() ? BUSY_WHY : null),
    [],
  );

  const exclusive = async (run: () => Promise<void>) => {
    if (sendingRef.current || isTogglingRef.current()) {
      announce(BUSY_WHY);
      return;
    }
    sendingRef.current = true;
    setBusy(true);
    try {
      await run();
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  };

  // Erst beim Tipp gebaut: mit dem Stand dieses Zeichnens, ohne beim Zeichnen etwas zu lesen.
  const save = (why: string | null) =>
    offerSaver({
      ...inputs,
      sendKeyed,
      heldInput,
      releaseKey: release,
      unclearCreate: () => unclearCreateRef.current,
      setUnclearCreate: (input) => {
        unclearCreateRef.current = input;
      },
      exclusive,
      isMounted,
    })(why);

  const gone = async (token: number) => {
    sheets.drop(token);
    inputs.setPageNote(GONE_TEXT);
    announce(GONE_TEXT);
    await reload();
    if (mountedRef.current) requestFocus(PAGE_TITLE_KEY);
  };

  const remove = async (why: string | null) => {
    if (sheet === null) return;
    const offerId = sheet.kind === 'form' ? sheet.base?.id : sheet.offerId;
    if (offerId === undefined) return;
    if (why !== null) {
      announce(why);
      return;
    }
    const { token } = sheet;
    const name = sheet.kind === 'form' ? (sheet.base?.name ?? null) : null;
    await exclusive(async () => {
      const outcome = await api.archive(offerId);
      if (!mountedRef.current) return;
      if (outcome.status === 'session_expired') {
        inputs.onSessionExpired();
        return;
      }
      if (outcome.status === 'not_found') {
        await gone(token);
        return;
      }
      if (outcome.status === 'ok') {
        // Ein noch gehaltener Schlüssel gehört womöglich zum eben entfernten Angebot: Eine Wiederholung darunter meldete
        // „angelegt“, ohne etwas anzulegen. Die Warnung nach einem unklaren Anlegen bleibt.
        release('create');
        release('update');
        sheets.drop(token);
        announce(
          name === null
            ? 'Das nicht lesbare Angebot ist entfernt.'
            : `${name} entfernt. Gilt ab der nächsten Bestellung nicht mehr.`,
          true,
        );
        await reload();
        if (mountedRef.current) requestFocus(KEYS.newOffer);
        return;
      }
      const reloaded = await reload();
      if (!mountedRef.current) return;
      sheets.setAskError(token, removeFailText(outcome, reloaded));
      requestFocus(KEYS.formError);
    });
  };

  const releaseUpdate = () => release('update');

  return { busy, save, remove, editLockedWhy, closeLockedWhy, releaseUpdate };
}
