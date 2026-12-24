import type { ComboTopping } from '../api/owner-offers';
import { loadOutageText } from '../connectivity/outage-cause';
import { TickIcon } from '../icons';
import { ActButton } from './ActButton';
import { inclKey, isBare, toppingKey } from './combo-check';
import {
  MAX_INCLUDED,
  stepIncluded,
  toggleTopping,
  type ComboForm,
  type ComboPart,
} from './combo-form';
import { Stepper } from './ComboStepper';
import { WarningNote } from './OfferList';
import type { SheetControls } from './offer-sheet-controls';
import type { ToppingsState } from './use-combo-toppings';

// Inklusive Beläge eines Bestandteils (Prototyp kombi.js): Zahl je Stück und welche Extras der gewählten Gerichte als
// Belag zählen, als Chips mit `aria-pressed`, kein freier Text. Gewählt/nicht gewählt sagt der Chip selbst; angesagt
// wird nur ein Hinweis, der sich ergibt. Verschwindet die Chip-Gruppe, geht der Fokus auf „Ein Belag mehr“.

const MIN_INCL_WHY = 'Weniger als 0 geht nicht.';
const MAX_INCL_WHY = `Höchstens ${MAX_INCLUDED} Beläge inklusive je Stück.`;
export const NO_EXTRAS_WHY = 'Die gewählten Gerichte haben keine Extras.';
const TOPPINGS_FAILED = 'Die Beläge laden gerade nicht.';
const TOPPINGS_LOADING_WHY = 'Die Beläge werden gerade geladen.';

export interface ToppingControls {
  readonly c: SheetControls;
  // Ändert die ganze Kombi; `false`: gerade gesperrt (der Grund ist angesagt).
  readonly edit: (change: (form: ComboForm) => ComboForm) => boolean;
}

// Hinweise zu den inklusiven Belägen, aus dem, was im Blatt steht; sie sperren nichts.
function toppingNotes(part: ComboPart, stale: readonly string[], included: number) {
  const valid = part.toppings.length - stale.length;
  return [
    ...(included > 0 && valid > 0 && valid < included
      ? [
          {
            title: 'Weniger Beläge gewählt als inklusive',
            detail: `${included} inklusive, aber nur ${valid} gewählt: Der Gast bekommt höchstens ${valid} gratis.`,
          },
        ]
      : []),
    ...(included === 0 && part.toppings.length > 0
      ? [
          {
            title: 'Beläge gewählt, aber 0 inklusive',
            detail: 'Es ist nichts gratis. Zahl erhöhen oder die Beläge abwählen.',
          },
        ]
      : []),
    ...stale.map((name) => ({
      title: `„${name}“ gibt es bei keinem Gericht dieses Bestandteils`,
      detail:
        'Dieser Belag kostet deshalb wieder Aufpreis. Abwählen oder in der Speisekarte prüfen.',
    })),
  ];
}

const TOPPINGS_SUBJECT = {
  name: 'Die Beläge dieser Gerichte',
  plural: true,
  pronoun: 'Sie',
} as const;

function hintOf(toppings: readonly string[], included: number, valid: number): string {
  if (included > 0 && toppings.length === 0) return 'Bitte die Beläge wählen, die inklusive sind.';
  if (included > 0 && valid < included)
    return `Hinweis: Nur ${valid} von ${included} Belägen gewählt.`;
  if (included === 0 && toppings.length > 0) return 'Hinweis: 0 inklusive, es ist nichts gratis.';
  return '';
}

const sentence = (...parts: readonly string[]) => parts.filter((t) => t !== '').join(' ');

// Ob die Chips dastehen: Es gibt Beläge zur Wahl oder gewählte, und es ist etwas inklusive oder gewählt.
function chipsShown(
  choices: readonly ComboTopping[],
  stale: readonly string[],
  included: number,
  chosen: readonly string[],
): boolean {
  return (choices.length > 0 || stale.length > 0) && (included > 0 || chosen.length > 0);
}

