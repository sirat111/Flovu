import { useEffect, useId, useRef, type MouseEvent } from 'react';
import type { ClosingOpenOrder } from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { TickIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ADVANCE_ACTION, UNPAID_ACTION_LABEL } from '../orders/end-actions';
import { ORDER_TYPE_LABEL, formatClock } from '../orders/format';

// Die beiden Blätter der Seite Tagesabschluss (Prototyp `endSheet()`, `confirmSheet()`). „Wie ist sie ausgegangen?“
// fragt nur die Art des Endes und reicht dann an die bestehenden Wege der Annahme weiter (Rückfrage „als … beenden?“
// bzw. Grund-Blatt); die Rückfrage vor dem Abschließen nennt die Folgen. Fokus beim Öffnen hinein, Escape und
// „Zurück“ schließen, Tab bleibt im Blatt. Beide haben den Tipp-Schutz der übrigen Blätter: ein Doppeltipp, der das
// Blatt öffnet, löst darin nichts aus. Die Rückfrage zum Abschließen fokussiert „Zurück“, die harmlose Wahl.

export type EndChoiceKind = 'done' | 'unpaid' | 'cancel';

function useEscape(onEscape: () => void): void {
  const ref = useRef(onEscape);
  useEffect(() => {
    ref.current = onEscape;
  }, [onEscape]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') ref.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

export function EndChoiceSheet({
  order,
  timezone,
  onChoose,
  onBack,
}: {
  readonly order: ClosingOpenOrder;
  readonly timezone: string;
  readonly onChoose: (kind: EndChoiceKind) => void;
  readonly onBack: () => void;
}) {
  const titleId = useId();
  const howId = useId();
  const firstRef = useRef<HTMLButtonElement>(null);
  const guard = useSheetTapGuard();
  const tap = (action: () => void) => (event: MouseEvent) => {
    if (guard.counts(event)) action();
  };
  useEscape(onBack);
  useEffect(() => {
    firstRef.current?.focus();
  }, []);
  const choices: readonly (readonly [EndChoiceKind, string])[] = [
    ['done', ADVANCE_ACTION[order.order_type].label],
    ['unpaid', UNPAID_ACTION_LABEL[order.order_type]],
    ['cancel', 'Storniert'],
  ];
  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={tap(onBack)}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Fokus-Einschluss und Tipp-Schutz */}
      <aside
        className="sheet sheet--line"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <div className="sheet__head">
          <h2 id={titleId}>Bestellung {order.order_number} beenden</h2>
          <button type="button" className="btn sheet__close" onClick={tap(onBack)}>
            Zurück
          </button>
        </div>
        <p className="cancel__what">
          <b>{order.contact_name ?? 'Gast ohne Namen'}</b>
          {` · ${ORDER_TYPE_LABEL[order.order_type]} · Eingang ${formatClock(order.received_at, timezone)}`}
        </p>
        <div className="endsheet">
          <h3 className="form__title" id={howId}>
            Wie ist sie ausgegangen?
          </h3>
          <div className="seg" role="group" aria-labelledby={howId}>
            {choices.map(([kind, label], index) => (
              <button
                key={kind}
                ref={index === 0 ? firstRef : undefined}
                type="button"
                className="btn"
                onClick={tap(() => onChoose(kind))}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
}

export function CloseDaySheet({
  dayLabel,
  busy,
  blockedReason,
  onConfirm,
  onBack,
}: {
  readonly dayLabel: string;
  readonly busy: boolean;
  // Fällt die Verbindung weg, während die Rückfrage offen ist: Abschließen bleibt antippbar, sagt aber warum nicht.
  readonly blockedReason: string | null;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const whyId = useId();
  const backRef = useRef<HTMLButtonElement>(null);
  const guard = useSheetTapGuard();
  const tap = (action: () => void) => (event: MouseEvent) => {
    if (guard.counts(event)) action();
  };
  useEscape(onBack);
  useEffect(() => {
    backRef.current?.focus();
  }, []);
  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={tap(onBack)}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Fokus-Einschluss und Tipp-Schutz */}
      <aside
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <div className="sheet__head">
          <h2 id={titleId}>{`${dayLabel} abschließen?`}</h2>
          <button ref={backRef} type="button" className="btn sheet__close" onClick={tap(onBack)}>
            Zurück
          </button>
        </div>
        <div id={textId}>
          <p>Danach gilt für diesen Tag:</p>
          <ul className="consequences">
            <li>Die Zahlen des Tages stehen fest.</li>
            <li>Erledigte Bestellungen lassen sich nicht mehr stornieren.</li>
            <li>Kulanz läuft außerhalb von fluvo.</li>
          </ul>
        </div>
        <div className="sheet__actions">
          {blockedReason === null ? null : (
            <p className="blocked" id={whyId}>
              {blockedReason}
            </p>
          )}
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-busy={busy}
            aria-disabled={blockedReason === null ? undefined : true}
            aria-describedby={blockedReason === null ? undefined : whyId}
            onClick={tap(onConfirm)}
          >
            <TickIcon />
            Tag abschließen
          </button>
        </div>
      </aside>
    </>
  );
}
