import { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthApi, ListPeopleResult } from './api/auth';

// Prüft einen Geräte-Code beim Server, bevor das Tablet ihn speichert. Dafür genügt der Abruf der Personenliste: Er
// lehnt einen unbekannten oder gesperrten Code ohnehin ab. Die Liste selbst wird hier nicht gebraucht; geladen wird
// sie erst auf der Anmeldeseite. Der Code steht nur im Anfrage-Körper, nie in Adresse, Protokoll oder Meldung.

export type DeviceCodeVerdict =
  | 'valid'
  // Unbekannt, gesperrt oder in einer Form, die kein Geräte-Code hat.
  | 'rejected'
  | 'throttled'
  // Keine brauchbare Antwort (Netz, Zeitlimit, gestörter Server): Über den Code ist nichts bekannt.
  | 'unchecked';

function verdictOf(status: ListPeopleResult['status']): DeviceCodeVerdict {
  switch (status) {
    case 'ok':
      return 'valid';
    case 'device_unknown':
    case 'bad_request':
      return 'rejected';
    case 'throttled':
      return 'throttled';
    case 'network':
    case 'timeout':
    case 'error':
      return 'unchecked';
  }
}

export function useDeviceCodeCheck(api: Pick<AuthApi, 'listPeople'>) {
  const [checking, setChecking] = useState(false);
  // Sperrt schon den zweiten Tipp im selben Takt, bevor der Zustand neu zeichnet.
  const runningRef = useRef(false);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Verlässt die Person den Bildschirm vor der Antwort, zählt das Ergebnis nicht mehr.
  const check = useCallback(
    async (code: string, onVerdict: (verdict: DeviceCodeVerdict) => void) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setChecking(true);
      let verdict: DeviceCodeVerdict;
      try {
        verdict = verdictOf((await api.listPeople(code)).status);
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, ist der Code nur nicht geprüft.
        verdict = 'unchecked';
      }
      if (!mountedRef.current) return;
      runningRef.current = false;
      setChecking(false);
      onVerdict(verdict);
    },
    [api],
  );

  return { checking, check };
}
