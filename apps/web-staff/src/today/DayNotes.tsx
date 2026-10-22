import type { IncompleteOrderListItem } from '@fluvo/schemas';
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
