import { useEffect, useId, useRef } from 'react';
import { BackIcon, BrandButton, NoteIcon, OrderTypeIcon, PlusIcon, TickIcon } from '../icons';
import { draftLabel } from './draft-label';
import { MAX_DRAFTS, type OrderDraft } from './order-draft';

// Kopfleiste auf „Neue Bestellung“ (Prototyp annahme-bestellung, `header`): sie ersetzt dort den Kopf der
// Hülle. „Übersicht“ führt zurück, die offenen Eingaben bleiben. Die Eingaben stehen als Umschalter
// (`aria-pressed`) in einer Gruppe, nicht als Reiter — der Inhalt darunter ist keine Reiterfläche, sondern
// die ganze Seite der gewählten Eingabe. Jeder Umschalter trägt das Symbol seiner Bestellart, der gedrückte
// ein Häkchen; eine abgeschickte Eingabe ohne sicheres Ergebnis steht in Signalfarbe mit Hinweis-Symbol da.
// Schmal wischt man durch die Umschalter; der gedrückte wird nach jedem Wechsel sichtbar gemacht, „2/3“
// zeigt, dass es weitere gibt. „Neue Bestellung“ bleibt bei `MAX_DRAFTS` fokussierbar, ist als nicht
// verfügbar markiert und nennt seinen Grund sichtbar.

export const DRAFTS_LIMIT_TEXT = `Höchstens ${MAX_DRAFTS} offene Eingaben. Erst eine anlegen oder verwerfen.`;

// Der gewählte Umschalter im Baum: die Hülle setzt nach einem Wechsel der Eingabe den Fokus auf ihn.
export function draftButtonIn(root: ParentNode | null, id: string): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-draft-id="${CSS.escape(id)}"]`) ?? null;
}

export interface DraftsBarProps {
  readonly drafts: readonly OrderDraft[];
  readonly activeId: string;
  readonly full: boolean;
  readonly onShowOverview: () => void;
  readonly onShowAreaChoice: () => void;
  // Ziel des Logos, wenn es nicht die Bereichswahl ist (Betreiber-Zugriff).
  readonly target?: string;
  readonly onSelect: (id: string) => void;
  readonly onNew: () => void;
}

export function DraftsBar({
  drafts,
  activeId,
  full,
  onShowOverview,
  onShowAreaChoice,
  target,
  onSelect,
  onNew,
}: DraftsBarProps) {
  const whyId = useId();
  const groupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const group = groupRef.current;
    const pressed = draftButtonIn(group, activeId);
    // Ältere Browser und die Testumgebung kennen `scrollIntoView` nicht immer.
    if (group === null || typeof pressed?.scrollIntoView !== 'function') return;
    // Breiter als der sichtbare Teil (schmal, lange Beschriftung): dann wenigstens ihr Anfang.
    const inline = pressed.offsetWidth > group.clientWidth ? 'start' : 'nearest';
    pressed.scrollIntoView({ inline, block: 'nearest' });
  }, [activeId]);

  return (
    <>
      <button type="button" className="btn top__back" onClick={onShowOverview}>
        <BackIcon />
        <span className="top__label">Übersicht</span>
      </button>
      <BrandButton
        area="Annahme"
        onClick={onShowAreaChoice}
        {...(target === undefined ? {} : { target })}
      />
      <div className="drafts">
        <div ref={groupRef} className="seg seg--drafts" role="group" aria-label="Offene Eingaben">
          {drafts.map((draft) => {
            const pressed = draft.id === activeId;
            const attention = draft.submission.kind === 'locked';
            return (
              <button
                key={draft.id}
                type="button"
                className={attention ? 'btn btn--attention' : 'btn'}
                aria-pressed={pressed}
                data-draft-id={draft.id}
                onClick={() => onSelect(draft.id)}
              >
                {pressed ? <TickIcon /> : null}
                <span className="drafts__type">
                  <OrderTypeIcon type={draft.orderType} />
                </span>
                {attention ? <NoteIcon /> : null}
                {draftLabel(draft)}
              </button>
            );
          })}
        </div>
        <span className="drafts__count" aria-hidden="true">
          {`${drafts.length}/${MAX_DRAFTS}`}
        </span>
        <button
          type="button"
          className="btn drafts__new"
          aria-disabled={full || undefined}
          aria-describedby={full ? whyId : undefined}
          onClick={onNew}
        >
          <PlusIcon />
          <span className="top__label">Neue Bestellung</span>
        </button>
      </div>
      {full ? (
        <p id={whyId} className="drafts__why">
          {DRAFTS_LIMIT_TEXT}
        </p>
      ) : null}
    </>
  );
}
