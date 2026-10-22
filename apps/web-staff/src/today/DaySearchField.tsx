import { useId, type KeyboardEvent, type RefObject } from 'react';
import { CloseIcon, SearchIcon } from '../icons';

// Suchfeld der Seite „Heute“ (Prototyp annahme-heute, Baustein `.search`): sichtbare Beschriftung,
// „Suchen“ auf der Bildschirmtastatur, ohne Autovervollständigen und Rechtschreibprüfung — der Begriff
// ist oft ein Name oder eine Rufnummer und gehört in keinen Speicher des Browsers; ohne Autokorrektur und
// Großschreibung am Anfang. Das Feld bleibt beim
// Tippen und Neuladen dasselbe Element (Fokus und Cursor bleiben). „Suche leeren“ erscheint nur bei
// Inhalt; Escape leert ebenso.

export const SEARCH_LABEL = 'Suchen · Nummer, Name, Straße oder Ende der Rufnummer';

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
        {SEARCH_LABEL}
      </label>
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
          placeholder="z. B. 0410 oder Probestraße"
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
    </div>
  );
}