// Was statt der Chips dasteht: keine Extras, Gerichte fehlen noch, lädt, ohne Verbindung oder gescheitert. Lädt es
// nach einem Fehlschlag erneut, bleibt der Hinweis mit seinem Knopf stehen und sagt „Wird geladen…“.
function ToppingsNote({
  toppings,
  bare,
  included,
  index,
  c,
  onRetry,
}: {
  readonly toppings: ToppingsState;
  readonly bare: boolean;
  readonly included: number;
  readonly index: number;
  readonly c: SheetControls;
  readonly onRetry: () => void;
}) {
  if (bare) {
    return (
      <p className="panel__hint">{`${NO_EXTRAS_WHY} Es gibt hier keine inklusiven Beläge; gespeichert wird 0.`}</p>
    );
  }
  switch (toppings.kind) {
    case 'none':
      return included > 0 ? (
        <p className="panel__hint">Erst die Gerichte wählen, dann die Beläge.</p>
      ) : null;
    case 'loading':
      return (
        <p className="panel__hint" role="status">
          Die Beläge werden geladen…
        </p>
      );
    case 'offline':
      return <p className="panel__hint">{loadOutageText(TOPPINGS_SUBJECT, toppings.cause)}</p>;
    case 'failed':
      return (
        <div className="note note--warning">
          <div>
            <span>{TOPPINGS_FAILED}</span>
          </div>
          <div className="note__acts">
            <ActButton
              label={toppings.retrying ? 'Wird geladen…' : 'Beläge erneut laden'}
              why={toppings.retrying ? TOPPINGS_LOADING_WHY : c.lockedWhy}
              busy={toppings.retrying}
              focusKey={`combo-toppings-retry-${index}`}
              counts={c.counts}
              onBlocked={c.say}
              onPress={onRetry}
            />
          </div>
        </div>
      );
    case 'ready':
      return null;
  }
}

// Ein gewählter Name, den es bei diesen Gerichten nicht gibt, steht mit Hinweis da; sein Vorlese-Name beginnt mit dem
// sichtbaren Text (WCAG 2.5.3).
function ToppingChips({
  part,
  index,
  choices,
  stale,
  head,
  errorId,
  c,
  onToggle,
}: {
  readonly part: ComboPart;
  readonly index: number;
  readonly choices: readonly ComboTopping[];
  readonly stale: readonly string[];
  readonly head: string;
  readonly errorId: string | null;
  readonly c: SheetControls;
  readonly onToggle: (key: string, name: string) => void;
}) {
  return (
    <>
      <p className="kpart__label" id={head}>
        {`Welche Extras als Belag zählen · ${part.toppings.length} gewählt`}
      </p>
      <div
        className="chips"
        role="group"
        aria-labelledby={errorId === null ? head : `${head} ${errorId}`}
      >
        {choices.map((topping) => {
          const on = part.toppings.includes(topping.key);
          return (
            <button
              key={topping.key}
              type="button"
              className="btn"
              aria-pressed={on}
              data-focus-key={toppingKey(index, topping.key)}
              onClick={(event) => {
                if (c.counts(event)) onToggle(topping.key, topping.name);
              }}
            >
              {on ? <TickIcon /> : null}
              {topping.name}
            </button>
          );
        })}
        {stale.map((key) => {
          const label = `${key} · nicht bei diesen Gerichten`;
          return (
            <button
              key={key}
              type="button"
              className="btn"
              aria-pressed
              data-focus-key={toppingKey(index, key)}
              onClick={(event) => {
                if (c.counts(event)) onToggle(key, key);
              }}
            >
              <TickIcon />
              <span aria-hidden="true">{label}</span>
              <span className="visually-hidden">{`${label}. Tippen wählt den Belag ab.`}</span>
            </button>
          );
        })}
      </div>
      <p className="panel__hint">
        Nur Extras der gewählten Gerichte. Der Aufpreis eines weiteren Belags kommt aus der Karte.
      </p>
    </>
  );
}

