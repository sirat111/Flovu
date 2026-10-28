import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { OrderType } from '@fluvo/schemas';
import {
  activeDraft,
  closeDraft,
  emptyDrafts,
  hasContent,
  observeBusinessDay,
  openDraft,
  setOrderType,
  updateDraft,
  type DraftsState,
  type OrderDraft,
} from './order-draft';
import { setSubmissionSignal, type SubmissionSignal } from './submission-signal';

// Die offenen Eingaben des Tablets, mit genau einem Besitzer: der App. Sie überstehen „Person wechseln“,
// eine neue Anmeldung und den Absturz einer Ansicht, weil der Speicher über der Fehlergrenze der
// Ansichten liegt; muss das Gerät neu eingerichtet werden, verwirft die App sie (`clear`). Nur im
// Arbeitsspeicher — nie in localStorage oder IndexedDB. Höchstens bis zum Ende des Geschäftstags, den
// der Server meldet (`observeBusinessDay`).
//
// Jede Änderung prüft den aktuellen Stand synchron (`stateRef`): sie gilt nur, wenn der Entwurf im
// Speicher noch genau der ist, von dem sie ausging — eine alte Kopie überschreibt nie ein eingetroffenes
// Ergebnis. `beginSend` meldet ebenso synchron, ob das Senden beginnen darf; erst dann geht die Anfrage
// hinaus. Die ID eines Entwurfs entsteht nur hier, immer vor dem Zustandswechsel.
//
// Der Speicher hat immer einen offenen Entwurf (`active`). Genau hier sitzt die eine Warnung beim
// Verlassen der Seite: solange eine Eingabe Inhalt hat, gesendet wird oder gesperrt ist.

// Ausgang eines Kopfknopfs: Bestellart gewechselt, angelegte Eingabe durch eine neue ersetzt, oder nichts
// geändert, weil die offene Eingabe abgeschickt und gesperrt ist.
type StartResult = 'changed' | 'replaced' | 'locked';

export interface DraftsStore {
  readonly state: DraftsState;
  // Der offene Entwurf, den „Neue Bestellung“ zeigt.
  readonly active: OrderDraft;
  readonly startNewOrder: (orderType: OrderType) => StartResult;
  // Eingabe auf der Seite: gilt nur, wenn der Entwurf noch `expected` ist; `true`, wenn sie gegriffen hat.
  readonly replace: (expected: OrderDraft, next: OrderDraft) => boolean;
  // Ergebnis einer Anfrage: auf den aktuellen Stand dieses Entwurfs angewandt.
  readonly update: (id: string, change: (draft: OrderDraft) => OrderDraft) => void;
  // Senden beginnen: `true` nur, wenn der Entwurf noch `expected` war und jetzt `sending` ist.
  readonly beginSend: (id: string, expected: OrderDraft, sending: OrderDraft) => boolean;
  // Bestätigt oder verworfen: der Entwurf verschwindet; war er offen, steht ein frischer leerer bereit.
  readonly close: (id: string, nextOrderType?: OrderType) => void;
  readonly observeBusinessDay: (day: string) => void;
  // Gerät neu eingerichtet: alles verwerfen, ein frischer leerer Entwurf steht bereit.
  readonly clear: () => void;
  // Beim letzten `clear` war eine Anlage unterwegs oder ungeklärt: erst in der Übersicht prüfen.
  readonly clearedWhilePending: boolean;
}

// Ohne gewählte Bestellart (Neuladen auf `/neu`) ist Lieferung vorgewählt, wie im Prototyp.
const DEFAULT_ORDER_TYPE: OrderType = 'delivery';

function withOpenDraft(state: DraftsState, id: string, orderType: OrderType): DraftsState {
  return state.activeId === null ? openDraft(state, id, orderType) : state;
}

// Abgeschickt und noch ohne sicheres Ergebnis.
export function hasPendingSubmission(state: DraftsState): boolean {
  return state.drafts.some(
    (draft) => draft.submission.kind === 'sending' || draft.submission.kind === 'locked',
  );
}

function signalOf(state: DraftsState): SubmissionSignal {
  if (hasPendingSubmission(state)) return 'pending';
  return state.drafts.some((draft) => draft.submission.kind === 'editing' && hasContent(draft))
    ? 'open'
    : 'none';
}

