import type { OwnerOffer } from '@fluvo/schemas';
import { TickIcon } from '../icons';
import { categoryChoice, chooseCategory, chooseSize, type OfferForm } from './offer-form';
import type { PickMenu } from './offer-menu';
import { LOCKED, type PickWording } from './offer-sheet-text';
import type { SheetControls } from './offer-sheet-controls';
import { OfferExceptions } from './OfferExceptions';
import { PickGroupTitle } from './PickGroupTitle';
import { RadioChips } from './RadioChips';

// „Ganze Kategorie“ im Blatt „Angebot“: beim Anlegen Kategorie und eine Größe wählen (danach fest), dazu die Ausnahmen.
// Gewählte Größe und Ausnahmen bleiben je Kategorie erhalten.

function GroupError({ id, text }: { readonly id: string; readonly text: string | undefined }) {
  return text === undefined ? null : (
    <p className="field__error" id={id}>
      {text}
    </p>
  );
}

function CategoryChooser({
  c,
  form,
  menu,
  wording,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly menu: PickMenu;
  readonly wording: PickWording;
}) {
  const category = menu.categories.find((x) => x.id === form.categoryId);
  const { fields } = form.errors;
  const head = `${c.ids}-cat`;
  const sizeHead = `${c.ids}-size`;
  return (
    <>
      <div className="sheet__group">
        <PickGroupTitle as={wording.heading} id={head}>
          Kategorie
        </PickGroupTitle>
        <RadioChips
          labelledBy={fields.category === undefined ? head : `${head} ${head}-err`}
          options={menu.categories.map((x) => ({
            id: x.id,
            content: (on) => (
              <>
                {on ? <TickIcon /> : null}
                {x.name}
              </>
            ),
          }))}
          checked={form.categoryId}
          focusKeyOf={(id) => `category-${id}`}
          counts={c.counts}
          onChoose={(id) => {
            if (!c.edit((f) => chooseCategory(f, id))) return;
            const kept = form.byCategory[id]?.excluded.length ?? 0;
            if (kept > 0) {
              c.say(
                kept === 1
                  ? '1 Ausnahme von vorhin ist noch da.'
                  : `${kept} Ausnahmen von vorhin sind noch da.`,
              );
            }
          }}
        />
        <GroupError id={`${head}-err`} text={fields.category} />
      </div>
      {category === undefined ? null : category.sizes.length === 0 ? (
        <p className="panel__hint">{wording.noSizes(category.name)}</p>
      ) : (
        <div className="sheet__group">
          <PickGroupTitle as={wording.heading} id={sizeHead}>
            Größe
          </PickGroupTitle>
          <RadioChips
            labelledBy={fields.size === undefined ? sizeHead : `${sizeHead} ${sizeHead}-err`}
            options={category.sizes.map((size) => ({
              id: size.id,
              content: (on) => (
                <>
                  {on ? <TickIcon /> : null}
                  {size.name}
                </>
              ),
            }))}
            checked={categoryChoice(form).sizeId}
            focusKeyOf={(id) => `size-${id}`}
            counts={c.counts}
            onChoose={(id) => void c.edit((f) => chooseSize(f, id))}
          />
          <GroupError id={`${sizeHead}-err`} text={fields.size} />
          <p className="panel__hint">{wording.oneSize}</p>
        </div>
      )}
      {wording.locked === null ? null : <p className="panel__hint">{wording.locked}</p>}
    </>
  );
}

function FixedCategory({ base }: { readonly base: OwnerOffer }) {
  const { selection } = base;
  if (selection.mode !== 'category') return null;
  const gone = (ref: { readonly name: string; readonly archived: boolean }) =>
    ref.archived ? `${ref.name} (entfernt)` : ref.name;
  return (
    <>
      <dl className="ocard__vals">
        <div>
          <dt>Kategorie</dt>
          <dd>{gone(selection.category)}</dd>
        </div>
        <div>
          <dt>Größe</dt>
          <dd>{selection.size === null ? 'keine' : gone(selection.size)}</dd>
        </div>
      </dl>
      <p className="panel__hint">{LOCKED}</p>
    </>
  );
}

export function OfferCategoryPart({
  c,
  form,
  base,
  menu,
  wording,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly base: OwnerOffer | null;
  readonly menu: PickMenu | null;
  readonly wording: PickWording;
}) {
  return (
    <>
      {base !== null ? (
        <FixedCategory base={base} />
      ) : menu === null ? null : (
        <CategoryChooser c={c} form={form} menu={menu} wording={wording} />
      )}
      {form.categoryId === null ? null : (
        <OfferExceptions key={form.categoryId} c={c} form={form} menu={menu} wording={wording} />
      )}
    </>
  );
}
