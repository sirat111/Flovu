import { useMemo, useState } from 'react';
import { InfoIcon } from '../icons';
import { ActButton } from './ActButton';
import { pricesText } from './menu-text';
import { categoryChoice, exclude, unexclude, type OfferForm } from './offer-form';
import { byNumber, dishLabel, dishShort, matchesQuery, type PickMenu } from './offer-menu';
import { itemErrorKey, KEYS, unexcludeKey, type PickWording } from './offer-sheet-text';
import { neighbourKeys, nextHitKey, type SheetControls } from './offer-sheet-controls';
import { HitList, OfferSearch } from './OfferSearch';
import { PickGroupTitle } from './PickGroupTitle';

// Die Ausnahmen einer ganzen Kategorie im Blatt „Angebot“: Gerichte der Kategorie, die nicht dazugehören, nach Nummer;
// darunter die Suche nach Nummer oder Name in der Kategorie. Ohne geladene Karte stehen die Ausnahmen aus dem Angebot da
// und lassen sich wieder aufnehmen; neue gehen erst mit der Karte.

export function OfferExceptions({
  c,
  form,
  menu,
  wording,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly menu: PickMenu | null;
  readonly wording: PickWording;
}) {
  const [query, setQuery] = useState('');
  const { excluded } = categoryChoice(form);
  const head = `${c.ids}-ex`;
  const itemsError = form.errors.fields.items;
  const { dishOf } = c;
  const categoryName = menu?.categories.find((x) => x.id === form.categoryId)?.name;
  // Die Ausnahmen sind wenige; teuer ist nur, was die ganze Karte durchgeht.
  const rows = excluded.map((id) => ({ id, ...dishOf(id) })).sort(byNumber);
  const inCategory = useMemo(
    () => (menu?.items ?? []).filter((item) => item.categoryId === form.categoryId).sort(byNumber),
    [menu, form.categoryId],
  );
  const hits = useMemo(
    () => inCategory.filter((item) => matchesQuery(item, query)),
    [inCategory, query],
  );
  const out = new Set(excluded);
  const exceptOne = (id: string) => {
    if (!c.edit((f) => exclude(f, id))) return;
    c.say(`${dishShort(dishOf(id))} ausgenommen.`);
    c.requestFocus(nextHitKey(hits, id, (other) => !out.has(other) && other !== id, KEYS.search));
  };
  const takeBack = (id: string) => {
    if (!c.edit((f) => unexclude(f, id))) return;
    c.say(`${dishShort(dishOf(id))} gehört wieder dazu.`);
    const order = rows.map((row) => row.id);
    c.requestFocus(neighbourKeys(order, id, unexcludeKey, KEYS.exceptionsHead));
  };
  return (
    <>
      <div className="note note--info">
        <InfoIcon />
        <div>
          <b>{wording.newDishes.title}</b>
          <span>{wording.newDishes.detail}</span>
        </div>
      </div>
      <div className="sheet__group">
        <PickGroupTitle as={wording.heading} id={head} focusKey={KEYS.exceptionsHead}>
          {`Ausnahmen · ${rows.length}`}
        </PickGroupTitle>
        <p className="panel__hint">Gerichte der Kategorie, die nicht dazugehören.</p>
        {rows.length === 0 ? (
          <p className="panel__hint">Keine: Jedes Gericht der Kategorie gehört dazu.</p>
        ) : (
          // eslint-disable-next-line jsx-a11y/no-redundant-roles -- `list-style: none` lässt manche Vorleser die Liste sonst fallen
          <ul className="setrows opicks" role="list" aria-labelledby={head}>
            {rows.map((row) => (
              <ExceptionRow
                key={row.id}
                c={c}
                id={row.id}
                label={dishLabel(row)}
                error={form.errors.items[row.id]}
                onTakeBack={() => takeBack(row.id)}
              />
            ))}
          </ul>
        )}
        {itemsError === undefined ? null : (
          <p className="field__error" id={`${head}-err`}>
            {itemsError}
          </p>
        )}
        {menu === null ? (
          <p className="panel__hint">Weitere Ausnahmen lassen sich erst mit der Karte wählen.</p>
        ) : (
          <>
            <OfferSearch
              id={`${c.ids}-search`}
              label="Gericht ausnehmen"
              hint={`Sucht nur in ${categoryName ?? 'der Kategorie'}, nach Nummer oder Name.`}
              query={query}
              hits={hits.length}
              errorId={itemsError === undefined ? null : `${head}-err`}
              onQuery={setQuery}
              say={c.say}
              lastSaidId={c.lastSaidId}
            />
            <HitList
              label="Gerichte der Kategorie"
              hits={hits}
              row={(item) => (
                <li key={item.id} className="setrow">
                  <div className="setrow__main">
                    <b>{dishLabel(item)}</b>
                    <span>
                      {out.has(item.id)
                        ? 'ausgenommen'
                        : `${wording.inSelection} · Karte ${pricesText(item.variants)}`}
                    </span>
                  </div>
                  {out.has(item.id) ? null : (
                    <div className="setrow__acts">
                      <ActButton
                        label="Ausnehmen"
                        srLabel={dishLabel(item)}
                        why={c.lockedWhy}
                        focusKey={`hit-${item.id}`}
                        counts={c.counts}
                        onBlocked={c.say}
                        onPress={() => exceptOne(item.id)}
                      />
                    </div>
                  )}
                </li>
              )}
            />
          </>
        )}
      </div>
    </>
  );
}

function ExceptionRow({
  c,
  id,
  label,
  error,
  onTakeBack,
}: {
  readonly c: SheetControls;
  readonly id: string;
  readonly label: string;
  readonly error: string | undefined;
  readonly onTakeBack: () => void;
}) {
  const errorId = `${c.ids}-ex-${id}-err`;
  return (
    <li className="setrow">
      <div className="setrow__main">
        <b>{label}</b>
        <span>gehört nicht dazu</span>
      </div>
      <div className="setrow__acts">
        <ActButton
          label="Wieder aufnehmen"
          srLabel={label}
          why={c.lockedWhy}
          {...(error === undefined ? {} : { describedBy: errorId })}
          focusKey={unexcludeKey(id)}
          counts={c.counts}
          onBlocked={c.say}
          onPress={onTakeBack}
        />
      </div>
      {error === undefined ? null : (
        <p className="field__error" id={errorId} tabIndex={-1} data-focus-key={itemErrorKey(id)}>
          {error}
        </p>
      )}
    </li>
  );
}
