import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerOffersResponse } from '@fluvo/schemas';
import type { OwnerOffersApi } from '../api/owner-offers';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';

// Laden der Seite „Angebote“ (`GET /offers`, die Kombis über `GET /offers/combos`): beim Öffnen, auf Wunsch und bei
// jeder Rückkehr nach online. Die Gerichte, für die ein Angebot nicht wirkt, nennt der Server mit Nummer und Namen; die
// Karte lädt die Seite nicht.

// Stand einer Liste der Seite: Tagespreise (`GET /offers`) oder Kombis (`GET /offers/combos`).
export type ListLoadState<D> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly data: D;
      readonly loadedAt: Date;
      // Zählt jedes gelungene Laden: Ein Hinweis zu einem alten Stand erkennt daran, dass der Stand inzwischen frisch ist.
      readonly version: number;
      // Das letzte Neuladen ist gescheitert: Was dasteht, ist der Stand von `loadedAt`.
      readonly reloadFailed: boolean;
    };

export type OffersLoadState = ListLoadState<OwnerOffersResponse>;

// Wie das Laden ausging, das zuletzt angestoßen wurde. `ok` bringt den neuen Stand mit, damit der Aufrufer ohne
// Umweg über das nächste Zeichnen weiß, was jetzt dasteht; `failed` nennt die Fassung, die stehen bleibt.
export type ListReloadOutcome<D> =
  | { readonly kind: 'ok'; readonly data: D }
  | { readonly kind: 'failed'; readonly shownVersion: number }
  | { readonly kind: 'session_expired' };

export type ReloadOutcome = ListReloadOutcome<OwnerOffersResponse>;

export type ListFetchResult<D> =
  | { readonly status: 'ok'; readonly data: D }
  | { readonly status: 'session_expired' }
  | { readonly status: 'failed' };

export interface OffersLoadInputs {
  readonly api: OwnerOffersApi;
  readonly connection: ConnectionStatus;
  readonly now: () => Date;
  readonly onSessionExpired: () => void;
}

export interface ListLoad<D> {
  readonly load: ListLoadState<D>;
  readonly reload: () => Promise<ListReloadOutcome<D>>;
}

export type OffersLoad = ListLoad<OwnerOffersResponse>;

export function useOffersLoad({ api, ...rest }: OffersLoadInputs): OffersLoad {
  const fetchList = useCallback(async (): Promise<ListFetchResult<OwnerOffersResponse>> => {
    const result = await api.getOffers();
    return result.status === 'ok' ? { status: 'ok', data: result.offers } : result;
  }, [api]);
  return useListLoad({ fetchList, ...rest });
}

// `fetchList` bleibt zwischen zwei Zeichnungen dieselbe Funktion (useCallback), sonst lädt die Liste bei jedem Zeichnen.
export function useListLoad<D>({
  fetchList,
  connection,
  now,
  onSessionExpired,
}: Omit<OffersLoadInputs, 'api'> & {
  readonly fetchList: () => Promise<ListFetchResult<D>>;
}): ListLoad<D> {
  const [load, setLoad] = useState<ListLoadState<D>>({ kind: 'loading' });
  const loadSeqRef = useRef(0);
  const versionRef = useRef(0);
  const latestRef = useRef<Promise<ListReloadOutcome<D>> | null>(null);
  const mountedRef = useRef(true);
  const nowRef = useRef(now);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    nowRef.current = now;
    onSessionExpiredRef.current = onSessionExpired;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const { backCount } = useOutageChanges(connection);

  // Die neueste Anfrage gewinnt, nicht die neueste Antwort: Nur ihr Ergebnis kommt auf die Seite. Eine überholte
  // Antwort wird verworfen, auch ein Erfolg — scheitert die neueste, bleibt der ältere Stand stehen und ist als veraltet
  // gekennzeichnet. Wer auf eine überholte Anfrage wartet, bekommt den Ausgang der neuesten — sonst gäbe ein Schalten
  // seinen Knopf frei, bevor der Stand da ist.
  const reload = useCallback((): Promise<ListReloadOutcome<D>> => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const run = (async (): Promise<ListReloadOutcome<D>> => {
      const result = await fetchList();
      if (seq !== loadSeqRef.current) {
        return (await latestRef.current) ?? { kind: 'failed', shownVersion: versionRef.current };
      }
      if (result.status === 'ok') {
        versionRef.current += 1;
        const version = versionRef.current;
        if (mountedRef.current) {
          setLoad({
            kind: 'ready',
            data: result.data,
            loadedAt: nowRef.current(),
            version,
            reloadFailed: false,
          });
        }
        return { kind: 'ok', data: result.data };
      }
      if (result.status === 'session_expired') {
        if (mountedRef.current) onSessionExpiredRef.current();
        return { kind: 'session_expired' };
      }
      if (mountedRef.current) {
        setLoad((current) =>
          current.kind === 'ready' ? { ...current, reloadFailed: true } : { kind: 'failed' },
        );
      }
      return { kind: 'failed', shownVersion: versionRef.current };
    })();
    latestRef.current = run;
    return run;
  }, [fetchList]);

  // Beim Öffnen und bei jeder Rückkehr nach online: Der Stand kann veraltet sein.
  useEffect(() => {
    void reload();
  }, [backCount, reload]);

  return { load, reload };
}
