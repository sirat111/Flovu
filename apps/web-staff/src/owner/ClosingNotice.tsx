import { NoteIcon } from '../icons';
import type { Notice } from './closing-notices';

// Die Meldung nach Abschließen und Wieder-Öffnen, sichtbar und angesagt. Der Bereich für Ergebnisse steht auch leer da:
// Einer, der erst mit der Meldung entsteht, bleibt beim Vorleser oft stumm. Ein Fehler unterbricht mit `alert`.
export function ClosingNotice({ notice }: { readonly notice: Notice | null }) {
  const isError = notice?.tone === 'error';
  const note =
    notice === null ? null : (
      <div
        className={isError ? 'note note--error' : 'note note--info'}
        role={isError ? 'alert' : undefined}
      >
        <NoteIcon />
        <div>
          <b>{notice.title}</b>
          {notice.detail === undefined ? null : <span>{notice.detail}</span>}
        </div>
      </div>
    );
  return (
    <>
      <div className="closing__result" role="status">
        {isError ? null : note}
      </div>
      {isError ? note : null}
    </>
  );
}
