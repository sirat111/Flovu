import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  MAX_POSITION_REMOVALS,
  type OrderingMenuIngredient,
  type OrderingMenuItem,
  type QuoteLine,
} from '@fluvo/schemas';
import { ChevronIcon, CloseIcon } from '../icons';
import { formatCents } from '../orders/format';
import { movesClosedSelect } from './closed-select';
import type { DraftLine } from './order-draft';

// Baustein „Ohne“ im Positionsblatt (Prototyp annahme-bestellung, ADR 0049): die Zutaten des Gerichts als
// Auswahlliste, Gewähltes darunter mit „… zurücknehmen“. Beträge bleiben Sache des Servers (Regel 5): Die Zeile
// nennt den Ausgleich aus der Rechnung, darunter steht, was für dieses Stück wirklich abgezogen wird, gekappt
// gegen seine Extras. Ohne passende Antwort steht an der Zeile kein Betrag. In der Auswahlliste steht der Wert
// aus der Karte, nur als Anzeige (ADR 0049 Punkt 6), wie der Aufpreis der Extras. Reines Weglassen macht nicht
// billiger (Q62), das sagt der Hinweis. Tastatur und Fokus wie bei den Extras: Die Pfeile wählen nicht, Enter
// nimmt auf; nach einer Rücknahme geht der Fokus zur nächsten Zeile, sonst zur vorigen, sonst zur Auswahl.

export const REMOVALS_LIMIT_TEXT = `Höchstens ${MAX_POSITION_REMOVALS} Zutaten je Position.`;
export const GONE_INGREDIENT_TEXT = 'Zutat nicht mehr auf der Karte';
const WITHOUT_HINT_TEXT =
  'Weglassen allein macht nicht billiger; es gleicht nur Extras aus (z. B. ohne Champignons, dafür Zwiebeln).';

export function pieceRemovalsLimitText(piece: number): string {
  return `Stück ${piece} hat schon ${MAX_POSITION_REMOVALS} weggelassene Zutaten. Nichts geändert.`;
}

// Beschreibung am Zettel und am Stück: „− Name“, was nicht mehr auf der Karte steht, als solches benannt.
export function removalLabels(
  item: OrderingMenuItem,
  removedIngredientIds: readonly string[],
): readonly string[] {
  const known = item.ingredients
    .filter((ingredient) => removedIngredientIds.includes(ingredient.id))
    .map((ingredient) => `− ${ingredient.name}`);
  const gone = removedIngredientIds.filter(
    (id) => !item.ingredients.some((ingredient) => ingredient.id === id),
  );
  return [...known, ...gone.map(() => `− ${GONE_INGREDIENT_TEXT}`)];
}

function offerLabel(ingredient: OrderingMenuIngredient): string {
  return ingredient.credit_cents > 0
    ? `− ${ingredient.name} · Ausgleich bis ${formatCents(ingredient.credit_cents)}`
    : `− ${ingredient.name}`;
}

// `null`: Die Rechnung nennt die Zutat nicht (noch keine Antwort), dann steht kein Betrag da.
function rowAmount(name: string, serverLine: QuoteLine | undefined): string | null {
  const frozen = serverLine?.removals_snapshot.find((removal) => removal.name === name);
  if (frozen === undefined) return null;
  return frozen.credit_cents > 0
    ? `Ausgleich bis ${formatCents(frozen.credit_cents)}`
    : 'ohne Ausgleich';
}

type RemovedRow = {
  readonly id: string;
  // `null`: nicht mehr auf der Karte.
  readonly ingredient: OrderingMenuIngredient | null;
};

type SectionFocus = { readonly remove: string } | 'select';

