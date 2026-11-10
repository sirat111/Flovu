import { useId } from 'react';
import { RELOAD_FAILED_DETAIL } from '../connectivity/outage-notice';
import { NoteIcon } from '../icons';
import { CannotShowNote } from '../orders/OverviewNotes';

// Hinweise über der Tabelle: gekürzte Liste und, nur mit ihrer Anzahl, unvollständig gespeicherte Bestellungen
// (ADR 0041, Ergänzung 2026-11-10): Nummer und Beenden liegen beim Inhaber.
export function DayNotes({
  truncated,
  incompleteCount,
}: {
  readonly truncated: boolean;
  readonly incompleteCount: number;
}) {
  if (!truncated && incompleteCount === 0) return null;
  return (
    <div className="notes">
      {truncated ? (
        <div className="note note--warning">
          <NoteIcon />
          <div>
            <b>Liste gekürzt.</b>
            <span>Ältere Bestellungen von heute sind ausgeblendet.</span>
          </div>
        </div>
      ) : null}
      {incompleteCount > 0 ? <CannotShowNote count={incompleteCount} /> : null}
    </div>
  );
}

// Ein Neuladen ist gescheitert, die geladene Liste steht noch (online; offline nennt der Papier-Hinweis
// den Stand). Ruhiger benannter Bereich wie „Liste nicht aktuell.“ in der Übersicht, ohne Live-Region:
// angesagt wird das Ergebnis eines Tipps auf „Neu laden“ in der Region der Seite. Der Titel nennt den
// Stand mit Uhrzeit.
export function ReloadFailedNote({ title }: { readonly title: string }) {
  const titleId = useId();
  const detailId = useId();
  return (
    <div className="notes">
      <div
        className="note note--warning"
        role="group"
        aria-labelledby={titleId}
        aria-describedby={detailId}
      >
        <NoteIcon />
        <div>
          <b id={titleId}>{title}</b>
          <span id={detailId}>{RELOAD_FAILED_DETAIL}</span>
        </div>
      </div>
    </div>
  );
}
