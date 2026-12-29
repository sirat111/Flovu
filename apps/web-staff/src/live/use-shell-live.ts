import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { LiveState } from '@fluvo/schemas';
import type { Said } from '../SaidRegion';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import {
  BACKGROUND_POLL_MS,
  useBackgroundPoll,
  type PollAnswer,
} from '../connectivity/use-background-poll';
import { useWorkHold } from '../pwa/work-holds';
import type { ShellView } from '../view-url';
import type { LiveSetup } from './live-setup';
import { INITIAL_SIGNALS, liveReducer } from './live-signals';
import type { SoundState } from './tone-player';
import { useLiveStream } from './use-live-stream';
import { useSignOfLife } from './use-sign-of-life';
import { useSound } from './use-sound';
import { useWakeLock } from './use-wake-lock';

// Die Live-Meldung der Hülle (ADR 0076), in jeder Ansicht und auch bei verborgenem Tab. Maßgeblich ist die Abfrage des
// Stands; die offene Leitung stößt sie nur an und streckt ihren Takt. Ohne `live` ruht alles.

// Ohne stehende Leitung und nach einer gescheiterten Abfrage trägt der Takt allein; so lange wartet eine neue Bestellung
// dann höchstens.
export const LIVE_POLL_MS = 5_000;

// So lange nach der ersten gescheiterten Abfrage gilt der Stand als nicht abrufbar. Länger als ein Neustart des Servers,
// kurz genug, dass niemand sich zu lange auf das Klingeln verlässt. Dann stößt die Hülle auch die Prüfung der Verbindung
// an (`reportOutage`): Ein Tablet, an dem niemand tippt, merkt einen Ausfall sonst nie und zeigt den Weg auf Papier
// nicht. Ob wirklich auf Papier gearbeitet wird, entscheidet allein die Prüfung (ADR 0045); ein kurzer Aussetzer
// erreicht sie nicht.
export const LIVE_UNKNOWN_AFTER_MS = 20_000;

// So lange hält „1 Minute stumm“ das Klingeln auf diesem Gerät an.
export const QUIET_MS = 60_000;

export interface ShellLive {
  readonly state: LiveState | null;
  // So viele Bestellungen klingeln gerade; 0 auch, wenn der Stand nicht gilt.
  readonly ringingCount: number;
  // Seit wann der Stand trotz Verbindung nicht abrufbar ist.
  readonly unknownSince: string | null;
  readonly sound: SoundState;
  // Es klingelt gerade nicht, weil jemand „1 Minute stumm“ getippt hat.
  readonly quiet: boolean;
  readonly setQuiet: (on: boolean) => void;
  readonly quietSaid: Said | null;
  readonly ordersSaid: Said | null;
  readonly callbackSaid: Said | null;
  // Neue Rückrufe, die schon angesagt sind.
  readonly heardCallbacks: ReadonlySet<string>;
  // Sofort fragen, etwa nach einem eigenen Befehl.
  readonly refresh: () => void;
}

// Was die Übersicht von der Live-Meldung braucht.
export function orderListLiveProps(live: ShellLive) {
  return {
    ordersRevision: live.state?.orders_revision,
    onCommandDone: live.refresh,
    liveUnknown: live.unknownSince !== null,
  };
}

// Beim Eintritt in „Stand nicht abrufbar“: ein kurzer Ton, und die Prüfung der Verbindung wird angestoßen. Solange der
// Zustand anhält, folgt keine zweite Prüfung.
function useStaleSignals(stale: boolean, live: LiveSetup | undefined): void {
  const tone = live?.tone;
  const reportOutage = live?.reportOutage;
  useEffect(() => {
    if (stale) tone?.playCallback();
  }, [stale, tone]);
  useEffect(() => {
    if (stale) reportOutage?.();
  }, [stale, reportOutage]);
}

export function useShellLive(
  live: LiveSetup | undefined,
  connection: ConnectionStatus,
  view: ShellView,
  onSessionExpired: () => void,
): ShellLive {
  const offline = isOffline(connection);
  const [signals, dispatch] = useReducer(liveReducer, INITIAL_SIGNALS);
  const [seen, setSeen] = useState({ offline, view });
  if (seen.offline !== offline || seen.view !== view) {
    setSeen({ offline, view });
    if (offline && !seen.offline) dispatch({ type: 'offline' });
    if (seen.view !== view) dispatch({ type: 'view_changed' });
  }

  const ask = useMemo(
    () =>
      live === undefined
        ? undefined
        : async (): Promise<PollAnswer<LiveState>> => {
            const result = await live.api.getLiveState();
            if (result.status === 'ok') return { status: 'ok', value: result.state };
            dispatch({ type: result.status === 'session_expired' ? 'expired' : 'failed' });
            return result;
          },
    [live],
  );
  const [standing, setStanding] = useState(false);
  const { unknownSince: staleSince, refresh } = useBackgroundPoll(ask, {
    route: '/api/live/state',
    onValue: (state) => dispatch({ type: 'answered', state, away: view !== 'orders' }),
    onSessionExpired,
    offline,
    intervalMs: standing && !signals.failed ? BACKGROUND_POLL_MS : LIVE_POLL_MS,
    whileHidden: true,
    unknownAfterFailingMs: LIVE_UNKNOWN_AFTER_MS,
  });
  useLiveStream(live, !offline && !signals.expired, {
    onSignal: refresh,
    onStanding: setStanding,
  });

  const tone = live?.tone;
  const sound = useSound(tone);
  useWakeLock(live?.wakeLock);
  useSignOfLife(live, { offline, blind: staleSince !== null, onSessionExpired });

  const connected = !offline && !signals.expired;
  const valid = connected && signals.answered && staleSince === null;
  const ringingCount = valid ? (signals.state?.ringing_count ?? 0) : 0;
  const ringing = ringingCount > 0;
  const { quiet } = signals;
  const loud = ringing && !quiet;
  useEffect(() => (loud ? tone?.ring() : undefined), [loud, tone]);
  useEffect(() => {
    if (!quiet) return undefined;
    const timer = setTimeout(() => dispatch({ type: 'quiet_over' }), QUIET_MS);
    return () => clearTimeout(timer);
  }, [quiet]);
  const setQuiet = useCallback((on: boolean) => dispatch({ type: 'quiet', on }), []);
  // Ein Neuladen risse den Ton ab, und der Browser könnte ihn danach sperren.
  useWorkHold(ringing);

  const { arrivals } = signals;
  const playedRef = useRef(arrivals);
  useEffect(() => {
    if (playedRef.current === arrivals) return;
    playedRef.current = arrivals;
    tone?.playCallback();
  }, [arrivals, tone]);

  // Ein kurzer Ton beim Eintritt, damit es auch hört, wer nicht hinsieht: Ab jetzt klingelt nichts mehr von selbst.
  const unknownSince = connected && signals.failed ? staleSince : null;
  useStaleSignals(unknownSince !== null, live);

  return {
    state: signals.state,
    ringingCount,
    unknownSince,
    sound,
    quiet,
    setQuiet,
    quietSaid: signals.quietSaid,
    ordersSaid: signals.ordersSaid,
    callbackSaid: signals.callbackSaid,
    heardCallbacks: signals.heard,
    refresh,
  };
}