export function WithoutSection({
  item,
  line,
  serverLine,
  countsTap,
  onAdd,
  onRemove,
}: {
  readonly item: OrderingMenuItem;
  // Das gezeigte Stück.
  readonly line: DraftLine;
  // Die Zeile der Rechnung zu diesem Stück; fehlt sie, nennt der Baustein keinen Betrag.
  readonly serverLine: QuoteLine | undefined;
  // Tipp-Schutz des Blatts.
  readonly countsTap: (event: MouseEvent) => boolean;
  // `false`: nichts geändert.
  readonly onAdd: (ingredient: OrderingMenuIngredient) => boolean;
  readonly onRemove: (ingredientId: string, name: string) => void;
}) {
  const titleId = useId();
  const hintId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const pendingFocusRef = useRef<SectionFocus | null>(null);
  const keyboardMoveRef = useRef(false);
  // Per Tastatur angesteuert, aber noch nicht gewählt (Enter nimmt es auf); '' = keine.
  const [pending, setPending] = useState('');

  // Erst wenn die neue Liste gezeichnet ist. Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim
  // Tipp noch ausstehen und verbrauchte das Ziel, bevor es dasteht.
  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    if (target === 'select') {
      selectRef.current?.focus();
      return;
    }
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-remove-ingredient="${CSS.escape(target.remove)}"]`)
      ?.focus();
  });

  const removed: readonly RemovedRow[] = [
    ...item.ingredients
      .filter((ingredient) => line.removedIngredientIds.includes(ingredient.id))
      .map((ingredient) => ({ id: ingredient.id, ingredient })),
    ...line.removedIngredientIds
      .filter((id) => !item.ingredients.some((ingredient) => ingredient.id === id))
      .map((id) => ({ id, ingredient: null })),
  ];
  const open = item.ingredients.filter(
    (ingredient) => !line.removedIngredientIds.includes(ingredient.id),
  );
  const full = line.removedIngredientIds.length >= MAX_POSITION_REMOVALS;
  const credit = serverLine?.credit_cents ?? 0;

  const choose = (ingredientId: string) => {
    const picked = open.find((ingredient) => ingredient.id === ingredientId);
    if (picked === undefined) return;
    if (!onAdd(picked)) return;
    // Danach gibt es keine Auswahl mehr: Der Fokus geht auf die eben gewählte Zeile.
    const nothingLeft =
      open.length === 1 || line.removedIngredientIds.length + 1 >= MAX_POSITION_REMOVALS;
    if (nothingLeft) pendingFocusRef.current = { remove: ingredientId };
  };

  const takeBack = (row: RemovedRow) => {
    const at = removed.findIndex((candidate) => candidate.id === row.id);
    const next = removed[at + 1] ?? removed[at - 1];
    pendingFocusRef.current = next === undefined ? 'select' : { remove: next.id };
    onRemove(row.id, row.ingredient?.name ?? GONE_INGREDIENT_TEXT);
  };

  const onSelectKeyDown = (event: ReactKeyboardEvent<HTMLSelectElement>) => {
    if (event.key === 'Enter') {
      if (pending === '') return;
      event.preventDefault();
      setPending('');
      choose(pending);
      return;
    }
    keyboardMoveRef.current = movesClosedSelect(event);
  };

  return (
    <section ref={rootRef} className="pos" aria-labelledby={titleId}>
      <h3 className="form__title" id={titleId}>
        Ohne
      </h3>
      {removed.length > 0 ? (
        <ul className="pos__extras pos__extras--without" aria-label="Weggelassen">
          {removed.map((row) => {
            const name = row.ingredient?.name ?? GONE_INGREDIENT_TEXT;
            return (
              <li key={row.id}>
                <span className="pos__extra-name">
                  {row.ingredient === null ? name : `− ${name}`}
                </span>
                <span>{row.ingredient === null ? null : rowAmount(name, serverLine)}</span>
                <button
                  type="button"
                  className="btn"
                  data-remove-ingredient={row.id}
                  onClick={(event) => {
                    if (countsTap(event)) takeBack(row);
                  }}
                >
                  <CloseIcon />
                  <span className="visually-hidden">
                    {row.ingredient === null ? `${name} entfernen` : `ohne ${name} zurücknehmen`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {full ? <p className="form__hint">{REMOVALS_LIMIT_TEXT}</p> : null}
      {open.length > 0 && !full ? (
        <div className="field__box">
          <select
            ref={selectRef}
            className="field__input field__select"
            aria-labelledby={titleId}
            aria-describedby={hintId}
            value={pending}
            onKeyDown={onSelectKeyDown}
            onChange={(event) => {
              // Blättern auf der geschlossenen Liste wählt nichts; die Wahl im Popup nimmt sofort auf.
              if (keyboardMoveRef.current) {
                keyboardMoveRef.current = false;
                setPending(event.target.value);
                return;
              }
              setPending('');
              choose(event.target.value);
            }}
            onBlur={() => {
              keyboardMoveRef.current = false;
            }}
          >
            <option value="">− Zutat weglassen</option>
            {open.map((ingredient) => (
              <option key={ingredient.id} value={ingredient.id}>
                {offerLabel(ingredient)}
              </option>
            ))}
          </select>
          <ChevronIcon />
        </div>
      ) : null}
      <p className="form__hint" id={hintId}>
        {credit > 0
          ? `Ausgleich: −${formatCents(credit)}. Weggelassenes gleicht hinzugefügte Extras aus.`
          : WITHOUT_HINT_TEXT}
        <span className="visually-hidden"> Mit den Pfeiltasten wählen, mit Enter aufnehmen.</span>
      </p>
    </section>
  );
}
