import type { ComboTopping } from '../api/owner-offers';
import { ChevronIcon, TrashIcon } from '../icons';
import { ActButton } from './ActButton';
import { partHeadKey, qtyKey } from './combo-check';
import { MAX_PIECES, piecesOf, stepQuantity, type ComboForm, type ComboPart } from './combo-form';
import { COMBO_WORDING } from './combo-text';
import { Stepper } from './ComboStepper';
import { ComboToppings, type ToppingControls } from './ComboToppings';
import { WarningNote } from './OfferList';
import type { PickMenu } from './offer-menu';
import { OfferPick } from './OfferPick';
import type { SheetControls } from './offer-sheet-controls';
import type { OfferMenuState } from './use-offer-menu';
import type { ToppingsState } from './use-combo-toppings';

// Ein Bestandteil im Blatt „Kombi“ (Prototyp kombi.js): der Kopf als Knopf zum Auf- und Zuklappen mit der Kurzform,
// aufgeklappt Anzahl, die Auswahl der Gerichte wie beim Tagespreis und die inklusiven Beläge. Ein Fehler des ganzen
// Bestandteils hängt auch am aufgeklappten Kopf.

export const MIN_QTY_WHY = 'Mindestens 1 Stück. Zum Weglassen den Bestandteil entfernen.';
export const FULL_WHY = `Höchstens ${MAX_PIECES} Stück je Kombi.`;

export interface PartControls extends ToppingControls {
  readonly menuState: OfferMenuState;
  readonly onReloadMenu: () => Promise<PickMenu | null>;
}

const partErrorId = (c: SheetControls) => `${c.ids}-part-err`;

function errorsOf(part: ComboPart) {
  const { errors } = part.pick;
  const all = [
    ...Object.values(errors.fields),
    ...(errors.form === null ? [] : [errors.form]),
    ...Object.values(errors.items),
    ...(part.toppingsError === null ? [] : [part.toppingsError]),
  ];
  return { count: all.length, first: all[0] ?? '' };
}

export function ComboPartHead({
  part,
  index,
  open,
  summary,
  c,
  onToggle,
}: {
  readonly part: ComboPart;
  readonly index: number;
  readonly open: boolean;
  readonly summary: string;
  readonly c: SheetControls;
  readonly onToggle: () => void;
}) {
  const { count, first } = errorsOf(part);
  const errorId = `${c.ids}-head-err`;
  const described = [
    ...(count === 0 ? [] : [errorId]),
    ...(open && part.pick.errors.form !== null ? [partErrorId(c)] : []),
  ].join(' ');
  return (
    <>
      <h4 className="kpart__h">
        <button
          type="button"
          className="kpart__head"
          data-focus-key={partHeadKey(index)}
          aria-expanded={open}
          aria-controls={open ? `${c.ids}-body` : undefined}
          aria-describedby={described === '' ? undefined : described}
          onClick={(event) => {
            if (c.counts(event)) onToggle();
          }}
        >
          <span className="kpart__title">
            <b>{`Bestandteil ${index + 1}`}</b>
            {/* Ohne Trenner läse ein Vorleser „Bestandteil 12× Pizza“. */}
            <span className="visually-hidden">: </span>
            <span>{summary}</span>
          </span>
          <ChevronIcon className="icon" />
        </button>
      </h4>
      {count === 0 ? null : open ? (
        <p className="visually-hidden" id={errorId}>
          {count === 1 ? 'Eine Angabe prüfen.' : `${count} Angaben prüfen.`}
        </p>
      ) : (
        <p className="field__error" id={errorId}>
          {count === 1 ? first : `${count} Angaben prüfen. ${first}`}
        </p>
      )}
    </>
  );
}

export function ComboPartBody({
  form,
  part,
  index,
  pc,
  toppings,
  savedNotes,
  onRetryToppings,
  onRemove,
  onDone,
}: {
  readonly form: ComboForm;
  readonly part: ComboPart;
  readonly index: number;
  readonly pc: PartControls;
  readonly toppings: ToppingsState;
  // Hinweise des Servers zum gespeicherten Bestandteil, solange er unverändert ist.
  readonly savedNotes: readonly { readonly title: string; readonly detail: string }[];
  readonly onRetryToppings: () => Promise<readonly ComboTopping[] | null>;
  readonly onRemove: () => void;
  readonly onDone: () => void;
}) {
  const { c } = pc;
  const pieces = piecesOf(form.parts);
  const step = (dir: number) => {
    const next = stepQuantity(form, index, dir).parts[index]?.quantity ?? part.quantity;
    if (!pc.edit((f) => stepQuantity(f, index, dir))) return;
    c.say(`Bestandteil ${index + 1}: ${next} Stück.`);
  };
  return (
    <div className="kpart__body" id={`${c.ids}-body`}>
      {savedNotes.map((note) => (
        <WarningNote key={note.title} note={note} />
      ))}
      <Stepper
        id={`${c.ids}-qty`}
        label="Anzahl"
        value={part.quantity}
        errorId={null}
        c={c}
        less={{
          label: 'Ein Stück weniger',
          why: c.lockedWhy ?? (part.quantity <= 1 ? MIN_QTY_WHY : null),
          key: qtyKey(index, 'less'),
          onPress: () => step(-1),
        }}
        more={{
          label: 'Ein Stück mehr',
          why: c.lockedWhy ?? (pieces >= MAX_PIECES ? FULL_WHY : null),
          key: qtyKey(index, 'more'),
          onPress: () => step(1),
        }}
      />
      <p className="panel__hint">
        Zum Beispiel 2 für „2 Pizzen“; jedes Stück wählt der Gast für sich.
      </p>
      <OfferPick
        c={c}
        form={part.pick}
        base={null}
        itemNotes={{}}
        menuState={pc.menuState}
        onReloadMenu={pc.onReloadMenu}
        wording={COMBO_WORDING}
      />
      {part.pick.errors.form === null ? null : (
        <p className="field__error" id={partErrorId(c)}>
          {part.pick.errors.form}
        </p>
      )}
      <ComboToppings
        part={part}
        index={index}
        toppings={toppings}
        tc={pc}
        onRetry={onRetryToppings}
      />
      <div className="kpart__acts">
        <ActButton
          label="Bestandteil entfernen"
          srLabel={`Bestandteil ${index + 1}`}
          icon={<TrashIcon />}
          why={c.lockedWhy}
          focusKey={`combo-part-remove-${index}`}
          counts={c.counts}
          onBlocked={c.say}
          onPress={onRemove}
        />
        <ActButton
          label="Fertig"
          srLabel={`Bestandteil ${index + 1} zuklappen`}
          why={null}
          focusKey={`combo-part-done-${index}`}
          counts={c.counts}
          onBlocked={c.say}
          onPress={onDone}
        />
      </div>
    </div>
  );
}
