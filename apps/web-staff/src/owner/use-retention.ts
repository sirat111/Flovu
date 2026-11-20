import { useCallback, useEffect, useRef, useState } from 'react';
import type { RetentionSettings } from '@fluvo/schemas';
import type { OwnerRetentionApi, SaveRetentionOutcome } from '../api/owner-retention';

// Löschfristen der Seite „Kundendaten“: der Stand des Servers und das Speichern. Eine Änderung zur Zeit; nach einem
// unklaren Ausgang lädt der Abschnitt neu, damit er zeigt, was wirklich gilt.

export type RetentionState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly settings: RetentionSettings };

export function useRetention(api: OwnerRetentionApi, onSessionExpired: () => void) {
  const [state, setState] = useState<RetentionState>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  const loadSeqRef = useRef(0);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
  });

  // Der neueste Abruf gewinnt; ein Fehler lässt einen schon geladenen Stand stehen. Gesetzt wird erst, wenn die Antwort
  // da ist.
  const reload = useCallback(() => {
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    return api.read().then((outcome) => {
      if (seq !== loadSeqRef.current) return;
      if (outcome.status === 'ok') setState({ kind: 'ready', settings: outcome.settings });
      else if (outcome.status === 'session_expired') onSessionExpiredRef.current();
      else setState((current) => (current.kind === 'ready' ? current : { kind: 'failed' }));
    });
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // `null`: Es läuft schon eine Änderung.
  const save = async (settings: RetentionSettings): Promise<SaveRetentionOutcome | null> => {
    if (sendingRef.current) return null;
    sendingRef.current = true;
    setBusy(true);
    let outcome: SaveRetentionOutcome;
    try {
      outcome = await api.save(settings);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
    if (outcome.status === 'ok') {
      loadSeqRef.current += 1;
      setState({ kind: 'ready', settings });
    } else if (outcome.status === 'session_expired') onSessionExpiredRef.current();
    else if (outcome.status === 'unclear') void reload();
    return outcome;
  };

  return { state, busy, reload, save };
}
