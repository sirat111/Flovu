import type { Ref } from 'react';
import { BackIcon, ListIcon, PlusIcon } from '../icons';
import { withoutReload } from '../link-click';
import { pathForOwnerView } from '../view-url';
import { ActButton } from './ActButton';
import { CATEGORIES_KEY, PAGE_TITLE_KEY } from './menu-page';
import { PageAccessReason } from '../operator/write-lock';

export const NEW_ITEM_KEY = 'new-item';

interface MenuTitleProps {
  readonly headingRef: Ref<HTMLHeadingElement>;
  // Gesetzt: oben steht der Weg zurück zur Übersicht des Bereichs.
  readonly onShowOverview: (() => void) | undefined;
  // `null`: kein Zähler, solange die Karte fehlt oder leer ist.
  readonly count: { readonly items: number; readonly off: number } | null;
}

// Kopf der Seite „Speisekarte“: Rückweg, Überschrift (Fokusziel beim Öffnen) und Zähler.
export function MenuTitle({ headingRef, onShowOverview, count }: MenuTitleProps) {
  return (
    <>
      <div className="page__title">
        {onShowOverview === undefined ? null : (
          <a
            className="btn page__back"
            href={pathForOwnerView('overview')}
            onClick={withoutReload(onShowOverview)}
          >
            <BackIcon />
            Übersicht
          </a>
        )}
        <h1 ref={headingRef} tabIndex={-1} data-focus-key={PAGE_TITLE_KEY}>
          Speisekarte
        </h1>
        {count === null ? null : (
          <p className="page__sub">
            {count.items} Artikel{count.off > 0 ? ` · ${count.off} momentan aus` : ''}
          </p>
        )}
      </div>
      <PageAccessReason />
    </>
  );
}

interface MenuHeadActionsProps {
  readonly newWhy: string | null;
  readonly onBlocked: (why: string) => void;
  readonly onCategories: () => void;
  readonly onNewItem: () => void;
}

// Ansehen geht immer, auch ohne Verbindung; gesperrt sind dann nur die Änderungen im Blatt.
export function MenuHeadActions({
  newWhy,
  onBlocked,
  onCategories,
  onNewItem,
}: MenuHeadActionsProps) {
  return (
    <div className="panel__acts">
      <ActButton
        label="Kategorien"
        icon={<ListIcon />}
        popup
        why={null}
        focusKey={CATEGORIES_KEY}
        counts={() => true}
        onBlocked={onBlocked}
        onPress={onCategories}
      />
      <ActButton
        label="Neuer Artikel"
        kind="primary"
        icon={<PlusIcon />}
        popup
        why={newWhy}
        focusKey={NEW_ITEM_KEY}
        counts={() => true}
        onBlocked={onBlocked}
        onPress={onNewItem}
      />
    </div>
  );
}
