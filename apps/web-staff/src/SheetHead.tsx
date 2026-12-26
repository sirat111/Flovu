import { useRef, type ReactNode, type RefObject } from 'react';
import { SheetLiveNote } from './live/SheetLiveNote';
import { SheetAccessEnd } from './operator/SheetAccessEnd';
import { SheetAccessReason } from './operator/write-lock';

// Kopfzeile eines Blatts (Überschrift, Schließen) und darunter, im Betreiber-Zugriff, der Grund der Sperre (ADR 0075);
// der steht so in jedem Blatt genau einmal und an derselben Stelle. Endet der Zugriff gleich, steht auch das hier.
export function SheetHeadRow({
  children,
  hidden = false,
}: {
  readonly children: ReactNode;
  // Das Blatt ist gerade ausgeblendet: Dann sagt etwas anderes, dass der Zugriff endet.
  readonly hidden?: boolean;
}) {
  return (
    <>
      <div className="sheet__head">{children}</div>
      <SheetAccessReason />
      {hidden ? null : <SheetAccessEnd />}
    </>
  );
}

// Kopf eines Blatts: Überschrift, „Zurück“ (wenn das Blatt so schließt) und der Hinweis, wenn es klingelt.
export function SheetHead({
  titleId,
  title,
  headingRef,
  onBack,
}: {
  readonly titleId: string;
  readonly title: string;
  // Wenn das Blatt seine Überschrift selbst fokussiert.
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  readonly onBack?: () => void;
}) {
  const ownRef = useRef<HTMLHeadingElement>(null);
  const heading = headingRef ?? ownRef;
  return (
    <>
      <SheetHeadRow>
        <h2 id={titleId} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {onBack === undefined ? null : (
          <button type="button" className="btn sheet__close" onClick={onBack}>
            Zurück
          </button>
        )}
      </SheetHeadRow>
      <SheetLiveNote headingRef={heading} />
    </>
  );
}
