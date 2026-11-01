import { useId } from 'react';
import type { IncompleteOrderListItem } from '@fluvo/schemas';
import { RELOAD_FAILED_DETAIL } from '../connectivity/outage-notice';
import { NoteIcon } from '../icons';

// Hinweise über der Tabelle: gekürzte Liste und unvollständig gespeicherte Bestellungen. Nur Nummern,
// keine Personendaten (die schickt der Server für unvollständige Einträge gar nicht mit).
export function DayNotes({
  truncated,
  incomplete,
}: {
  readonly truncated: boolean;
  readonly incomplete: readonly IncompleteOrderListItem[];
}) {
  if (!truncated && incomplete.length === 0) return null;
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
      {incomplete.map((item) => (
        <div key={item.id} className="note note--warning">
          <NoteIcon />
          <div>
            <b>Bitte ansehen: Bestellung {item.order_number}</b>
            <span>Sie ist unvollständig gespeichert und steht deshalb nicht in der Liste.</span>
          </div>
        </div>
      ))}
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
