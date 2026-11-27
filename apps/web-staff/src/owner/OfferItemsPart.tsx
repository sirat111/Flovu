import { useMemo, useState } from 'react';
import type { OwnerOffer } from '@fluvo/schemas';
import { TickIcon } from '../icons';
import { ActButton } from './ActButton';
import { pricesText } from './menu-text';
import { addItem, removeItem, setItemSize, type ChosenItem, type OfferForm } from './offer-form';
import { dishLabel, dishShort, matchesQuery, type PickItem, type PickMenu } from './offer-menu';
import { itemErrorKey, itemSizeKey, KEYS, unpickKey, type PickWording } from './offer-sheet-text';
import { neighbourKeys, nextHitKey, type SheetControls } from './offer-sheet-controls';
import { HitList, OfferSearch } from './OfferSearch';
import { PickGroupTitle } from './PickGroupTitle';
import { RadioChips } from './RadioChips';

// „Einzelne Gerichte“ im Blatt „Angebot“: Suche über die ganze Karte nach Nummer oder Name, eingegrenzt mit einer
// Kategorie; die gewählten Gerichte stehen immer oben, je Gericht „Jede Größe“ oder bestimmte Größen — nur die, für
// die es einen Preis hat. Ohne geladene Karte stehen die Gerichte mit Nummer, Name und Größen aus dem Angebot da; Größen
// wählen geht dann erst mit der Karte.

const ALL = 'all';

const hitsText = (count: number) => (count === 0 ? 'Kein Treffer' : `${count} Treffer`);

function hitsOf(menu: PickMenu | null, filter: string | null, query: string): PickItem[] {
  return (menu?.items ?? []).filter(
    (item) => (filter === null || item.categoryId === filter) && matchesQuery(item, query),
  );
}

