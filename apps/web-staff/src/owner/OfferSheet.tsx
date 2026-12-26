import type { ReactNode } from 'react';
import { keepFocusInside } from '../focus-trap';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { KEYS } from './offer-sheet-text';
import type { Said } from './offers-page-hooks';
import { BlockedLine, SheetReasonScope } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';
import { useUnsavedGuard } from './use-unsaved-guard';

// Blatt der Seite „Angebote“ als modaler Dialog mit den Bausteinen der App: Fokus kreist im Blatt, der Rest ist inert
// (die Seite setzt `inert`), Escape und „Zurück“ gehen einen Schritt zurück und fragen nach, wenn dabei Getipptes
// verloren ginge (`useUnsavedGuard`), der Tipp-Schutz gilt für Knöpfe und Schleier. Ansagen stehen in einer eigenen
// Live-Region im Dialog, weil `aria-modal` die der Seite abschirmt.

export function OfferSheet({
  ids,
  title,
  describedBy,
  said,
  changed,
  saving,
  asks,
  onBack,
  children,
}: {
  readonly ids: string;
  readonly title: string;
  // Was der Dialog beim Öffnen mit vorliest (etwa die Folgen in der Rückfrage); `null`: nichts.
  readonly describedBy: string | null;
  readonly said: Said | null;
  // Im Formular ist etwas geändert und noch nicht gespeichert; gilt auch, solange die Rückfrage darüber steht.
  readonly changed: boolean;
  // Solange gesendet wird, bleibt das Blatt offen und sagt warum.
  readonly saving: boolean;
  // Die Rückfrage beim Entfernen steht da: „Zurück“ führt ins Formular, die Eingaben bleiben.
  readonly asks: boolean;
  // Escape, „Zurück“ und Schleier: aus der Rückfrage ins Formular, sonst aus dem Blatt.
  readonly onBack: () => void;
  // `leave`: für Knöpfe, die das Blatt samt Formular verlassen.
  readonly children: (
    counts: ReturnType<typeof useSheetTapGuard>['counts'],
    leave: (run: () => void) => void,
  ) => ReactNode;
}) {
  const guard = useSheetTapGuard();
  // Steht die Rückfrage beim Entfernen da, führt „Zurück“ nur ins Formular; geändert bleibt es trotzdem.
  const unsaved = useUnsavedGuard({ dirty: changed, saving: saving || asks, onClose: onBack });
  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={(event) => {
          if (guard.counts(event)) unsaved.close();
        }}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        className="sheet sheet--line owner-sheet offer-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${ids}-sheet-title`}
        aria-describedby={describedBy ?? undefined}
        inert={unsaved.asking}
        onPointerDown={guard.onPointerDown}
        onKeyDown={keepFocusInside}
      >
        <SheetReasonScope>
          <SheetHeadRow>
            <h2 id={`${ids}-sheet-title`} tabIndex={-1} data-focus-key={KEYS.title}>
              {title}
            </h2>
            <button
              type="button"
              className="btn sheet__close"
              data-focus-key={KEYS.close}
              onClick={(event) => {
                if (guard.counts(event)) unsaved.close();
              }}
            >
              Zurück
            </button>
          </SheetHeadRow>
          {children(guard.counts, (run) => unsaved.leave(changed, run))}
          <p className="visually-hidden" role="status">
            {said === null ? null : <span key={said.id}>{said.text}</span>}
          </p>
        </SheetReasonScope>
      </div>
      {unsaved.question}
    </>
  );
}

export function RemoveAsk({
  consequencesId,
  active,
  why,
  error,
  counts,
  onBlocked,
  onRemove,
  onOffInstead,
}: {
  readonly consequencesId: string;
  // Nur ein aktives Angebot lässt sich stattdessen ausschalten.
  readonly active: boolean;
  readonly why: string | null;
  readonly error: string | null;
  readonly counts: ReturnType<typeof useSheetTapGuard>['counts'];
  readonly onBlocked: (why: string) => void;
  readonly onRemove: () => void;
  readonly onOffInstead: () => void;
}) {
  return (
    <>
      <div className="sheet__body">
        <ul className="consequences" id={consequencesId}>
          <li>Gilt ab der nächsten Bestellung nicht mehr.</li>
          <li>Angenommene Bestellungen behalten ihren Preis.</li>
          <li>Ein entferntes Angebot kommt nicht zurück.</li>
        </ul>
        {active ? (
          <p className="panel__hint">Nur für eine Weile? Dann lieber ausschalten.</p>
        ) : null}
        {error === null ? null : (
          // Kein `role="alert"`: Der Fokus geht hierher und liest den Text; eine Live-Region läse ihn ein zweites Mal.
          <p className="blocked" tabIndex={-1} data-focus-key={KEYS.formError}>
            {error}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        <BlockedLine why={why} />
        <ActButton
          label="Angebot entfernen"
          kind="primary"
          big
          why={why}
          describedBy={consequencesId}
          focusKey={KEYS.removeYes}
          counts={counts}
          onBlocked={onBlocked}
          onPress={onRemove}
        />
        {active ? (
          <ActButton
            label="Stattdessen ausschalten"
            why={why}
            focusKey="remove-off"
            counts={counts}
            onBlocked={onBlocked}
            onPress={onOffInstead}
          />
        ) : null}
      </div>
    </>
  );
}
