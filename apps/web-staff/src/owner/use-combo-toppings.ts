import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfferSelection, OwnerCombo } from '@fluvo/schemas';
import type { ComboTopping, OwnerOffersApi } from '../api/owner-offers';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { outageCauseOf, type OutageCause } from '../connectivity/outage-cause';
import { useOutageChanges } from '../connectivity/page-reload';
import { categoryChoice, selectionOf, type OfferForm } from './offer-form';
import type { PickMenu } from './offer-menu';

// Die Beläge zur Auswahl je Bestandteil: die Extras der Gerichte, die er auswählt, wie der Server sie nennt. Für eine
// gespeicherte Auswahl stehen sie schon in der Liste, für eine neue fragt die Seite `POST /offers/combos/toppings` —
// erst, wenn die Auswahl vollständig ist, einmal je Auswahl und nach einer kurzen Pause, damit nicht jede Ausnahme
// einzeln fragt. Ohne Verbindung wartet sie; ein Fehlschlag gilt nur bis zur Rückkehr der Verbindung, eine Antwort nur
// für die Karte, mit der gefragt wurde. Gerechnet und verglichen wird hier nichts.

export type ToppingsState =
  | { readonly kind: 'none' }
  | { readonly kind: 'loading' }
  // Die Frage wartet auf das Ende des Ausfalls; `cause`: keine Verbindung oder Server gestört.
  | { readonly kind: 'offline'; readonly cause: OutageCause }
  // `retrying`: „Beläge erneut laden“ läuft; der Hinweis bleibt mit seinem Knopf stehen.
  | { readonly kind: 'failed'; readonly retrying: boolean }
  | { readonly kind: 'ready'; readonly toppings: readonly ComboTopping[] };

const NONE: ToppingsState = { kind: 'none' };
const WAITING: Readonly<Record<OutageCause, ToppingsState>> = {
  offline: { kind: 'offline', cause: 'offline' },
  degraded: { kind: 'offline', cause: 'degraded' },
};
const LOADING: ToppingsState = { kind: 'loading' };
export const TOPPINGS_PAUSE_MS = 400;

interface Entry {
  readonly state: ToppingsState;
  // Mit welcher Karte gefragt wurde; `null`: aus der Liste der Kombis.
  readonly menu: PickMenu | null;
  // Wie oft die Verbindung bis dahin zurückkam.
  readonly back: number;
}

// Eine vollständige Auswahl, wie sie auch die Prüfung vor dem Senden verlangt: Kategorie mit Größe, wo sie Größen hat,
// bzw. Gerichte, jedes mit „Jede Größe“ oder mindestens einer Größe. Ohne Karte ist nichts vollständig.
export function askableSelection(pick: OfferForm, menu: PickMenu | null): OfferSelection | null {
  const selection = selectionOf(pick);
  if (selection === null || menu === null) return null;
  if (selection.mode === 'items') {
    return pick.items.length === 0 || pick.items.some((item) => item.sizes?.length === 0)
      ? null
      : selection;
  }
  const category = menu.categories.find((c) => c.id === selection.category_id);
  if (category === undefined) return null;
  return category.sizes.length > 0 && categoryChoice(pick).sizeId === null ? null : selection;
}

const keyOf = (selection: OfferSelection) => JSON.stringify(selection);

