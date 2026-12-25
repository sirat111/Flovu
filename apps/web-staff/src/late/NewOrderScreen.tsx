import { useEffect, useId, useLayoutEffect, useRef, type RefObject } from 'react';
import { PAPER } from '../connectivity/outage-notice';
import type { NewOrderPageProps } from '../new-order/NewOrderPage';
import { useWorkHold } from '../pwa/work-holds';
import { PartMissing } from './PartMissing';
import { focusUnlessElsewhere } from './part-focus';
import { useOrderPages } from './use-order-pages';

// Hauptbereich der Ansicht „Neue Bestellung“ (`/neu`). Die Seite selbst kommt erst nach dem Start; ist sie da, steht sie im
// selben Zug wie der Tipp, sonst der Zwischenstand oder die Meldung. Kopf und Leiste der Hülle bleiben bedienbar.

export function NewOrderScreen({
  headingRef,
  connection = 'online',
  speak,
  ...page
}: NewOrderPageProps & {
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly speak: (text: string) => void;
}) {
  const { state, load } = useOrderPages();
  const ready = state.kind === 'ready';
  // Vor dem Zeichnen: Ist ein früherer Versuch gescheitert, steht gleich der neue da statt der alten Meldung.
  useLayoutEffect(load, [load]);
  // Auf der Seite nimmt jemand an, auch bevor etwas getippt ist: ein Neuladen schlösse die Tastatur und setzte eine
  // gewählte Abholung still auf Lieferung zurück. Das schließt auch die Blätter der Seite ein.
  useWorkHold(ready);
  const shownRef = useRef(state.kind);
  useEffect(() => {
    if (shownRef.current === state.kind) return;
    shownRef.current = state.kind;
    if (state.kind === 'failed') return;
    focusUnlessElsewhere(headingRef.current);
    // Steht der Fokus woanders, merkt ein Vorleser sonst nicht, dass die Seite angekommen ist.
    if (state.kind === 'ready' && document.activeElement !== headingRef.current) {
      speak('„Neue Bestellung“ ist da.');
    }
  }, [state.kind, headingRef, speak]);
  const waitId = useId();

  if (state.kind === 'ready') {
    const { NewOrderPage } = state.module;
    return (
      <main className="new-order">
        <NewOrderPage {...page} connection={connection} headingRef={headingRef} />
      </main>
    );
  }
  return (
    <main className="empty">
      {state.kind === 'failed' ? (
        <PartMissing
          title="„Neue Bestellung“ lädt gerade nicht."
          connection={connection}
          meanwhile={PAPER}
          openIn="Übersicht"
          onRetry={load}
        />
      ) : (
        <>
          <h1 ref={headingRef} tabIndex={-1} aria-describedby={waitId}>
            Neue Bestellung
          </h1>
          <p id={waitId}>Einen Moment…</p>
        </>
      )}
    </main>
  );
}
