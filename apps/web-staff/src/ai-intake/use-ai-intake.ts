import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { AiIntakeState } from '@fluvo/schemas';
import type { AiIntakeApi, SetAiIntakeOutcome } from '../api/ai-intake';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useOutageChanges } from '../connectivity/page-reload';
import { useWriteLock } from '../operator/write-lock';
import { useWorkHold } from '../pwa/work-holds';
import { aiIntakeText } from './ai-intake-text';

// Schalter der KI-Annahme für Inhaber und Annahme (FA-13): der Stand des Servers und das Umschalten. Angezeigt wird nur,
// was der Server sagt: Nach dem Umschalten liest der Baustein den Stand neu, statt ihn anzunehmen. Ohne Antwort steht
// eine Meldung da, nie ein erfundener Zustand. Gelesen wird beim Öffnen, bei Rückkehr in den Tab, nach Rückkehr der
// Verbindung und wenn sich `refreshKey` ändert (etwa die aufgefrischte Sitzung im Takt). Eine Änderung zur Zeit; ohne
// Verbindung und beim Tipp auf die schon gewählte Wahl wird nichts gesendet. Die Uhr ist die des Servers aus der
// Antwort: Zu ihr gilt der Zustand, nach ihr heißen Stand und „heute/morgen“, nicht nach der Uhr des Geräts. Nach dem
// Aushängen ändert ein spätes Lesen oder Umschalten nichts mehr und meldet nichts. Im Betreiber-Zugriff (ADR 0075) wird nur
// gelesen: Beide Wahlen nennen die Sperre als Grund, ein Tipp sagt ihn und schickt nichts.

export type AiIntakeLoad =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly state: AiIntakeState;
      // Uhr des Servers, zu der `state` gilt.
      readonly loadedAt: Date;
      // Das letzte Lesen ist gescheitert; der Stand ist der von `loadedAt`.
      readonly reloadFailed: boolean;
    };

export interface AiIntakeSaid {
  readonly id: number;
  readonly text: string;
  readonly problem: boolean;
}

export interface AiIntake {
  readonly load: AiIntakeLoad;
  readonly busy: boolean;
  // Wohin gerade umgeschaltet wird; `null`: es wird nicht umgeschaltet.
  readonly switching: boolean | null;
  // Warum Einschalten („on“) bzw. Ausschalten („off“) gerade nicht geht; `null`: es geht. Ausschalten ist der
  // Notausschalter und geht auch ohne gelesenen Stand: Ein „Aus“ auf eine schon ausgeschaltete KI ändert nichts.
  readonly why: { readonly on: string | null; readonly off: string | null };
  readonly said: AiIntakeSaid | null;
  reload(): void;
  switchTo(enabled: boolean): void;
  // Nimmt die Meldung weg, etwa beim Zuklappen der Wahl.
  dismiss(): void;
}

export const OFFLINE_WHY = 'Keine Verbindung: Umschalten geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Umschalten geht erst wieder, wenn der Server antwortet.';
const BUSY_WHY = 'Wird gerade umgeschaltet.';
const NOT_LOADED_WHY = 'Der Stand der KI ist noch nicht geladen.';

function refusalText(outcome: SetAiIntakeOutcome): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Umschalten ist mit dieser Anmeldung nicht erlaubt.';
    case 'invalid':
      return 'Das ließ sich nicht umschalten.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal.`;
    default:
      return 'Keine sichere Antwort vom Server.';
  }
}

// Was das Umschalten gesagt hat und noch auf einen gelesenen Stand wartet, um gemeldet zu werden.
type Awaiting = 'changed' | 'unchanged' | 'unclear';

