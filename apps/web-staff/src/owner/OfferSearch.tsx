import { useEffect, useRef, type ReactNode } from 'react';
import { SearchIcon } from '../icons';
import { MAX_HITS } from './offer-menu';
import { KEYS } from './offer-sheet-text';

// Suchfeld im Blatt „Angebot“ nach Nummer oder Name. Die Trefferzahl wird erst nach einer kurzen Pause angesagt, nie
// mit dem Suchbegriff; Escape leert zuerst die Suche, erst das nächste Escape verlässt das Blatt. Wurde in der Pause
// schon etwas anderes angesagt (hinzugefügt, eine Ablehnung des Servers), entfällt die Trefferzahl: Sie käme sonst
// verspätet und verdrängte die neuere Ansage.

const HIT_PAUSE_MS = 400;

export function OfferSearch({
  id,
  label,
  hint,
  query,
  hits,
  errorId,
  onQuery,
  say,
  lastSaidId,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly query: string;
  // Wie viele Gerichte der Begriff trifft.
  readonly hits: number;
  // Fehler, der zum Suchfeld gehört (etwa „mindestens ein Gericht“).
  readonly errorId: string | null;
  readonly onQuery: (query: string) => void;
  readonly say: (text: string) => void;
  // Nummer der letzten Ansage des Blatts.
  readonly lastSaidId: () => number;
}) {
  const latestRef = useRef({ hits, say, lastSaidId });
  useEffect(() => {
    latestRef.current = { hits, say, lastSaidId };
  });
  useEffect(() => {
    if (query.trim() === '') return undefined;
    const saidAtQuery = latestRef.current.lastSaidId();
    const timer = setTimeout(() => {
      const { hits: count, say: tell, lastSaidId: saidNow } = latestRef.current;
      if (saidNow() !== saidAtQuery) return;
      tell(count === 0 ? 'Kein Treffer' : `${count} Treffer`);
    }, HIT_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [query]);
  return (
    <div className="search">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="search__box">
        <SearchIcon />
        <input
          className="search__input"
          id={id}
          type="search"
          data-focus-key={KEYS.search}
          placeholder="Nummer oder Name"
          autoComplete="off"
          value={query}
          aria-describedby={[`${id}-hint`, ...(errorId === null ? [] : [errorId])].join(' ')}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || query === '') return;
            event.preventDefault();
            event.stopPropagation();
            onQuery('');
            say('Suche geleert.');
          }}
        />
      </div>
      <p className="field__hint" id={`${id}-hint`}>
        {hint}
      </p>
    </div>
  );
}

// Die Treffer, begrenzt; mehr stehen nicht da, der Hinweis bittet ums Eingrenzen.
export function HitList<T extends { readonly id: string }>({
  label,
  hits,
  row,
}: {
  readonly label: string;
  readonly hits: readonly T[];
  readonly row: (hit: T) => ReactNode;
}) {
  if (hits.length === 0) return <p className="panel__hint">Nichts gefunden.</p>;
  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- `list-style: none` lässt manche Vorleser die Liste sonst fallen */}
      <ul className="setrows opicks" role="list" aria-label={label}>
        {hits.slice(0, MAX_HITS).map(row)}
      </ul>
      {hits.length > MAX_HITS ? (
        <p className="panel__hint">{`${MAX_HITS} von ${hits.length} Treffern. Bitte genauer suchen.`}</p>
      ) : null}
    </>
  );
}
