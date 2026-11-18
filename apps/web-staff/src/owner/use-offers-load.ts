import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerOffersResponse } from '@fluvo/schemas';
import type { OwnerOffersApi } from '../api/owner-offers';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';

// Laden der Seite „Angebote“ (`GET /offers`): beim Öffnen, auf Wunsch und bei jeder Rückkehr nach online. Die Gerichte,
// für die ein Angebot nicht wirkt, nennt der Server mit Nummer und Namen; die Karte lädt die Seite nicht.

export type OffersLoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly data: OwnerOffersResponse;
      readonly loadedAt: Date;
      // Zählt jedes gelungene Laden: Ein Hinweis zu einem alten Stand erkennt daran, dass der Stand inzwischen frisch ist.
      readonly version: number;
      // Das letzte Neuladen ist gescheitert: Was dasteht, ist der Stand von `loadedAt`.
      readonly reloadFailed: boolean;
    };

// Wie das Laden ausging, das zuletzt angestoßen wurde. `ok` bringt den neuen Stand mit, damit der Aufrufer ohne
// Umweg über das nächste Zeichnen weiß, was jetzt dasteht; `failed` nennt die Fassung, die stehen bleibt.
export type ReloadOutcome =
  | { readonly kind: 'ok'; readonly data: OwnerOffersResponse }
  | { readonly kind: 'failed'; readonly shownVersion: number }
  | { readonly kind: 'session_expired' };

export interface OffersLoadInputs {
  readonly api: OwnerOffersApi;
  readonly connection: ConnectionStatus;
  readonly now: () => Date;
  readonly onSessionExpired: () => void;
}

export interface OffersLoad {
  readonly load: OffersLoadState;
  readonly reload: () => Promise<ReloadOutcome>;
}

export function useOffersLoad({
  api,
  connection,
  now,
  onSessionExpired,
}: OffersLoadInputs): OffersLoad {
  const [load, setLoad] = useState<OffersLoadState>({ kind: 'loading' });
  const loadSeqRef = useRef(0);
  const versionRef = useRef(0);
  const latestRef = useRef<Promise<ReloadOutcome> | null>(null);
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
  const reload = useCallback((): Promise<ReloadOutcome> => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const run = (async (): Promise<ReloadOutcome> => {
      const result = await api.getOffers();
      if (seq !== loadSeqRef.current) {
        return (await latestRef.current) ?? { kind: 'failed', shownVersion: versionRef.current };
      }
      if (result.status === 'ok') {
        versionRef.current += 1;
        const version = versionRef.current;
        if (mountedRef.current) {
          setLoad({
            kind: 'ready',
            data: result.offers,
            loadedAt: nowRef.current(),
            version,
            reloadFailed: false,
          });
        }
        return { kind: 'ok', data: result.offers };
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
  }, [api]);

  // Beim Öffnen und bei jeder Rückkehr nach online: Der Stand kann veraltet sein.
  useEffect(() => {
    void reload();
  }, [backCount, reload]);

  return { load, reload };
}
