import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { TodaySheetApi } from '../api/orders';
import { toLoadFailure } from './load-failure';
import { detailReducer, historyReducer } from './sheet-state';

// Detail und Verlauf des Blatts auf „Heute“, getrennt geladen beim Öffnen und auf Abruf. Jeder neue Abruf überholt den
// vorigen, nach dem Abbau zählt keine Antwort mehr. Eine abgelaufene Sitzung geht an `reportExpired`, das sie nur einmal
// nach oben gibt.

export function useSheetLoads(api: TodaySheetApi, orderId: string, reportExpired: () => void) {
  const [detail, dispatchDetail] = useReducer(detailReducer, { kind: 'loading' });
  const [history, dispatchHistory] = useReducer(historyReducer, { kind: 'loading' });
  // Abbau oder neuer Abruf: ältere Antworten zählen nicht mehr.
  const detailRequestRef = useRef(0);
  const historyRequestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadDetail = useCallback(async () => {
    detailRequestRef.current += 1;
    const request = detailRequestRef.current;
    const current = () => mountedRef.current && request === detailRequestRef.current;
    try {
      const result = await api.getOrderDetail(orderId);
      if (!current()) return;
      if (result.status === 'ok') dispatchDetail({ type: 'loaded', order: result.order });
      else if (result.status === 'not_found') dispatchDetail({ type: 'not_found' });
      else if (result.status === 'session_expired') reportExpired();
      else dispatchDetail({ type: 'failed', failure: toLoadFailure(result.status) });
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt das Blatt nicht im Laden hängen.
      if (current()) dispatchDetail({ type: 'failed', failure: 'error' });
    }
  }, [api, orderId, reportExpired]);

  const loadHistory = useCallback(async () => {
    historyRequestRef.current += 1;
    const request = historyRequestRef.current;
    const current = () => mountedRef.current && request === historyRequestRef.current;
    try {
      const result = await api.getOrderHistory(orderId);
      if (!current()) return;
      if (result.status === 'ok') dispatchHistory({ type: 'loaded', history: result.history });
      else if (result.status === 'not_found') {
        dispatchHistory({ type: 'failed', failure: 'not_found' });
      } else if (result.status === 'session_expired') reportExpired();
      else dispatchHistory({ type: 'failed', failure: toLoadFailure(result.status) });
    } catch {
      if (current()) dispatchHistory({ type: 'failed', failure: 'error' });
    }
  }, [api, orderId, reportExpired]);

  useEffect(() => {
    void loadDetail();
    void loadHistory();
  }, [loadDetail, loadHistory]);

  const retryDetail = useCallback(() => {
    dispatchDetail({ type: 'retry' });
    void loadDetail();
  }, [loadDetail]);
  const retryHistory = useCallback(() => {
    dispatchHistory({ type: 'retry' });
    void loadHistory();
  }, [loadHistory]);
  // Still neu laden, ohne Ladehinweis: was gerade steht, bleibt bis zur Antwort stehen.
  const reloadQuietly = useCallback(() => {
    void loadDetail();
    void loadHistory();
  }, [loadDetail, loadHistory]);
  // Die Bestellung gibt es nicht mehr; ein noch laufendes Laden des Details zählt danach nicht.
  const markGone = useCallback(() => {
    detailRequestRef.current += 1;
    dispatchDetail({ type: 'not_found' });
  }, []);

  return { detail, history, retryDetail, retryHistory, reloadQuietly, markGone };
}
