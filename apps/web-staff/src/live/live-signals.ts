import type { LiveState } from '@fluvo/schemas';
import type { Said } from '../SaidRegion';

// Was die Hülle aus dem Stand des Servers ableitet: was neu ist und was dazu einmal gesagt wird. Was klingelt,
// entscheidet allein der Server (`ringing_count`).

export interface LiveSignals {
  // Die letzte Antwort; bleibt stehen, auch wenn der Server gerade nicht antwortet.
  readonly state: LiveState | null;
  // Seit die Verbindung steht, hat der Server geantwortet: Vorher ist ein alter Stand kein Grund zu klingeln.
  readonly answered: boolean;
  // Seit die Verbindung steht, ist eine Abfrage gescheitert: Vorher ist „nicht abrufbar“ nur die alte Störung.
  readonly failed: boolean;
  readonly expired: boolean;
  readonly ordersSaid: Said | null;
  // Schon einmal genannte Rückrufe.
  readonly known: ReadonlySet<string>;
  // Zählt die Antworten mit neuen Rückrufen: je Antwort ein Ton.
  readonly arrivals: number;
  readonly callbackSaid: Said | null;
  // Rückrufe, die die Hülle außerhalb der Übersicht schon angesagt hat.
  readonly heard: ReadonlySet<string>;
  // „1 Minute stumm“ auf diesem Gerät. Endet vor der Zeit, wenn die Zahl steigt oder auf 0 fällt. Wird zwischen zwei
  // Antworten eine Bestellung quittiert und kommt zugleich eine neue, bleibt die Zahl gleich: Die neue ist dann
  // höchstens bis zum Ablauf der Minute stumm, angezeigt wird sie trotzdem.
  readonly quiet: boolean;
  readonly quietSaid: Said | null;
}

export type LiveAction =
  // `away`: Die Übersicht ist nicht zu sehen; dort sagt der Abschnitt „Zurückrufen“ neue Zettel selbst an.
  | { readonly type: 'answered'; readonly state: LiveState; readonly away: boolean }
  | { readonly type: 'failed' }
  | { readonly type: 'expired' }
  | { readonly type: 'offline' }
  | { readonly type: 'view_changed' }
  | { readonly type: 'quiet'; readonly on: boolean }
  | { readonly type: 'quiet_over' };

const NONE: ReadonlySet<string> = new Set<string>();

export const INITIAL_SIGNALS: LiveSignals = {
  state: null,
  answered: false,
  failed: false,
  expired: false,
  ordersSaid: null,
  known: NONE,
  arrivals: 0,
  callbackSaid: null,
  heard: NONE,
  quiet: false,
  quietSaid: null,
};

export function waitingText(count: number): string {
  return count === 1
    ? '1 neue Bestellung wartet auf Quittieren.'
    : `${count} neue Bestellungen warten auf Quittieren.`;
}

function arrivedText(count: number): string {
  return count === 1
    ? 'Neuer Rückruf in der Übersicht.'
    : `${count} neue Rückrufe in der Übersicht.`;
}

// Neu ist eine nie genannte Kennung. Der Server nennt die neuesten zuerst und kürzt; war die vorige Liste gekürzt, kann
// ein alter Zettel nachrücken. Er steht dann hinter den bekannten.
function newCallbacks({ state, known }: LiveSignals, next: LiveState): readonly string[] {
  if (state === null) return [];
  const ids = next.open_callback_ids;
  if (state.open_callback_count === state.open_callback_ids.length) {
    return ids.filter((id) => !known.has(id));
  }
  const firstKnown = ids.findIndex((id) => known.has(id));
  return firstKnown < 0 ? ids : ids.slice(0, firstKnown);
}

// Angesagt wird nur ein Anstieg; stimmt die Zahl nicht mehr, verschwindet der Text still.
function ordersSaidAfter({ state, ordersSaid }: LiveSignals, count: number): Said | null {
  const before = state?.ringing_count ?? 0;
  if (count === before) return ordersSaid;
  return count > before ? { text: waitingText(count) } : null;
}

// Bis auf die Uhrzeit der Antwort, die niemand braucht.
function sameState(a: LiveState | null, b: LiveState): boolean {
  if (a === null) return false;
  return JSON.stringify({ ...a, checked_at: '' }) === JSON.stringify({ ...b, checked_at: '' });
}

const LOUD = { quiet: false, quietSaid: null } as const;

// Eine unveränderte Antwort gibt denselben Stand zurück: Sie kommt alle paar Sekunden und zeichnete sonst jedes Mal die
// ganze Hülle samt Eingabe neu.
function afterAnswer(signals: LiveSignals, state: LiveState, away: boolean): LiveSignals {
  if (signals.answered && !signals.failed && sameState(signals.state, state)) return signals;
  const added = newCallbacks(signals, state);
  const sayIt = added.length > 0 && away;
  const before = signals.state?.ringing_count ?? 0;
  const staysQuiet = state.ringing_count > 0 && state.ringing_count <= before;
  return {
    ...signals,
    state,
    answered: true,
    failed: false,
    ordersSaid: ordersSaidAfter(signals, state.ringing_count),
    known: new Set([...signals.known, ...state.open_callback_ids]),
    arrivals: signals.arrivals + (added.length > 0 ? 1 : 0),
    callbackSaid: sayIt ? { text: arrivedText(added.length) } : signals.callbackSaid,
    heard: sayIt ? new Set([...signals.heard, ...added]) : signals.heard,
    ...(staysQuiet ? {} : LOUD),
  };
}

function afterQuiet(signals: LiveSignals, on: boolean): LiveSignals {
  if (signals.state === null || signals.state.ringing_count === 0) return signals;
  return {
    ...signals,
    quiet: on,
    quietSaid: { text: on ? 'Ton 1 Minute stumm.' : 'Ton wieder an.' },
  };
}

export function liveReducer(signals: LiveSignals, action: LiveAction): LiveSignals {
  switch (action.type) {
    case 'answered':
      return afterAnswer(signals, action.state, action.away);
    case 'failed':
      return signals.failed ? signals : { ...signals, failed: true };
    case 'expired':
      return { ...signals, expired: true };
    case 'offline':
      return { ...signals, answered: false, failed: false };
    case 'view_changed':
      return { ...signals, callbackSaid: null };
    case 'quiet':
      return afterQuiet(signals, action.on);
    case 'quiet_over':
      return { ...signals, ...LOUD };
  }
}

// Eben am Tablet erledigte Rückrufe zählen nicht mehr mit, auch wenn der Server sie noch offen nennt.
export function openCallbacksOf(state: LiveState | null, done: ReadonlySet<string>): number {
  if (state === null) return 0;
  return state.open_callback_count - state.open_callback_ids.filter((id) => done.has(id)).length;
}
