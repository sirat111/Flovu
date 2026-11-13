import type { KeyboardEvent, RefObject } from 'react';
import type { OrderType } from '@fluvo/schemas';
import { TickIcon } from '../icons';
import { ORDER_TYPE_LABEL } from '../orders/format';
import type { DraftStep } from './order-draft';

const ORDER_TYPES: readonly OrderType[] = ['delivery', 'pickup', 'takeaway'];

const STEPS: readonly DraftStep[] = ['items', 'customer'];

// Beschriftung der Schritte wie im Prototyp; bei Lieferung umfasst Schritt 2 auch die Adresse.
export function stepLabel(step: DraftStep, orderType: OrderType): string {
  if (step === 'items') return 'Artikel';
  return orderType === 'delivery' ? 'Kunde und Adresse' : 'Kunde';
}

// Kopf der Eingabe: Bestellart und die Schritt-Reiter (Reiter-Muster, Prototyp annahme-bestellung).
// Ein gesperrter Reiter bleibt fokussierbar und nennt seinen Grund (`tabWhyText`).
export function EntryTop({
  orderType,
  onChooseType,
  step,
  tabBlocked,
  tabRefs,
  tabIds,
  panelId,
  tabWhyId,
  tabWhyText,
  onTab,
  onTabKey,
}: {
  readonly orderType: OrderType;
  readonly onChooseType: (type: OrderType) => void;
  readonly step: DraftStep;
  readonly tabBlocked: (candidate: DraftStep) => boolean;
  readonly tabRefs: RefObject<Partial<Record<DraftStep, HTMLButtonElement | null>>>;
  readonly tabIds: Readonly<Record<DraftStep, string>>;
  readonly panelId: string;
  readonly tabWhyId: string;
  readonly tabWhyText: string;
  readonly onTab: (candidate: DraftStep) => void;
  readonly onTabKey: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div className="entry__top">
      <div className="seg seg--type" role="group" aria-label="Bestellart">
        {ORDER_TYPES.map((type) => {
          const chosen = orderType === type;
          return (
            <button
              key={type}
              type="button"
              className="btn"
              aria-pressed={chosen}
              onClick={() => onChooseType(type)}
            >
              {chosen ? <TickIcon /> : null}
              {ORDER_TYPE_LABEL[type]}
            </button>
          );
        })}
      </div>
      <div className="seg seg--steps" role="tablist" aria-label="Schritte">
        {STEPS.map((candidate, index) => {
          const selected = step === candidate;
          const unavailableTab = tabBlocked(candidate);
          return (
            <button
              key={candidate}
              ref={(el) => {
                tabRefs.current[candidate] = el;
              }}
              type="button"
              className="btn"
              role="tab"
              id={tabIds[candidate]}
              aria-controls={selected ? panelId : undefined}
              aria-selected={selected}
              aria-disabled={unavailableTab || undefined}
              aria-describedby={unavailableTab ? tabWhyId : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => onTab(candidate)}
              onKeyDown={onTabKey}
            >
              <span className="step__no">{index + 1}</span> {stepLabel(candidate, orderType)}
            </button>
          );
        })}
      </div>
      <span id={tabWhyId} className="visually-hidden">
        {tabWhyText}
      </span>
    </div>
  );
}
