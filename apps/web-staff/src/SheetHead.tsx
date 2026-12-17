import { useRef, type RefObject } from 'react';
import { SheetLiveNote } from './live/SheetLiveNote';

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
      <div className="sheet__head">
        <h2 id={titleId} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {onBack === undefined ? null : (
          <button type="button" className="btn sheet__close" onClick={onBack}>
            Zurück
          </button>
        )}
      </div>
      <SheetLiveNote headingRef={heading} />
    </>
  );
}
