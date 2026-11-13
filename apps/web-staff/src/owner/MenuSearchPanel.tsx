import type { ReactNode } from 'react';
import type { OrderingMenu } from '@fluvo/schemas';
import { SearchIcon, TickIcon } from '../icons';

interface MenuSearchPanelProps {
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly categories: OrderingMenu['categories'];
  // `null`: alle Kategorien.
  readonly categoryId: string | null;
  readonly onCategory: (id: string | null) => void;
  // Artikel, die wegen unvollständiger Pflege nicht auf der Karte stehen.
  readonly missing: number;
  // Die Kopfknöpfe neben dem Suchfeld.
  readonly actions: ReactNode;
}

// Bereich „Suchen und filtern“ über der Liste: Suchfeld, Kategorie-Chips und der Hinweis auf fehlende Artikel.
export function MenuSearchPanel({
  query,
  onQuery,
  categories,
  categoryId,
  onCategory,
  missing,
  actions,
}: MenuSearchPanelProps) {
  return (
    <section className="panel" aria-label="Suchen und filtern">
      <div className="panel__head">
        <div className="search card-search">
          <div className="search__box">
            <SearchIcon />
            <input
              className="search__input"
              type="search"
              aria-label="Artikel suchen"
              placeholder="Name oder Nummer"
              autoComplete="off"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
            />
          </div>
        </div>
        {actions}
      </div>
      <div className="chips" role="group" aria-label="Kategorie">
        {[{ id: null, name: 'Alle' }, ...categories].map((category) => {
          const on = categoryId === category.id;
          return (
            <button
              key={category.id ?? 'all'}
              type="button"
              className="btn"
              aria-pressed={on}
              onClick={() => onCategory(category.id)}
            >
              {on ? <TickIcon /> : null}
              {category.name}
            </button>
          );
        })}
      </div>
      {missing === 0 ? null : (
        <p className="panel__hint">
          {missing === 1 ? '1 Artikel fehlt' : `${missing} Artikel fehlen`} wegen unvollständiger
          Pflege der Karte.
        </p>
      )}
    </section>
  );
}