export function useComboToppings({
  api,
  connection,
  menu,
  onSessionExpired,
}: {
  readonly api: OwnerOffersApi;
  readonly connection: ConnectionStatus;
  readonly menu: PickMenu | null;
  readonly onSessionExpired: () => void;
}) {
  const [known, setKnown] = useState<ReadonlyMap<string, Entry>>(new Map());
  const knownRef = useRef(known);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Je Auswahl die Nummer der neuesten Anfrage: Nur ihre Antwort wird eingetragen.
  const seqRef = useRef(new Map<string, number>());
  const onSessionExpiredRef = useRef(onSessionExpired);
  const { backCount } = useOutageChanges(connection);
  const offline = isOffline(connection);
  const cause = outageCauseOf(connection);
  useEffect(() => {
    knownRef.current = known;
    onSessionExpiredRef.current = onSessionExpired;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  // Was von einem Eintrag noch gilt; `null`: neu fragen.
  const valid = useCallback(
    (entry: Entry | undefined): ToppingsState | null => {
      if (entry === undefined || (entry.menu !== null && entry.menu !== menu)) return null;
      if (entry.state.kind === 'failed' && !entry.state.retrying && entry.back < backCount) {
        return null;
      }
      return entry.state;
    },
    [menu, backCount],
  );

  const put = (key: string, entry: Entry) => {
    const next = new Map(knownRef.current);
    next.set(key, entry);
    knownRef.current = next;
    setKnown(next);
  };

  // Die Beläge der gespeicherten Bestandteile kennt die Liste schon.
  const seed = useCallback(
    (combo: OwnerCombo, picks: readonly OfferForm[]) => {
      const next = new Map(knownRef.current);
      combo.components.forEach((component, index) => {
        const pick = picks[index];
        const selection = pick === undefined ? null : selectionOf(pick);
        if (selection === null) return;
        next.set(keyOf(selection), {
          state: { kind: 'ready', toppings: component.available_toppings },
          menu: null,
          back: backCount,
        });
      });
      knownRef.current = next;
      setKnown(next);
    },
    [backCount],
  );

  // Fragt den Server; liefert die Beläge oder `null` (gescheitert, abgemeldet oder verlassen).
  const ask = useCallback(
    async (selection: OfferSelection, retrying: boolean) => {
      const key = keyOf(selection);
      const at = { menu, back: backCount };
      const seq = (seqRef.current.get(key) ?? 0) + 1;
      seqRef.current.set(key, seq);
      put(key, { ...at, state: retrying ? { kind: 'failed', retrying: true } : LOADING });
      const result = await api.comboToppings({ selection });
      if (!mountedRef.current || seqRef.current.get(key) !== seq) return null;
      if (result.status === 'session_expired') onSessionExpiredRef.current();
      if (result.status !== 'ok') {
        put(key, { ...at, state: { kind: 'failed', retrying: false } });
        return null;
      }
      put(key, { ...at, state: { kind: 'ready', toppings: result.toppings } });
      return result.toppings;
    },
    [api, menu, backCount],
  );

  const stateOf = useCallback(
    (pick: OfferForm): ToppingsState => {
      const selection = askableSelection(pick, menu);
      if (selection === null) {
        // Bis die Karte da ist, gelten die Beläge einer gespeicherten Auswahl aus der Liste.
        const saved = menu === null ? selectionOf(pick) : null;
        const entry = saved === null ? undefined : known.get(keyOf(saved));
        return entry?.menu === null ? entry.state : NONE;
      }
      return valid(known.get(keyOf(selection))) ?? (offline ? WAITING[cause] : LOADING);
    },
    [known, menu, offline, cause, valid],
  );

  // Für die offene Auswahl, nach einer kurzen Pause; eine neuere Auswahl ersetzt die wartende.
  const want = useCallback(
    (pick: OfferForm | null) => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
      const selection = pick === null || offline ? null : askableSelection(pick, menu);
      if (selection === null || valid(knownRef.current.get(keyOf(selection))) !== null) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void ask(selection, false);
      }, TOPPINGS_PAUSE_MS);
    },
    [ask, menu, offline, valid],
  );

  const retry = useCallback(
    async (pick: OfferForm): Promise<readonly ComboTopping[] | null> => {
      const selection = askableSelection(pick, menu);
      if (selection === null || offline) return null;
      return ask(selection, true);
    },
    [ask, menu, offline],
  );

  return { stateOf, want, seed, retry };
}

export type ComboToppings = ReturnType<typeof useComboToppings>;
