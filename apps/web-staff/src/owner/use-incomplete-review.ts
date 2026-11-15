import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerDayApi, ReviewIncompleteResult } from '../api/owner-day';

// „Gesehen“ an einem Hinweis auf unvollständig gespeicherte, beendete Bestellungen (ADR 0041). Ein Tipp gilt, bis die
// Antwort da ist; ein zweiter in der Zeit wird nicht geschickt. Nach jedem Ausgang lädt die Übersicht neu und zeigt
// den Stand des Servers — auch wenn unklar ist, ob es angekommen ist. Danach `onSettled`, erst wenn der neue Stand
// gezeichnet ist: Nach Erfolg ist der Hinweis mit dem Knopf weg, der Fokus braucht einen neuen Ort; nach einem
// Fehlschlag bekommt ihn der Knopf des stehengebliebenen Hinweises, dort lässt sich gleich neu tippen. Beschäftigt und fehlgeschlagen ist immer nur der Hinweis,
// dessen Knopf getippt wurde; ihn nennt sein Schlüssel. Ein Tipp an einem anderen Hinweis, während eine Anfrage läuft,
// bleibt wirkungslos: Es läuft immer nur eine.

// Was nach einem „Gesehen“ ohne Erfolg dasteht; `null`, wenn nichts zu sagen ist.
function failedText(result: ReviewIncompleteResult): string | null {
  switch (result.status) {
    case 'reviewed':
    case 'session_expired':
      return null;
    case 'forbidden':
      return 'Als gesehen markieren darf nur der Inhaber.';
    case 'rejected':
      return 'Nicht als gesehen markiert. Angezeigt ist der aktuelle Stand.';
    case 'unclear':
      return 'Unklar, ob es als gesehen markiert ist. Steht der Hinweis noch da, bitte noch einmal tippen.';
  }
}

// Wirft die API wider Erwarten, ist der Ausgang genauso offen wie bei einer verlorenen Antwort.
async function settledResult(
  dayApi: Pick<OwnerDayApi, 'reviewIncompleteOrders'>,
  orderIds: readonly string[],
): Promise<ReviewIncompleteResult> {
  try {
    return await dayApi.reviewIncompleteOrders(orderIds);
  } catch {
    return { status: 'unclear' };
  }
}

// Schlüssel des Knopfs „Gesehen“ am Hinweis eines Geschäftstags, für den Fokus nach einem Fehlschlag.
export function reviewFocusKey(day: string): string {
  return `review-${day}`;
}

// Fokus nach dem Neuladen: `key` ist der Hinweis, an dem es scheiterte; steht er nicht mehr da (oder war es ein
// Erfolg), die Überschrift.
export function focusAfterReview(
  root: HTMLElement | null,
  heading: HTMLElement | null,
  key: string | null,
): void {
  const button =
    key === null
      ? null
      : (root?.querySelector<HTMLElement>(
          `[data-focus-key="${CSS.escape(reviewFocusKey(key))}"]`,
        ) ?? null);
  (button ?? heading)?.focus();
}

export interface IncompleteReviewFailure {
  readonly key: string;
  readonly text: string;
}

export interface IncompleteReview {
  // Schlüssel des Hinweises, dessen Anfrage gerade läuft.
  readonly busyKey: string | null;
  readonly failed: IncompleteReviewFailure | null;
  readonly review: (key: string, orderIds: readonly string[]) => void;
}

export function useIncompleteReview({
  dayApi,
  reload,
  onSessionExpired,
  onSettled,
}: {
  readonly dayApi: Pick<OwnerDayApi, 'reviewIncompleteOrders'>;
  readonly reload: () => Promise<void>;
  readonly onSessionExpired: () => void;
  // `key`: der Hinweis, an dem es scheiterte; `null` nach Erfolg.
  readonly onSettled: (key: string | null) => void;
}): IncompleteReview {
  const runningRef = useRef(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [failed, setFailed] = useState<IncompleteReviewFailure | null>(null);
  // Je Ausgang ein neues Objekt, damit auch zwei gleiche Ausgänge nacheinander den Fokus setzen.
  const [settled, setSettled] = useState<{ readonly key: string | null } | null>(null);
  const callbacksRef = useRef({ reload, onSessionExpired, onSettled });
  useEffect(() => {
    callbacksRef.current = { reload, onSessionExpired, onSettled };
  });

  const run = useCallback(
    async (key: string, orderIds: readonly string[]) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setBusyKey(key);
      setFailed(null);
      // `finally` gibt den Knopf frei, auch wenn das Neuladen unerwartet scheitert.
      try {
        const result = await settledResult(dayApi, orderIds);
        if (result.status === 'session_expired') {
          callbacksRef.current.onSessionExpired();
          return;
        }
        await callbacksRef.current.reload();
        const text = failedText(result);
        setFailed(text === null ? null : { key, text });
        setSettled({ key: text === null ? null : key });
      } finally {
        runningRef.current = false;
        setBusyKey(null);
      }
    },
    [dayApi],
  );

  // Nach dem Zeichnen des neu geladenen Stands: Erst dann steht fest, ob der Hinweis noch da ist.
  useEffect(() => {
    if (settled !== null) callbacksRef.current.onSettled(settled.key);
  }, [settled]);

  const review = useCallback(
    (key: string, orderIds: readonly string[]) => void run(key, orderIds),
    [run],
  );
  return { busyKey, failed, review };
}
