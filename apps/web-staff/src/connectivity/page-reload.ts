import { useLayoutEffect, useState } from 'react';
import { isOffline, type ConnectionStatus } from './connectivity';

// Laden einer Seite in der Hülle bei wechselnder Verbindung (Übersicht, „Heute“; ADR 0013, ADR 0045).
// Drei Regeln, hier an einer Stelle:
// - Pro Tipp genau eine Ansage: wechselt die Verbindung, während ein Abruf läuft, spricht die Hülle, und
//   die Seite sagt das Scheitern nicht zusätzlich an. Dafür trägt jeder Abruf beim Auslösen einen Stempel
//   der Verbindungswechsel; beim Scheitern wird er mit dem jetzigen Stand verglichen.
// - Bei jeder Rückkehr nach online lädt die Seite einmal still neu (die Liste kann veraltet sein).
// - Scheitert das erste Laden ohne Liste: offline/gestört nur die Papier-Meldung, während der Prüfung und
//   bei der Rückkehr der Ladehinweis, online die Fehlerfläche — nie eine leere Fläche.
// Gezählt werden nur feste Zustände: „wird geprüft“ wird übersprungen, verglichen wird immer mit dem
// vorigen festen Zustand.

export interface OutageChanges {
  // Wechsel, die die Hülle ansagt (jeder neue feste Zustand).
  readonly count: number;
  // Rückkehr von offline/gestört nach online.
  readonly backCount: number;
  // Die Verbindung steht fest (nicht „wird geprüft“).
  readonly settled: boolean;
}

export interface ChangeTrack {
  readonly last: ConnectionStatus;
  readonly count: number;
  readonly backCount: number;
}

export function initialTrack(connection: ConnectionStatus): ChangeTrack {
  return { last: connection === 'checking' ? 'online' : connection, count: 0, backCount: 0 };
}

export function nextTrack(track: ChangeTrack, connection: ConnectionStatus): ChangeTrack {
  if (connection === 'checking' || connection === track.last) return track;
  return {
    last: connection,
    count: track.count + 1,
    backCount:
      connection === 'online' && isOffline(track.last) ? track.backCount + 1 : track.backCount,
  };
}

export function useOutageChanges(connection: ConnectionStatus): OutageChanges {
  const [track, setTrack] = useState(() => initialTrack(connection));
  const next = nextTrack(track, connection);
  if (next !== track) setTrack(next);
  return { count: next.count, backCount: next.backCount, settled: connection !== 'checking' };
}

// Stand der Verbindungswechsel beim Auslösen eines Abrufs.
export interface ReloadStamp {
  readonly count: number;
  readonly backCount: number;
}

export function stampOf(changes: OutageChanges): ReloadStamp {
  return { count: changes.count, backCount: changes.backCount };
}

// Darf die Seite das Scheitern dieses Abrufs selbst ansagen? Erst wenn die Verbindung feststeht, und nur
// wenn die Hülle seit dem Auslösen keinen Wechsel angesagt hat.
export function pageSpeaks(stamp: ReloadStamp, now: OutageChanges): boolean {
  return now.settled && now.count === stamp.count;
}

// Ist die Verbindung seit dem Auslösen zurückgekehrt? Dann ist ein neuer Abruf fällig.
export function returnedSince(stamp: ReloadStamp, now: OutageChanges): boolean {
  return now.backCount !== stamp.backCount;
}

// Was statt der Liste steht, wenn das erste Laden gescheitert ist.
export type FirstLoadFailureView = 'loading' | 'failure' | 'paper';

export function firstLoadFailureView(
  connection: ConnectionStatus,
  returnPending: boolean,
): FirstLoadFailureView {
  if (returnPending || connection === 'checking') return 'loading';
  return isOffline(connection) ? 'paper' : 'failure';
}

// Lädt bei einer Rückkehr nach online einmal neu, vor dem Zeichnen (kein Aufblitzen des alten Zustands).
// `stamp` ist der Stempel des jüngsten Abrufs; `reload` muss einen neuen Abruf mit neuem Stempel
// auslösen, auch wenn noch einer läuft. Liefert, ob die Rückkehr noch offen ist.
export function useReloadOnReturn(
  stamp: ReloadStamp,
  now: OutageChanges,
  reload: () => void,
): boolean {
  const pending = returnedSince(stamp, now);
  useLayoutEffect(() => {
    if (pending) reload();
  }, [pending, reload]);
  return pending;
}