export function useDraftsStore(createDraftId: () => string): DraftsStore {
  const [state, setState] = useState<DraftsState>(() =>
    openDraft(emptyDrafts(), createDraftId(), DEFAULT_ORDER_TYPE),
  );
  // Der maßgebliche Stand für jede Änderung, synchron nachgeführt; `state` folgt ihm zum Zeichnen.
  const stateRef = useRef(state);
  const commit = useCallback((change: (current: DraftsState) => DraftsState): boolean => {
    const current = stateRef.current;
    const next = change(current);
    if (next === current) return false;
    stateRef.current = next;
    // Synchron, nicht im Effekt: stürzt schon das nächste Zeichnen ab, kennt die Fehlergrenze den Stand.
    setSubmissionSignal(signalOf(next));
    setState(next);
    return true;
  }, []);
  useLayoutEffect(() => {
    setSubmissionSignal(signalOf(stateRef.current));
  }, []);

  const startNewOrder = useCallback(
    (orderType: OrderType): StartResult => {
      const current = activeDraft(stateRef.current);
      // Der Speicher hat immer einen offenen Entwurf (siehe unten); fehlt er, ist das ein Programmfehler.
      if (current === null) throw new Error('drafts store without an open draft');
      const { kind } = current.submission;
      if (kind === 'created') {
        const id = createDraftId();
        commit((now) => withOpenDraft(closeDraft(now, current.id), id, orderType));
        return 'replaced';
      }
      if (kind !== 'editing') return 'locked';
      commit((now) => updateDraft(now, current.id, (draft) => setOrderType(draft, orderType)));
      return 'changed';
    },
    [commit, createDraftId],
  );
  const replace = useCallback(
    (expected: OrderDraft, next: OrderDraft): boolean =>
      commit((now) =>
        updateDraft(now, expected.id, (current) => (current === expected ? next : current)),
      ),
    [commit],
  );
  const update = useCallback(
    (id: string, change: (draft: OrderDraft) => OrderDraft) =>
      void commit((now) => updateDraft(now, id, change)),
    [commit],
  );
  const beginSend = useCallback(
    (id: string, expected: OrderDraft, sending: OrderDraft): boolean =>
      commit((now) =>
        updateDraft(now, id, (current) => (current === expected ? sending : current)),
      ),
    [commit],
  );
  const close = useCallback(
    (id: string, nextOrderType: OrderType = DEFAULT_ORDER_TYPE) => {
      const nextId = createDraftId();
      commit((now) => withOpenDraft(closeDraft(now, id), nextId, nextOrderType));
    },
    [commit, createDraftId],
  );
  const observe = useCallback(
    (day: string) => {
      const nextId = createDraftId();
      commit((now) => withOpenDraft(observeBusinessDay(now, day), nextId, DEFAULT_ORDER_TYPE));
    },
    [commit, createDraftId],
  );
  const [clearedWhilePending, setClearedWhilePending] = useState(false);
  const clear = useCallback(() => {
    const nextId = createDraftId();
    setClearedWhilePending(hasPendingSubmission(stateRef.current));
    commit((now) => ({
      ...openDraft(emptyDrafts(), nextId, DEFAULT_ORDER_TYPE),
      businessDay: now.businessDay,
    }));
  }, [commit, createDraftId]);

  const warn = signalOf(state) !== 'none';
  useEffect(() => {
    if (!warn) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Ältere Browser zeigen die Warnung nur mit gesetztem `returnValue`.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [warn]);

  return useMemo(() => {
    const active = activeDraft(state);
    // Jeder Weg in diesen Zustand legt einen offenen Entwurf an; fehlt er, ist das ein Programmfehler.
    if (active === null) throw new Error('drafts store without an open draft');
    return {
      state,
      active,
      startNewOrder,
      replace,
      update,
      beginSend,
      close,
      observeBusinessDay: observe,
      clear,
      clearedWhilePending,
    };
  }, [
    state,
    startNewOrder,
    replace,
    update,
    beginSend,
    close,
    observe,
    clear,
    clearedWhilePending,
  ]);
}
