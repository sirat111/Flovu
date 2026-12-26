import { useId } from 'react';
import { Note } from '../live/LiveNotes';
import { SheetNote } from '../live/SheetLiveNote';
import { useAccessEndIn } from './access-end';

// Im Blatt: Der Betreiber-Zugriff endet gleich (`AccessEndScope`). Jeder modale Dialog trägt sie einmal, meist über
// `SheetHeadRow`. Sie steht, wo es sonst klingelt; im Zugriff gibt es keine Live-Meldung (ADR 0075).
export function SheetAccessEnd() {
  const end = useAccessEndIn(useId());
  return end === null ? null : (
    <>
      {end.shown === null ? null : (
        <SheetNote>
          <Note title={end.shown} />
        </SheetNote>
      )}
      <p className="visually-hidden" role="alert">
        {end.said}
      </p>
    </>
  );
}
