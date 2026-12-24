import type { ReactNode } from 'react';
import type {
  IncompleteMenuItem,
  OrderingMenu,
  OrderingMenuItem,
  OrderingMenuVariant,
} from '@fluvo/schemas';
import {
  returnsText,
  unavailableText,
  useOutageCause,
  type OutageCause,
} from '../connectivity/outage-cause';
import { PlusIcon, TickIcon } from '../icons';
import { useInOperatorAccess } from '../operator/write-lock';
import { failureTitle, type LoadFailureKind } from '../orders/OverviewNotes';
import { formatCents } from '../orders/format';
import { missingItemCount } from '../menu-incomplete';
import { shownVariantName } from './line-choices';

// Karte der Seite „Neue Bestellung“ (Prototyp annahme-bestellung, Bausteine `.chips`, `.items`, `.item`):
// Kategorien als Umschalter, darunter ihre Artikel mit Nummer und je Größe einem Knopf mit Kartenpreis —
// ein Tipp nimmt eine Position auf. Die gewählte Kategorie trägt ein Häkchen (nicht nur die Fläche). Ein
// Artikel „aus“ bleibt sichtbar und nennt den Grund als Wort; seine Knöpfe sind `aria-disabled` und
// bleiben erreichbar (nie stumm deaktiviert). Der Kartenpreis ist ein Wert der Karte vom Server, keine
// Summe. Artikel, die wegen unvollständiger Pflege fehlen, nennt ein Hinweis mit ihrer Anzahl. Laden und
// Fehler sagt die Seite über ihre bleibende Live-Region an (`menuAnnouncement`), nicht dieser Teil:
// ein Knoten, der schon mit Text entsteht, wird nicht verlässlich angesagt. Welche Kategorie gewählt ist,
// hält die Seite (die Suche führt von einem Treffer „momentan aus“ zu dessen Kategorie). Ein angetippter
// Artikel „momentan aus“ nennt unter seiner Zeile, was zu tun ist (Prototyp `blockedHint`).

export type MenuState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly menu: OrderingMenu }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  // Sitzung abgelaufen: die Anmeldung übernimmt, hier steht nichts mehr.
  | { readonly kind: 'expired' };

export const UNAVAILABLE_TEXT = 'momentan aus';

// Sichtbarer Grund unter einem angetippten Artikel „momentan aus“ (Prototyp `blockedHint`).
export function unavailableHint(item: Pick<OrderingMenuItem, 'name'>): string {
  return `${item.name} ist ${UNAVAILABLE_TEXT}. Eine Alternative anbieten.`;
}

// Offline nicht geladen: neu laden hilft nicht, nach der Rückkehr lädt die Seite selbst neu.
// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier.
export function menuOfflineText(withPaper: boolean, cause: OutageCause): string {
  const lead = unavailableText('Karte', cause);
  return withPaper
    ? `${lead} — auf Papier aufnehmen.`
    : `${lead}. Sie lädt, ${returnsText(cause)}.`;
}

export function menuAnnouncement(
  state: MenuState,
  offline: boolean,
  withPaper: boolean,
  cause: OutageCause,
): string {
  if (state.kind === 'loading') return 'Karte wird geladen…';
  if (state.kind === 'failed') {
    if (offline) return menuOfflineText(withPaper, cause);
    return `${failureTitle(state.failure)}. Die Karte ließ sich nicht laden.`;
  }
  return '';
}

export function itemLabel(item: Pick<OrderingMenuItem, 'item_number' | 'name'>): string {
  return item.item_number === null ? item.name : `${item.item_number} ${item.name}`;
}

export function MenuPanel({
  state,
  offline = false,
  chosenCategoryId,
  blockedItemId,
  onChooseCategory,
  onAdd,
  onRetry,
}: {
  readonly state: MenuState;
  // Keine Verbindung: statt „Erneut versuchen“ der Satz zum Papier.
  readonly offline?: boolean;
  readonly chosenCategoryId: string | null;
  readonly blockedItemId: string | null;
  readonly onChooseCategory: (id: string) => void;
  readonly onAdd: (item: OrderingMenuItem, variant: OrderingMenuVariant) => void;
  readonly onRetry: () => void;
}) {
  const withPaper = !useInOperatorAccess();
  const cause = useOutageCause();
  if (state.kind === 'loading') {
    return <p className="menu__state">Karte wird geladen…</p>;
  }
  if (state.kind === 'expired') return null;
  if (state.kind === 'failed' && offline) {
    return <p className="menu__state">{menuOfflineText(withPaper, cause)}</p>;
  }
  if (state.kind === 'failed') {
    return (
      <div className="menu__state">
        <p>
          <b>{failureTitle(state.failure)}.</b> Die Karte ließ sich nicht laden.
        </p>
        <button type="button" className="btn btn--primary" data-refocus="menu" onClick={onRetry}>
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
      <MenuCategories
        menu={state.menu}
        chosenId={chosenCategoryId}
        blockedItemId={blockedItemId}
        onChoose={onChooseCategory}
        onAdd={onAdd}
      />
    </>
  );
}

function MenuCategories({
  menu,
  chosenId,
  blockedItemId,
  onChoose,
  onAdd,
}: {
  readonly menu: OrderingMenu;
  readonly chosenId: string | null;
  readonly blockedItemId: string | null;
  readonly onChoose: (id: string) => void;
  readonly onAdd: (item: OrderingMenuItem, variant: OrderingMenuVariant) => void;
}) {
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
              data-category-id={candidate.id}
              onClick={() => onChoose(candidate.id)}
            >
              {chosen ? <TickIcon /> : null}
              {candidate.name}
            </button>
          );
        })}
      </div>
      <ul className="items" aria-label={category.name}>
        {category.items.map((item) => (
          <ItemRow
            key={item.id}
            item={item}
            onAdd={onAdd}
            blocked={
              item.id === blockedItemId ? (
                <p className="blocked item__blocked">{unavailableHint(item)}</p>
              ) : null
            }
          />
        ))}
      </ul>
    </div>
  );
}

// Eine Zeile der Karte oder der Suchtreffer. `blocked`: der Hinweis unter einem angetippten Artikel
// „momentan aus“ (in der Suche mit dem Weg zur Kategorie).
export function ItemRow({
  item,
  onAdd,
  blocked = null,
}: {
  readonly item: OrderingMenuItem;
  readonly onAdd: (item: OrderingMenuItem, variant: OrderingMenuVariant) => void;
  readonly blocked?: ReactNode;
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
            {/* Der Einheitspreis heißt nicht „Standard“ (ADR 0054/0055). */}
            {shownVariantName(variant.name) === null ? null : `${variant.name} `}
            {formatCents(variant.price_cents)}
            {item.available ? ' ' : null}
            <span className="visually-hidden">
              {item.available ? 'aufnehmen' : `, ${UNAVAILABLE_TEXT}`}
            </span>
          </button>
        ))}
      </span>
      {blocked}
    </li>
  );
}