export function ComboToppings({
  part,
  index,
  toppings,
  tc,
  onRetry,
}: {
  readonly part: ComboPart;
  readonly index: number;
  readonly toppings: ToppingsState;
  readonly tc: ToppingControls;
  // Lädt die Beläge erneut; die Beläge oder `null`, wenn es wieder nicht ging.
  readonly onRetry: () => Promise<readonly ComboTopping[] | null>;
}) {
  const { c } = tc;
  const bare = isBare(part, toppings);
  const included = bare ? 0 : part.included;
  const choices = toppings.kind === 'ready' ? toppings.toppings : [];
  const keys = new Set(choices.map((t) => t.key));
  const staleOf = (chosen: readonly string[]) =>
    toppings.kind === 'ready' ? chosen.filter((t) => !keys.has(t)) : [];
  const stale = staleOf(part.toppings);
  const valid = part.toppings.length - stale.length;
  const head = `${c.ids}-tops`;
  const errorId = part.toppingsError === null ? null : `${head}-err`;
  const showChips =
    toppings.kind === 'ready' && chipsShown(choices, stale, included, part.toppings);
  const say = (text: string) => {
    if (text !== '') c.say(text);
  };
  const step = (dir: number) => {
    let next = part.included;
    if (
      !tc.edit((f) => {
        const changed = stepIncluded(f, index, dir);
        next = changed.parts[index]?.included ?? next;
        return changed;
      })
    ) {
      return;
    }
    say(
      sentence(
        `Bestandteil ${index + 1}: ${next} ${next === 1 ? 'Belag' : 'Beläge'} inklusive je Stück.`,
        hintOf(part.toppings, next, valid),
      ),
    );
  };
  const toggle = (key: string, name: string) => {
    if (!tc.edit((f) => toggleTopping(f, index, key))) return;
    const on = !part.toppings.includes(key);
    const next = on ? [...part.toppings, key] : part.toppings.filter((t) => t !== key);
    const hint = hintOf(next, included, next.filter((t) => keys.has(t)).length);
    // Verschwindet der Chip oder die ganze Gruppe, nennt die Ansage den Belag; der Fokus geht auf die Zahl.
    if (!on && (!keys.has(key) || !chipsShown(choices, staleOf(next), included, next))) {
      say(sentence(`${name} abgewählt.`, hint));
      c.requestFocus(inclKey(index, 'more'));
      return;
    }
    say(hint);
  };
  const retry = async () => {
    const fresh = await onRetry();
    if (fresh === null) {
      c.say(TOPPINGS_FAILED);
      return;
    }
    const [first] = fresh;
    const chips = first !== undefined && (included > 0 || part.toppings.length > 0);
    c.requestFocus(chips ? toppingKey(index, first.key) : inclKey(index, 'more'));
  };
  return (
    <div className="sheet__group">
      <Stepper
        id={`${c.ids}-incl`}
        label="Beläge inklusive je Stück"
        value={included}
        errorId={errorId !== null && !showChips ? errorId : null}
        c={c}
        less={{
          label: 'Ein Belag weniger',
          why: c.lockedWhy ?? (included <= 0 ? MIN_INCL_WHY : null),
          key: inclKey(index, 'less'),
          onPress: () => step(-1),
        }}
        more={{
          label: 'Ein Belag mehr',
          why:
            c.lockedWhy ?? (bare ? NO_EXTRAS_WHY : included >= MAX_INCLUDED ? MAX_INCL_WHY : null),
          key: inclKey(index, 'more'),
          onPress: () => step(1),
        }}
      />
      <p className="panel__hint">
        Je Stück, zum Beispiel je Pizza. Nimmt der Gast mehr, sind die billigsten gratis; jeder
        weitere kostet den Aufpreis der Karte.
      </p>
      {showChips ? (
        <ToppingChips
          part={part}
          index={index}
          choices={choices}
          stale={stale}
          head={head}
          errorId={errorId}
          c={c}
          onToggle={toggle}
        />
      ) : (
        <ToppingsNote
          toppings={toppings}
          bare={bare}
          included={included}
          index={index}
          c={c}
          onRetry={() => void retry()}
        />
      )}
      {errorId === null ? null : (
        <p className="field__error" id={errorId}>
          {part.toppingsError}
        </p>
      )}
      {toppingNotes(part, stale, included).map((note) => (
        <WarningNote key={note.title} note={note} />
      ))}
    </div>
  );
}
