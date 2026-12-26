import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { OrderType } from '@fluvo/schemas';
import {
  activeDraft,
  canOpenDraft,
  closeDraft,
  emptyDrafts,
  hasContent,
  isEmptyDraft,
  observeBusinessDay,
  openDraft,
  selectDraft,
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
// Der Speicher hat immer einen offenen Entwurf (`active`), daneben bis zu `MAX_DRAFTS` - 1 weitere.
// Genau hier sitzt die eine Warnung beim Verlassen der Seite: solange irgendeine Eingabe Inhalt hat,
// gesendet wird oder gesperrt ist — auch eine, die gerade nicht angezeigt wird.

// Ausgang eines Kopfknopfs: eine leere Eingabe weiterverwendet, eine neue geöffnet, oder nichts
// geändert, weil schon `MAX_DRAFTS` Eingaben offen sind.
export type StartResult = 'reused' | 'opened' | 'full';

// Ausgang einer Übernahme von außen: gefüllt, die schon dafür gefüllte Eingabe wieder gezeigt oder kein Platz.
export type FillResult =
  { readonly kind: 'filled' | 'resumed'; readonly draftId: string } | { readonly kind: 'full' };

// Ausgang von „+ Neue Bestellung“: neu geöffnet, eine leere weiterverwendet oder kein Platz.
export type OpenResult = 'opened' | 'reused' | 'full';

export interface DraftsStore {
  readonly state: DraftsState;
  // Der offene Entwurf, den „Neue Bestellung“ zeigt.
  readonly active: OrderDraft;
  // Kopfknopf der Übersicht: immer eine neue Eingabe, außer es gibt eine leere — die wird genutzt.
  readonly startNewOrder: (orderType: OrderType) => StartResult;
  // „+ Neue Bestellung“ im Kopf von „Neue Bestellung“; ohne Bestellart Lieferung, wie im Prototyp.
  readonly openNew: (orderType?: OrderType) => OpenResult;
  // Übernahme eines Rückruf-Zettels: eine neue Eingabe, gefüllt von `fill`. `origin` ist die Kennung des Zettels;
  // steht seine Eingabe noch offen, wird sie gezeigt statt ein zweites Mal angelegt.
  readonly openFilled: (
    origin: string,
    orderType: OrderType,
    fill: (empty: OrderDraft) => OrderDraft,
  ) => FillResult;
  // Umschalten zwischen den offenen Eingaben.
  readonly select: (id: string) => void;
  // Eingabe auf der Seite: gilt nur, wenn der Entwurf noch `expected` ist; `true`, wenn sie gegriffen hat.
  readonly replace: (expected: OrderDraft, next: OrderDraft) => boolean;
  // Ergebnis einer Anfrage: auf den aktuellen Stand dieses Entwurfs angewandt.
  readonly update: (id: string, change: (draft: OrderDraft) => OrderDraft) => void;
  // Senden beginnen: `true` nur, wenn der Entwurf noch `expected` war und jetzt `sending` ist.
  readonly beginSend: (id: string, expected: OrderDraft, sending: OrderDraft) => boolean;
  // Bestätigt oder verworfen: der Entwurf verschwindet; war er offen, rückt eine andere Eingabe nach,
  // sonst steht ein frischer leerer bereit.
  readonly close: (id: string) => void;
  // „Neue Bestellung“ nach der Bestätigung: an die Stelle der erledigten tritt eine frische Eingabe.
  readonly replaceWithNew: (id: string, orderType: OrderType) => void;
  readonly observeBusinessDay: (day: string) => void;
  // Gerät neu eingerichtet: alles verwerfen, ein frischer leerer Entwurf steht bereit.
  // `true`: Eine der verworfenen Eingaben war noch unterwegs oder ihr Ausgang unklar.
  readonly clear: () => boolean;
  // Beim letzten `clear` war eine Anlage unterwegs oder ungeklärt: erst in der Übersicht prüfen.
  readonly clearedWhilePending: boolean;
}

// Ohne gewählte Bestellart (Neuladen auf `/neu`) ist Lieferung vorgewählt, wie im Prototyp.
export const DEFAULT_ORDER_TYPE: OrderType = 'delivery';

function withOpenDraft(state: DraftsState, id: string, orderType: OrderType): DraftsState {
  return state.activeId === null ? openDraft(state, id, orderType) : state;
}

// Abgeschickt und noch ohne sicheres Ergebnis.
export function hasPendingSubmission(state: DraftsState): boolean {
  return state.drafts.some(
    (draft) => draft.submission.kind === 'sending' || draft.submission.kind === 'locked',
  );
}

// Eingetippt und noch nicht abgeschickt.
export function hasOpenInput(state: DraftsState): boolean {
  return state.drafts.some((draft) => draft.submission.kind === 'editing' && hasContent(draft));
}

function signalOf(state: DraftsState): SubmissionSignal {
  if (hasPendingSubmission(state)) return 'pending';
  return hasOpenInput(state) ? 'open' : 'none';
}

// Zettel → Eingabe, nur Kennungen. Gilt, solange die Eingabe offen ist und etwas enthält: Eine geleerte gehört dem
// nächsten Anrufer. Überschreibt ihn jemand, ohne sie zu leeren, zeigt der Zettel weiter auf sie.
type Origins = Map<string, string>;

function forgetEmptied(origins: Origins, state: DraftsState): void {
  for (const [origin, id] of origins) {
    const draft = state.drafts.find((candidate) => candidate.id === id);
    if (draft === undefined || isEmptyDraft(draft)) origins.delete(origin);
  }
}

function useOpenFilled(
  stateRef: RefObject<DraftsState>,
  originsRef: RefObject<Origins>,
  commit: (change: (current: DraftsState) => DraftsState) => boolean,
  createDraftId: () => string,
): DraftsStore['openFilled'] {
  return useCallback(
    (origin: string, orderType: OrderType, fill: (empty: OrderDraft) => OrderDraft): FillResult => {
      const now = stateRef.current;
      const knownId = originsRef.current.get(origin);
      if (knownId !== undefined) {
        commit((state) => selectDraft(state, knownId));
        return { kind: 'resumed', draftId: knownId };
      }
      const empty = now.drafts.find((draft) => isEmptyDraft(draft));
      if (empty === undefined && !canOpenDraft(now)) return { kind: 'full' };
      const id = createDraftId();
      commit((state) => {
        const room = empty === undefined ? state : closeDraft(state, empty.id);
        return updateDraft(openDraft(room, id, orderType), id, fill);
      });
      originsRef.current.set(origin, id);
      forgetEmptied(originsRef.current, stateRef.current);
      return { kind: 'filled', draftId: id };
    },
    [stateRef, originsRef, commit, createDraftId],
  );
}

export function useDraftsStore(createDraftId: () => string): DraftsStore {
  const [state, setState] = useState<DraftsState>(() =>
    openDraft(emptyDrafts(), createDraftId(), DEFAULT_ORDER_TYPE),
  );
  // Der maßgebliche Stand für jede Änderung, synchron nachgeführt; `state` folgt ihm zum Zeichnen.
  const stateRef = useRef(state);
  // Liegt hier, damit sie Ansicht und Person überdauert wie die Eingaben selbst.
  const originsRef = useRef<Origins>(new Map());
  const commit = useCallback((change: (current: DraftsState) => DraftsState): boolean => {
    const current = stateRef.current;
    const next = change(current);
    if (next === current) return false;
    stateRef.current = next;
    forgetEmptied(originsRef.current, next);
    // Synchron, nicht im Effekt: stürzt schon das nächste Zeichnen ab, kennt die Fehlergrenze den Stand.
    setSubmissionSignal(signalOf(next));
    setState(next);
    return true;
  }, []);
  useLayoutEffect(() => {
    setSubmissionSignal(signalOf(stateRef.current));
  }, []);

  const openFilled = useOpenFilled(stateRef, originsRef, commit, createDraftId);
  // Eine leere Eingabe (bevorzugt die offene) wird weiterverwendet, statt Platz zu belegen; sonst eine
  // neue, solange Platz ist.
  const openNew = useCallback(
    (orderType: OrderType = DEFAULT_ORDER_TYPE): OpenResult => {
      const now = stateRef.current;
      const current = activeDraft(now);
      const empty =
        current !== null && isEmptyDraft(current)
          ? current
          : now.drafts.find((draft) => isEmptyDraft(draft));
      if (empty !== undefined) {
        commit((state) =>
          updateDraft(selectDraft(state, empty.id), empty.id, (draft) =>
            setOrderType(draft, orderType),
          ),
        );
        return 'reused';
      }
      if (!canOpenDraft(now)) return 'full';
      const id = createDraftId();
      commit((state) => openDraft(state, id, orderType));
      return 'opened';
    },
    [commit, createDraftId],
  );
  const startNewOrder = useCallback(
    (orderType: OrderType): StartResult => openNew(orderType),
    [openNew],
  );
  const select = useCallback((id: string) => void commit((now) => selectDraft(now, id)), [commit]);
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
    (id: string) => {
      const nextId = createDraftId();
      commit((now) => withOpenDraft(closeDraft(now, id), nextId, DEFAULT_ORDER_TYPE));
    },
    [commit, createDraftId],
  );
  const replaceWithNew = useCallback(
    (id: string, orderType: OrderType) => {
      const nextId = createDraftId();
      commit((now) => {
        if (!now.drafts.some((draft) => draft.id === id)) return now;
        return openDraft(closeDraft(now, id), nextId, orderType);
      });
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
    const pending = hasPendingSubmission(stateRef.current);
    setClearedWhilePending(pending);
    commit((now) => ({
      ...openDraft(emptyDrafts(), nextId, DEFAULT_ORDER_TYPE),
      businessDay: now.businessDay,
    }));
    return pending;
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
      openNew,
      openFilled,
      select,
      replace,
      update,
      beginSend,
      close,
      replaceWithNew,
      observeBusinessDay: observe,
      clear,
      clearedWhilePending,
    };
  }, [
    state,
    startNewOrder,
    openNew,
    openFilled,
    select,
    replace,
    update,
    beginSend,
    close,
    replaceWithNew,
    observe,
    clear,
    clearedWhilePending,
  ]);
}
