import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { State } from '../app-state';
import {
  hasOpenInput as hasOpenDraft,
  hasPendingSubmission,
  type DraftsStore,
} from '../new-order/use-drafts-store';
import { useWorkHolds } from '../pwa/work-holds';
import type { OperatorAccessPorts, OuterAccessPorts } from './use-operator-access';

// Offene Eingaben und die Sitzung, zu der sie gehören. Eingaben mit Kundenangaben bleiben höchstens bis zum Ende des
// Geschäftstags; den Tag meldet der Server mit jeder Sitzung (Start, Anmeldung, Rückkehr ans Tablet), eine eigene Uhr
// gibt es dafür nicht. Im Betreiber-Zugriff (ADR 0075) gehören sie zu genau diesem Zugriff: Beim Betreten, Verlassen und
// bei einem anderen Zugriff beginnt die Aufnahme leer, noch bevor etwas davon zu sehen ist.
//
// Zurück kommen die Handgriffe des Zugriffs, die vor dem Rückweg in den Betreiber-Bereich die Eingaben verwerfen: Der
// Zugriff ist dann schon vorbei, und mit einer offenen Eingabe fragte der Browser beim Verlassen nach. Synchron, damit
// die Nachfrage weg ist, bevor die Seite geht. War dabei eine Anlage noch unterwegs oder ihr Ausgang unklar
// (`clearedWhilePending`), geht es nicht von selbst zurück: Die Seite „Zugriff beendet“ sagt es und bleibt stehen.
export function useAccessDrafts(
  state: State,
  {
    state: drafts,
    observeBusinessDay,
    clear,
  }: Pick<DraftsStore, 'state' | 'observeBusinessDay' | 'clear'>,
  ports: OuterAccessPorts,
): OperatorAccessPorts {
  const day =
    state.screen === 'shell' || state.screen === 'operator' ? state.session.business_day : null;
  useEffect(() => {
    if (day !== null) observeBusinessDay(day);
  }, [day, observeBusinessDay]);
  const accessKey =
    state.screen === 'operator'
      ? `${state.session.tenant_id}:${state.session.access_started_at}`
      : null;
  const shownRef = useRef(accessKey);
  // Das Fenster einer Person, in deren Browser der Betreiber hineinging: Auch dort nennt die Seite eine Anlage, deren
  // Ausgang noch offen war; dafür wird alles verworfen, von dieser Seite führt ohnehin kein Weg zu den Eingaben zurück.
  // Ohne eine solche Anlage bleiben sie stehen, und der Browser fragt nach, bevor sie verloren gehen.
  const unclearForPerson =
    state.screen === 'access_page' && state.page === 'other_access' && hasPendingSubmission(drafts);
  useLayoutEffect(() => {
    if (shownRef.current === accessKey && !unclearForPerson) return;
    shownRef.current = accessKey;
    clear();
  }, [accessKey, unclearForPerson, clear]);
  // Die Handgriffe kommen mit jedem Zeichnen neu; dieser hier bleibt gleich, sonst liefe die Sitzungsprüfung des Starts
  // wieder an.
  const { leaveTo } = ports;
  const leave = useCallback(
    (url: string) => {
      let pending = false;
      flushSync(() => {
        pending = clear();
        // Schon verworfen: Ein zweites Leeren mit dem Wechsel der Seite vergäße, ob etwas unterwegs war.
        shownRef.current = null;
      });
      if (!pending) leaveTo(url);
    },
    [clear, leaveTo],
  );
  const holds = useWorkHolds();
  const draftsRef = useRef(drafts);
  useLayoutEffect(() => {
    draftsRef.current = drafts;
  });
  // Eine abgeschickte Bestellung zählt hier nicht: Ohne Bestätigung nennt sie die Seite eigens (`clearedWhilePending`).
  const hasOpenInput = useCallback(
    () => hasOpenDraft(draftsRef.current) || holds.hasInput(),
    [holds],
  );
  return { ...ports, leaveTo: leave, hasOpenInput };
}
