import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { State } from '../app-state';
import type { DraftsStore } from '../new-order/use-drafts-store';
import type { OperatorAccessPorts } from './use-operator-access';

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
  { observeBusinessDay, clear }: Pick<DraftsStore, 'observeBusinessDay' | 'clear'>,
  ports: OperatorAccessPorts,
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
  useLayoutEffect(() => {
    if (shownRef.current === accessKey) return;
    shownRef.current = accessKey;
    clear();
  }, [accessKey, clear]);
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
  return { ...ports, leaveTo: leave };
}
