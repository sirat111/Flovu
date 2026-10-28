import { useState } from 'react';
import type {
  IncompleteMenuItem,
  OrderingMenu,
  OrderingMenuItem,
  OrderingMenuVariant,
} from '@fluvo/schemas';
import { PlusIcon, TickIcon } from '../icons';
import { failureTitle, type LoadFailureKind } from '../orders/OverviewNotes';
import { formatCents } from '../orders/format';

// Karte der Seite „Neue Bestellung“ (Prototyp annahme-bestellung, Bausteine `.chips`, `.items`, `.item`):
// Kategorien als Umschalter, darunter ihre Artikel mit Nummer und je Größe einem Knopf mit Kartenpreis —
// ein Tipp nimmt eine Position auf. Die gewählte Kategorie trägt ein Häkchen (nicht nur die Fläche). Ein
// Artikel „aus“ bleibt sichtbar und nennt den Grund als Wort; seine Knöpfe sind `aria-disabled` und
// bleiben erreichbar (nie stumm deaktiviert). Der Kartenpreis ist ein Wert der Karte vom Server, keine
// Summe. Artikel, die wegen unvollständiger Pflege fehlen, nennt ein Hinweis mit ihrer Anzahl. Laden und
// Fehler sagt die Seite über ihre bleibende Live-Region an (`menuAnnouncement`), nicht dieser Teil:
// ein Knoten, der schon mit Text entsteht, wird nicht verlässlich angesagt.

export type MenuState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly menu: OrderingMenu }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  // Sitzung abgelaufen: die Anmeldung übernimmt, hier steht nichts mehr.
  | { readonly kind: 'expired' };

export const UNAVAILABLE_TEXT = 'momentan aus';

// Nur ganz fehlende Artikel zählen; ein fehlendes Extra lässt den Artikel auf der Karte.
const MISSING_ITEM_PROBLEMS: ReadonlySet<IncompleteMenuItem['problem']> = new Set([
  'no_size',
  'invalid_item',
  'invalid_category',
]);

function missingItemCount(menu: OrderingMenu): number {
  return new Set(
    menu.incomplete
      .filter((entry) => MISSING_ITEM_PROBLEMS.has(entry.problem))
      .map((entry) => entry.item_id),
  ).size;
}

export function menuAnnouncement(state: MenuState): string {
  if (state.kind === 'loading') return 'Karte wird geladen…';
  if (state.kind === 'failed') {
    return `${failureTitle(state.failure)}. Die Karte ließ sich nicht laden.`;
  }
  return '';
}

export function itemLabel(item: Pick<OrderingMenuItem, 'item_number' | 'name'>): string {
  return item.item_number === null ? item.name : `${item.item_number} ${item.name}`;
}

export function MenuPanel({
  state,
  onAdd,
  onRetry,
}: {
  readonly state: MenuState;
  readonly onAdd: (item: OrderingMenuItem, variant: OrderingMenuVariant) => void;
  readonly onRetry: () => void;
}) {
  if (state.kind === 'loading') {
    return <p className="menu__state">Karte wird geladen…</p>;
  }
  if (state.kind === 'expired') return null;
  if (state.kind === 'failed') {
    return (
      <div className="menu__state">
        <p>
          <b>{failureTitle(state.failure)}.</b> Die Karte ließ sich nicht laden.
        </p>
        <button type="button" className="btn btn--primary" onClick={onRetry}>
          Erneut versuchen
        </button>
      </div>
    );
  }
  const missing = missingItemCount(state.menu);
  return (
    <>
      {missing === 0 ? null : (
        <p className="menu__hint">
          {missing === 1 ? '1 Artikel fehlt' : `${missing} Artikel fehlen`} wegen unvollständiger
          Pflege der Karte.
        </p>
      )}
      <MenuCategories menu={state.menu} onAdd={onAdd} />
    </>
  );
}

function MenuCategories({
  menu,
  onAdd,
}: {
  readonly menu: OrderingMenu;
  readonly onAdd: (item: OrderingMenuItem, variant: OrderingMenuVariant) => void;
}) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const category =
    menu.categories.find((candidate) => candidate.id === chosenId) ?? menu.categories[0];
  if (category === undefined) {
    return <p className="menu__state">Auf der Karte steht noch kein Artikel.</p>;
  }
  return (
    <div className="results">
      <div className="chips menu__chips" role="group" aria-label="Kategorie">
        {menu.categories.map((candidate) => {
          const chosen = candidate.id === category.id;
          return (
            <button
              key={candidate.id}
              type="button"
              className="btn"
              aria-pressed={chosen}
              onClick={() => setChosenId(candidate.id)}
            >
              {chosen ? <TickIcon /> : null}
              {candidate.name}
            </button>
          );
        })}
      </div>
      <ul className="items" aria-label={category.name}>
        {category.items.map((item) => (
          <ItemRow key={item.id} item={item} onAdd={onAdd} />
        ))}
      </ul>
    </div>
  );
}

function ItemRow({
  item,
  onAdd,
}: {
  readonly item: OrderingMenuItem;
  readonly onAdd: (item: OrderingMenuItem, variant: OrderingMenuVariant) => void;
}) {
  return (
    <li className={item.available ? 'item' : 'item item--off'}>
      <span className="item__no">{item.item_number ?? ''}</span>
      <span className="item__name">
        {item.name}
        {item.available ? null : <span className="item__state">{UNAVAILABLE_TEXT}</span>}
      </span>
      <span className="item__acts">
        {item.variants.map((variant) => (
          // Der sichtbare Text (Größe, Preis) steht zusammenhängend im Namen (WCAG 2.5.3); davor Nummer
          // und Name des Artikels, damit der Knopf auch allein (Liste der Knöpfe) eindeutig ist.
          <button
            key={variant.id}
            type="button"
            className="btn"
            aria-disabled={item.available ? undefined : true}
            onClick={() => onAdd(item, variant)}
          >
            {/* Leerzeichen als eigene Textknoten: der Name einer Kind-Fläche wird ohne Rand gebildet. */}
            <span className="visually-hidden">{itemLabel(item)},</span> <PlusIcon />
            {variant.name} {formatCents(variant.price_cents)}
            {item.available ? ' ' : null}
            <span className="visually-hidden">
              {item.available ? 'aufnehmen' : `, ${UNAVAILABLE_TEXT}`}
            </span>
          </button>
        ))}
      </span>
    </li>
  );
}
