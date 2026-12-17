import { useLayoutEffect, type Dispatch } from 'react';
import type { SessionInfo } from '@fluvo/schemas';
import type { AuthApi } from './api/auth';
import type { Action, SignInArea, State } from './app-state';
import { sessionCheckOf, type SessionCheck } from './operator/session';

// Rückkehr an das Tablet (Fenster-Fokus, wieder sichtbar) und Takt: Sitzung erneut prüfen. Abgelaufen →
// Anmeldeseite mit Hinweis; noch gültig → Kopf und Geschäftstag aktualisieren.
// Im Betreiber-Zugriff ebenso, aber ohne Stand für den Ausfall und ohne Takt: Jede Anfrage verlängert am Server den
// Leerlauf des Zugriffs (ADR 0075), geprüft wird nur bei der Rückkehr. Ende heißt „Zugriff beendet“, sonst gelten
// Zeiten und Geschäftstag des Servers. Wechselt die Art der Sitzung, beginnt die App neu und der Start entscheidet.

export type CheckedArea = SignInArea | 'operator';

export function checkedAreaOf(state: State): CheckedArea | null {
  if (state.screen === 'shell') return 'annahme';
  if (state.screen === 'owner') return 'owner';
  if (state.screen === 'operator') return 'operator';
  return null;
}

export interface SessionCheckOptions {
  readonly area: CheckedArea | null;
  readonly api: AuthApi;
  readonly ticker: (onTick: () => void) => () => void;
  readonly dispatch: Dispatch<Action>;
  readonly dropSnapshot: () => void;
  readonly refreshSnapshot: (session: SessionInfo) => void;
  // Ohne Antwort läuft die Frist des Stands weiter.
  readonly loadSnapshot: () => void;
  // Merker des Betreiber-Zugriffs: dann heißt auch eine 401 in der Annahme „Zugriff beendet“.
  readonly staffAccessMark: boolean;
  readonly accessExpired: () => void;
  readonly onAccessCheck: (session: SessionCheck) => void;
}

export function useSessionCheck({
  area,
  api,
  ticker,
  dispatch,
  dropSnapshot,
  refreshSnapshot,
  loadSnapshot,
  staffAccessMark,
  accessExpired,
  onAccessCheck,
}: SessionCheckOptions): void {
  // Layout-Effekt: ein gewöhnlicher Effekt hängt die Zuhörer erst nach dem Zeichnen an; eine Rückkehr
  // in diesem Spalt ginge verloren und die Hülle bliebe trotz abgelaufener Sitzung stehen.
  useLayoutEffect(() => {
    if (area === null) return;
    let cancelled = false;
    const handler = () => {
      void (async () => {
        let session: SessionCheck;
        try {
          session = sessionCheckOf(await api.getSession());
        } catch {
          // Nur eine zusätzliche Prüfung: wirft sie, bleibt die Hülle, wie sie ist; die nächste
          // Rückkehr oder der nächste Abruf der Übersicht prüft erneut.
          return;
        }
        if (cancelled) return;
        if (area === 'operator') {
          onAccessCheck(session);
          return;
        }
        if (session.status === 'unauthenticated' && staffAccessMark) {
          accessExpired();
        } else if (session.status === 'unauthenticated') {
          dropSnapshot();
          dispatch({ type: 'to_signin', expired: true, area });
        } else if (session.status === 'operator') {
          dispatch({ type: 'restart' });
        } else if (session.status === 'ok') {
          dispatch({ type: 'session_refreshed', session: session.session });
          // Auch ohne Neuladen der Liste bleibt der Stand frisch: am ruhenden Tablet und auf „Neue Bestellung“.
          if (area === 'annahme') refreshSnapshot(session.session);
        } else {
          // Ohne Antwort läuft die Frist weiter: `load` löscht einen abgelaufenen Stand auch ohne Netz.
          loadSnapshot();
        }
      })();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'hidden') handler();
    };
    window.addEventListener('focus', handler);
    document.addEventListener('visibilitychange', onVisible);
    const stopTicker = area === 'operator' ? () => undefined : ticker(handler);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', handler);
      document.removeEventListener('visibilitychange', onVisible);
      stopTicker();
    };
  }, [
    area,
    api,
    ticker,
    dispatch,
    dropSnapshot,
    refreshSnapshot,
    loadSnapshot,
    staffAccessMark,
    accessExpired,
    onAccessCheck,
  ]);
}
