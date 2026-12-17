import { useId, type KeyboardEvent, type RefObject } from 'react';
import { CloseIcon, SearchIcon } from '../icons';
import { ACCESS_REASON_ID, useWriteLock } from '../operator/write-lock';

// Suchfeld der Seite „Heute“ (Prototyp annahme-heute, Baustein `.search`): sichtbare Beschriftung,
// „Suchen“ auf der Bildschirmtastatur, ohne Autovervollständigen und Rechtschreibprüfung — der Begriff
// ist oft ein Name oder eine Rufnummer und gehört in keinen Speicher des Browsers; ohne Autokorrektur und
// Großschreibung am Anfang. Das Feld bleibt beim
// Tippen und Neuladen dasselbe Element (Fokus und Cursor bleiben). „Suche leeren“ erscheint nur bei
// Inhalt; Escape leert ebenso. Die Beschriftung ist nur das Wort, was durchsucht wird, steht kurz im Feld;
// Vorleser hören den ganzen Umfang als Beschreibung, denn der Platzhalter ist weg, sobald getippt wird.
//
// Im Betreiber-Zugriff (ADR 0075) sucht die Seite nur in der geladenen Liste: Das Ende der Rufnummer sucht der Server
// über eine ändernde Anfrage (POST), die ihm verwehrt ist. Das steht als Hinweis unter dem Feld, statt still zu fehlen;
// den Grund nennt der Balken des Zugriffs.

export function DaySearchField({
  query,
  inputRef,
  onChange,
  onClear,
}: {
  readonly query: string;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (query: string) => void;
  readonly onClear: () => void;
}) {
  const id = useId();
  const scopeId = useId();
  const lockId = useId();
  const lock = useWriteLock();
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Während einer Eingabe mit Kompositionshilfe (z. B. Akzente) gehört Escape der Hilfe.
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || query === '') return;
    // Sonst leert der Browser das Suchfeld selbst, ohne Ansage und ohne die Liste neu zu filtern.
    event.preventDefault();
    onClear();
  };
  return (
    // Such-Landmarke: Vorleser springen direkt hierher.
    <div className="search day__search" role="search" aria-label="Bestellungen durchsuchen">
      <label className="field__label" htmlFor={id}>
        Suchen
      </label>
      <span id={scopeId} className="visually-hidden">
        {lock === null
          ? 'Nummer, Name, Straße oder Ende der Rufnummer'
          : 'Nummer, Name oder Straße'}
      </span>
      <div className="search__box">
        <SearchIcon />
        <input
          ref={inputRef}
          id={id}
          className="search__input"
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={lock === null ? 'Nummer, Name, Straße, Rufnummer' : 'Nummer, Name, Straße'}
          aria-describedby={lock === null ? scopeId : `${scopeId} ${lockId} ${ACCESS_REASON_ID}`}
          value={query}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {query !== '' ? (
          <button type="button" className="btn search__clear" onClick={onClear}>
            <CloseIcon />
            <span className="visually-hidden">Suche leeren</span>
          </button>
        ) : null}
      </div>
      {/* Ein Hinweis, keine Störung: Warum, steht im Balken des Zugriffs. */}
      {lock === null ? null : (
        <p className="field__hint" id={lockId}>
          Rufnummer nicht durchsucht.
        </p>
      )}
    </div>
  );
}