function sameState(a: AiIntakeState, b: AiIntakeState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function alreadyText(enabled: boolean): string {
  return enabled ? 'KI ist schon an.' : 'KI ist schon aus.';
}

export function useAiIntake({
  api,
  connection,
  timezone,
  refreshKey = '',
  onSessionExpired,
}: {
  // Ohne Zugang liest und schaltet der Baustein nichts.
  readonly api: AiIntakeApi | undefined;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  readonly refreshKey?: string;
  readonly onSessionExpired: () => void;
}): AiIntake {
  const [load, setLoad] = useState<AiIntakeLoad>({ kind: 'loading' });
  const [switching, setSwitching] = useState<boolean | null>(null);
  const busy = switching !== null;
  const [said, setSaid] = useState<AiIntakeSaid | null>(null);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);
  const loadSeqRef = useRef(0);
  const loadRef = useRef<AiIntakeLoad>(load);
  // Die Antwort auf das Umschalten gehört zum nächsten Stand, der ankommt, gleich von welchem Lesen: Ein überholtes
  // Neu-Lesen darf sie nicht verschlucken.
  const awaitingRef = useRef<Awaiting | null>(null);
  const mountedRef = useRef(false);
  const onSessionExpiredRef = useRef(onSessionExpired);
  const timezoneRef = useRef(timezone);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
    timezoneRef.current = timezone;
    loadRef.current = load;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Ein noch laufendes Lesen ist damit überholt.
      loadSeqRef.current += 1;
    };
  }, []);
  const { backCount } = useOutageChanges(connection);
  const writeLock = useWriteLock();
  useWorkHold(busy);

  const say = useCallback((text: string, problem: boolean) => {
    setSaid((current) => ({ id: (current?.id ?? 0) + 1, text, problem }));
  }, []);

  // Der neueste Abruf gewinnt, ein überholter ändert nichts. Ein Fehler lässt einen schon geladenen Stand stehen und
  // kennzeichnet ihn als nicht frisch, außer es wurde eben umgeschaltet: Dann wäre der alte falsch.
  const read = useCallback(async (): Promise<void> => {
    if (api === undefined) return;
    loadSeqRef.current += 1;
    const seq = loadSeqRef.current;
    const outcome = await api.read();
    if (!mountedRef.current || seq !== loadSeqRef.current) return;
    const awaiting = awaitingRef.current;
    awaitingRef.current = null;
    if (outcome.status === 'ok') {
      const before = loadRef.current;
      const next: AiIntakeLoad = {
        kind: 'ready',
        state: outcome.state,
        loadedAt: outcome.serverTime,
        reloadFailed: false,
      };
      loadRef.current = next;
      setLoad(next);
      if (awaiting !== null) {
        const title = aiIntakeText(
          outcome.state,
          timezoneRef.current,
          outcome.serverTime.getTime(),
        ).title;
        if (awaiting === 'unclear') {
          say('Keine sichere Antwort vom Server. Angezeigt ist der Stand des Servers.', true);
        } else {
          say(`${awaiting === 'changed' ? 'Umgeschaltet' : 'Unverändert'}: ${title}.`, false);
        }
      } else if (before.kind !== 'ready' || !sameState(before.state, outcome.state)) {
        // Eine Meldung zum alten Stand passt nicht mehr.
        setSaid(null);
      }
      return;
    }
    if (outcome.status === 'session_expired') {
      onSessionExpiredRef.current();
      return;
    }
    if (awaiting === 'changed') {
      setLoad({ kind: 'failed' });
      say('Umgeschaltet. Der neue Stand lädt gerade nicht.', true);
      return;
    }
    setLoad((current) =>
      current.kind === 'ready' ? { ...current, reloadFailed: true } : { kind: 'failed' },
    );
    if (awaiting === 'unchanged') say('Unverändert. Der Stand lädt gerade nicht neu.', true);
    if (awaiting === 'unclear')
      say('Keine Antwort vom Server. Ob umgeschaltet wurde, ist unklar.', true);
  }, [api, say]);

  const reload = useCallback(() => {
    void read();
  }, [read]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Der Stand kommt erst nach der Antwort des Servers (`await`), nie im selben Durchlauf; kein Kreislauf.
    void read();
  }, [read, backCount, refreshKey]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void read();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [read]);

  const blocked =
    connection === 'offline' ? OFFLINE_WHY : connection === 'degraded' ? DEGRADED_WHY : null;
  const whyOff = writeLock ?? blocked ?? (busy ? BUSY_WHY : null);
  const why = { on: whyOff ?? (load.kind === 'ready' ? null : NOT_LOADED_WHY), off: whyOff };

  const send = async (enabled: boolean) => {
    if (api === undefined) return;
    sendingRef.current = true;
    setSwitching(enabled);
    try {
      const outcome = await api.set(enabled);
      if (!mountedRef.current) return;
      if (outcome.status === 'session_expired') {
        onSessionExpiredRef.current();
        return;
      }
      if (outcome.status === 'ok' || outcome.status === 'unclear') {
        // Was angekommen ist, sagt nur ein neues Lesen.
        if (outcome.status === 'ok')
          awaitingRef.current = outcome.changed ? 'changed' : 'unchanged';
        else awaitingRef.current = 'unclear';
        await read();
        return;
      }
      say(refusalText(outcome), true);
    } finally {
      if (mountedRef.current) {
        sendingRef.current = false;
        setSwitching(null);
      }
    }
  };

  const switchTo = (enabled: boolean) => {
    const reason = sendingRef.current ? BUSY_WHY : enabled ? why.on : why.off;
    if (reason !== null) {
      say(reason, false);
      return;
    }
    if (load.kind === 'ready' && load.state.switched_on === enabled) {
      say(alreadyText(enabled), false);
      return;
    }
    void send(enabled);
  };

  const dismiss = useCallback(() => setSaid(null), []);

  return { load, busy, switching, why, said, reload, switchTo, dismiss };
}

// „Erneut versuchen“: Kommt der Stand, verschwindet der Knopf mit dem Fokus. Der Fokus geht dann auf ein bleibendes
// Ziel, statt im Nichts zu landen; scheitert es wieder, bleibt er auf dem Knopf. Das gilt nur für das Lesen, das auf
// den Tipp folgt: Jedes Lese-Ende setzt einen neuen Stand und vergisst den Tipp, ein späteres Lesen setzt den Fokus
// nicht um.
export function useRetry(intake: AiIntake, target: RefObject<HTMLElement | null>): () => void {
  const retriedRef = useRef(false);
  const { load } = intake;
  useEffect(() => {
    if (!retriedRef.current) return;
    retriedRef.current = false;
    if (load.kind === 'failed') return;
    if (document.activeElement === null || document.activeElement === document.body) {
      target.current?.focus();
    }
  }, [load, target]);
  const { reload } = intake;
  return useCallback(() => {
    retriedRef.current = true;
    reload();
  }, [reload]);
}
