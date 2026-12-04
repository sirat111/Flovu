import type { RefObject } from 'react';
import { formatBusinessDay } from '../orders/format';
import type { DayViewState } from './use-day-orders';

// Kopf der Seite „Heute“: Hauptüberschrift in jedem Zustand (Ziel des Fokus nach einem Wechsel), darunter der
// Geschäftstag der Antwort und „Neu laden“, sobald eine Liste steht.
export function DayHead({
  state,
  titleRef,
  onReload,
}: {
  readonly state: DayViewState;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
  readonly onReload: () => void;
}) {
  return (
    <div className="day__head">
      <div className="day__heading">
        <h1 ref={titleRef} tabIndex={-1} className="day__title">
          Bestellungen heute
        </h1>
        {state.kind === 'ready' ? (
          <p className="day__date">Geschäftstag {formatBusinessDay(state.list.business_date)}</p>
        ) : null}
      </div>
      {state.kind === 'ready' ? (
        // Nie stumm deaktiviert: während des Ladens sagt die Beschriftung, was passiert.
        <button
          type="button"
          className="btn day__reload"
          aria-disabled={state.reloading}
          onClick={state.reloading ? undefined : onReload}
        >
          {state.reloading ? 'Lädt …' : 'Neu laden'}
        </button>
      ) : null}
    </div>
  );
}