export function OfferItemsPart({
  c,
  form,
  base,
  menu,
  notes,
  wording,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly base: OwnerOffer | null;
  readonly menu: PickMenu | null;
  readonly notes: Readonly<Record<string, string>>;
  readonly wording: PickWording;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<string | null>(null);
  const head = `${c.ids}-items`;
  const itemsError = form.errors.fields.items;
  const chosen = new Set(form.items.map((item) => item.itemId));
  const searching = query.trim() !== '' || filter !== null;
  const hits = useMemo(() => hitsOf(menu, filter, query), [menu, filter, query]);
  const add = (id: string) => {
    if (!c.edit((f) => addItem(f, id))) return;
    c.say(`${dishShort(c.dishOf(id))} hinzugefügt, jede Größe.`);
    c.requestFocus(nextHitKey(hits, id, (other) => !chosen.has(other), KEYS.search));
  };
  const remove = (id: string) => {
    if (!c.edit((f) => removeItem(f, id))) return;
    c.say(`${dishShort(c.dishOf(id))} entfernt.`);
    const order = form.items.map((item) => item.itemId);
    c.requestFocus(neighbourKeys(order, id, unpickKey, KEYS.chosenHead));
  };
  return (
    <>
      <div className="sheet__group">
        <PickGroupTitle as={wording.heading} id={head} focusKey={KEYS.chosenHead}>
          {`${wording.chosenTitle} · ${form.items.length}`}
        </PickGroupTitle>
        {form.items.length === 0 ? (
          <p className="panel__hint">Noch keins gewählt.</p>
        ) : (
          // eslint-disable-next-line jsx-a11y/no-redundant-roles -- `list-style: none` lässt manche Vorleser die Liste sonst fallen
          <ul className="setrows opicks" role="list" aria-labelledby={head}>
            {form.items.map((item) => (
              <ChosenRow
                key={item.itemId}
                c={c}
                chosen={item}
                menu={menu}
                base={base}
                error={form.errors.items[item.itemId]}
                saved={notes[item.itemId]}
                onRemove={() => remove(item.itemId)}
              />
            ))}
          </ul>
        )}
        {itemsError === undefined ? null : (
          <p className="field__error" id={`${head}-err`}>
            {itemsError}
          </p>
        )}
        {wording.chosenHint === null ? null : <p className="panel__hint">{wording.chosenHint}</p>}
      </div>
      {menu === null ? null : (
        <div className="sheet__group">
          <OfferSearch
            id={`${c.ids}-search`}
            label="Gericht hinzufügen"
            hint="Sucht in der ganzen Karte nach Nummer oder Name."
            query={query}
            hits={hits.length}
            errorId={itemsError === undefined ? null : `${head}-err`}
            onQuery={setQuery}
            say={c.say}
            lastSaidId={c.lastSaidId}
          />
          <CategoryFilter
            c={c}
            menu={menu}
            filter={filter}
            onFilter={(next) => {
              setFilter(next);
              c.say(hitsText(hitsOf(menu, next, query).length));
            }}
          />
          {searching ? (
            <HitList
              label="Treffer"
              hits={hits}
              row={(item) => (
                <HitRow
                  key={item.id}
                  c={c}
                  item={item}
                  categoryName={menu.categories.find((x) => x.id === item.categoryId)?.name ?? ''}
                  chosen={chosen.has(item.id)}
                  onAdd={() => add(item.id)}
                />
              )}
            />
          ) : null}
        </div>
      )}
    </>
  );
}

// Eine Kategorie zur Zeit oder alle: Einfachwahl mit sichtbarer Beschriftung.
function CategoryFilter({
  c,
  menu,
  filter,
  onFilter,
}: {
  readonly c: SheetControls;
  readonly menu: PickMenu;
  readonly filter: string | null;
  readonly onFilter: (id: string | null) => void;
}) {
  const head = `${c.ids}-filter`;
  return (
    <div className="ofilter">
      <p className="field__label" id={head}>
        Nur in Kategorie
      </p>
      <RadioChips
        labelledBy={head}
        options={[{ id: ALL, name: 'Alle' }, ...menu.categories].map((category) => ({
          id: category.id,
          content: (on) => (
            <>
              {on ? <TickIcon /> : null}
              {category.name}
            </>
          ),
        }))}
        checked={filter ?? ALL}
        focusKeyOf={(id) => `filter-${id}`}
        counts={c.counts}
        onChoose={(id) => onFilter(id === ALL ? null : id)}
      />
    </div>
  );
}

function HitRow({
  c,
  item,
  categoryName,
  chosen,
  onAdd,
}: {
  readonly c: SheetControls;
  readonly item: PickItem;
  readonly categoryName: string;
  readonly chosen: boolean;
  readonly onAdd: () => void;
}) {
  return (
    <li className="setrow">
      <div className="setrow__main">
        <b>{dishLabel(item)}</b>
        <span>
          {chosen ? 'schon gewählt' : `${categoryName} · Karte ${pricesText(item.variants)}`}
        </span>
      </div>
      {chosen ? null : (
        <div className="setrow__acts">
          <ActButton
            label="Hinzufügen"
            srLabel={dishLabel(item)}
            why={c.lockedWhy}
            focusKey={`hit-${item.id}`}
            counts={c.counts}
            onBlocked={c.say}
            onPress={onAdd}
          />
        </div>
      )}
    </li>
  );
}

// Die gewählten Größen in Worten, aus dem Angebot (ohne Karte) bzw. der Karte.
function sizesText(chosen: ChosenItem, menu: PickMenu | null, base: OwnerOffer | null): string {
  if (chosen.sizes === null) return 'Jede Größe';
  return chosen.sizes
    .map(
      (id) =>
        base?.entries.find((e) => e.size?.id === id)?.size?.name ??
        menu?.categories.flatMap((x) => x.sizes).find((s) => s.id === id)?.name ??
        'Größe',
    )
    .join(', ');
}

function rowStatus(chosen: ChosenItem, menu: PickMenu | null, base: OwnerOffer | null): string {
  if (menu === null) {
    return `${sizesText(chosen, menu, base)} · Größen lassen sich erst mit der Karte ändern.`;
  }
  const item = menu.byId.get(chosen.itemId);
  return item === undefined
    ? 'steht nicht mehr auf der Karte'
    : `Karte ${pricesText(item.variants)}`;
}

function ChosenRow({
  c,
  chosen,
  menu,
  base,
  error,
  saved,
  onRemove,
}: {
  readonly c: SheetControls;
  readonly chosen: ChosenItem;
  readonly menu: PickMenu | null;
  readonly base: OwnerOffer | null;
  readonly error: string | undefined;
  // Der inzwischen anderswo gespeicherte Stand, wenn der Inhaber das Gericht anders geändert hat.
  readonly saved: string | undefined;
  readonly onRemove: () => void;
}) {
  const id = chosen.itemId;
  const label = dishLabel(c.dishOf(id));
  const errorId = `${c.ids}-isize-${id}-err`;
  const savedId = `${c.ids}-isize-${id}-saved`;
  const describedBy = [
    ...(error === undefined ? [] : [errorId]),
    ...(saved === undefined ? [] : [savedId]),
  ].join(' ');
  const sizes = menu?.byId.get(id)?.sizes ?? [];
  return (
    <li className="setrow opick">
      <div className="setrow__main">
        <b>{label}</b>
        <span>{rowStatus(chosen, menu, base)}</span>
      </div>
      <div className="setrow__acts">
        <ActButton
          label="Entfernen"
          srLabel={label}
          why={c.lockedWhy}
          {...(describedBy === '' ? {} : { describedBy })}
          focusKey={unpickKey(id)}
          counts={c.counts}
          onBlocked={c.say}
          onPress={onRemove}
        />
      </div>
      {sizes.length === 0 ? null : (
        <SizeChips
          c={c}
          chosen={chosen}
          label={label}
          sizes={sizes}
          errorId={error === undefined ? null : errorId}
          savedId={saved === undefined ? null : savedId}
        />
      )}
      {saved === undefined ? null : (
        <p className="field__hint" id={savedId}>
          {saved}
        </p>
      )}
      {error === undefined ? null : (
        <p className="field__error" id={errorId} tabIndex={-1} data-focus-key={itemErrorKey(id)}>
          {error}
        </p>
      )}
    </li>
  );
}

function SizeChips({
  c,
  chosen,
  label,
  sizes,
  errorId,
  savedId,
}: {
  readonly c: SheetControls;
  readonly chosen: ChosenItem;
  readonly label: string;
  readonly sizes: PickItem['sizes'];
  readonly errorId: string | null;
  readonly savedId: string | null;
}) {
  const id = chosen.itemId;
  const sizesId = `${c.ids}-isl-${id}`;
  const order = sizes.map((s) => s.id);
  return (
    <div className="opick__sizes">
      <span className="visually-hidden" id={sizesId}>{`Größen für ${label}`}</span>
      <div
        className="chips"
        role="group"
        aria-labelledby={errorId === null ? sizesId : `${sizesId} ${errorId}`}
        aria-describedby={savedId ?? undefined}
      >
        {[{ id: null, name: 'Jede Größe' }, ...sizes].map((size) => {
          const on =
            size.id === null ? chosen.sizes === null : (chosen.sizes?.includes(size.id) ?? false);
          return (
            <button
              key={size.id ?? 'any'}
              type="button"
              className="btn"
              aria-pressed={on}
              data-focus-key={size.id === null ? itemSizeKey(id) : `isize-${id}-${size.id}`}
              onClick={(event) => {
                if (c.counts(event)) c.edit((f) => setItemSize(f, id, size.id, order));
              }}
            >
              {on ? <TickIcon /> : null}
              {size.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
