import type { ConnectionStatus } from '../connectivity/connectivity';
import { loadOutageText, outageCauseOf, type LoadSubject } from '../connectivity/outage-cause';
import { NoteIcon } from '../icons';

// Statt „Erneut versuchen“, solange eine Seite wegen des Ausfalls nicht laden kann: ein Satz, der die Ursache nennt
// (keine Verbindung oder Server gestört) und sagt, dass es von selbst weitergeht.
export function LoadOutageNote({
  subject,
  connection,
}: {
  readonly subject: LoadSubject;
  readonly connection: ConnectionStatus;
}) {
  return (
    <div className="note note--error" role="status">
      <NoteIcon />
      <div>
        <span>{loadOutageText(subject, outageCauseOf(connection))}</span>
      </div>
    </div>
  );
}
