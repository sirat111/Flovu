import type { MaintenanceItem, OrderingMenu, OrderingMenuItem } from '@fluvo/schemas';
import { ActButton } from './ActButton';
import { WITHOUT_ALLERGENS } from './legal-text';
import { pricesText } from './menu-text';

interface MenuLanesProps {
  // Präfix der Überschriften-IDs; jede Kategorie benennt ihren Abschnitt.
  readonly searchId: string;
  readonly categories: OrderingMenu['categories'];
  // `null`: alle Kategorien.
  readonly categoryId: string | null;
  readonly query: string;
  // Allergene und Steuersatz je Gericht aus der Pflege-Lesung; `null`: (noch) nicht geladen.
  readonly facts: ReadonlyMap<string, MaintenanceItem> | null;
  readonly changeWhy: string | null;
  readonly onBlocked: (why: string) => void;
  readonly onToggle: (item: OrderingMenuItem) => void;
  readonly onEdit: (item: OrderingMenuItem) => void;
}

function matches(item: OrderingMenuItem, query: string): boolean {
  if (query === '') return true;
  return (
    item.name.toLocaleLowerCase('de-DE').includes(query) ||
    item.item_number?.toLocaleLowerCase('de-DE') === query
  );
}

// Die Liste je Kategorie nach Suche und Filter; passt nichts, sagt sie das.
export function MenuLanes({
  searchId,
  categories,
  categoryId,
  query,
  facts,
  changeWhy,
  onBlocked,
  onToggle,
  onEdit,
}: MenuLanesProps) {
  const queryText = query.trim().toLocaleLowerCase('de-DE');
  const visibleCategories = categories
    .filter((category) => categoryId === null || category.id === categoryId)
    .map((category) => ({
      category,
      items: category.items.filter((item) => matches(item, queryText)),
    }))
    .filter(({ items }) => items.length > 0);
  if (visibleCategories.length === 0) {
    return (
      <section className="panel">
        <p className="panel__hint" role="status">
          Nichts gefunden.
        </p>
      </section>
    );
  }
  return (
    <div className="page__lanes">
      {visibleCategories.map(({ category, items: shown }) => (
        <section key={category.id} className="lane" aria-labelledby={`${searchId}-${category.id}`}>
          <div className="lane__head">
            <h2 id={`${searchId}-${category.id}`}>{category.name}</h2>
            <span className="lane__count">{shown.length}</span>
          </div>
          <ul className="items">
            {shown.map((item) => (
              <li key={item.id} className={item.available ? 'item' : 'item item--off'}>
                <span className="item__no">{item.item_number ?? '–'}</span>
                <span className="item__name">
                  {item.name}
                  {item.available ? null : <span className="item__state">momentan aus</span>}
                  <span className="item__sub">{pricesText(item.variants)}</span>
                  {facts?.get(item.id)?.allergens.length === 0 ? (
                    <span className="item__sub">{WITHOUT_ALLERGENS}</span>
                  ) : null}
                </span>
                <div className="item__acts">
                  <ActButton
                    label={item.available ? 'Momentan aus' : 'Wieder an'}
                    srLabel={item.name}
                    why={changeWhy}
                    focusKey={`toggle-${item.id}`}
                    counts={() => true}
                    onBlocked={onBlocked}
                    onPress={() => onToggle(item)}
                  />
                  <button
                    type="button"
                    className="btn"
                    aria-haspopup="dialog"
                    data-focus-key={`edit-${item.id}`}
                    onClick={() => onEdit(item)}
                  >
                    Bearbeiten<span className="visually-hidden">: {item.name}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
