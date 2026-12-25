import type { RefObject } from 'react';
import { BackIcon, BrandButton, PenIcon } from '../icons';
import { useInOperatorAccess } from '../operator/write-lock';

// Kopf von „Bestellung ändern“, gleich für die fertige Ansicht und den Rahmen, solange sie noch lädt.

export function AmendHead({
  orderNumber,
  titleId,
  headingRef,
  describedBy,
  covered = false,
  onBack,
  onLogo,
}: {
  readonly orderNumber: string;
  readonly titleId: string;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  // Was ein Vorleser mit der Überschrift hört, etwa dass die Ansicht noch lädt.
  readonly describedBy?: string;
  readonly covered?: boolean;
  readonly onBack: () => void;
  readonly onLogo: () => void;
}) {
  const inAccess = useInOperatorAccess();
  return (
    <header className="top" inert={covered}>
      <button type="button" className="btn top__back" onClick={onBack} data-amend-back="">
        <BackIcon />
        <span className="top__label">Übersicht</span>
      </button>
      <BrandButton
        area="Annahme"
        onClick={onLogo}
        {...(inAccess ? { target: 'Zum Inhaber-Bereich' } : {})}
      />
      <h2
        id={titleId}
        ref={headingRef}
        tabIndex={-1}
        className="top__title"
        aria-describedby={describedBy}
      >
        <PenIcon />
        Bestellung {orderNumber} ändern
      </h2>
    </header>
  );
}
