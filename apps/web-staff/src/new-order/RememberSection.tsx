import { useId, type RefObject } from 'react';
import { TickIcon } from '../icons';
import { describedBy } from './described-by';
import type { RememberChoice } from './order-draft';

// „Adresse merken?“ wie im Prototyp annahme-bestellung (`s-merken`, Baustein `.chips`): die Frage an den Kunden,
// „Ja, merken“ und „Nein“ als gedrückte Knöpfe. Nur bei einer Lieferung mit Straße (die Seite blendet den Abschnitt
// sonst aus). Ist ein gemerkter Kunde übernommen, sagt der Hinweis, was Ja und Nein mit dem Eintrag tun
// (ADR 0066). Die Frist steht als Text da; gespeichert wird beim Server, nie im Browser. Unbeantwortet ist kein Fehler:
// nach „Zurück zum Ausfüllen“ steht der Hinweis an der Gruppe (FA-05 T3). Nach dem Absenden nennt ein Tipp nur
// den Grund der Sperre.

const ASK_TEXT =
  'Den Kunden fragen. Nur bei Ja werden Rufnummer, Name und Adresse beim Restaurant gespeichert, vorerst 24 Monate.';
const KNOWN_TEXT =
  'Bekannter Kunde, schon gemerkt: Ja aktualisiert den Eintrag, Nein lässt ihn unverändert.';

const CHOICES: readonly { readonly answer: RememberChoice; readonly label: string }[] = [
  { answer: 'yes', label: 'Ja, merken' },
  { answer: 'no', label: 'Nein' },
];

export function RememberSection({
  answer,
  known,
  locked,
  emptyHint,
  yesRef,
  onAnswer,
}: {
  readonly answer: RememberChoice | null;
  readonly known: boolean;
  readonly locked: boolean;
  // Nach „Zurück zum Ausfüllen“: die Frage ist noch offen.
  readonly emptyHint: string | null;
  readonly yesRef: RefObject<HTMLButtonElement | null>;
  readonly onAnswer: (answer: RememberChoice) => void;
}) {
  const titleId = useId();
  const hintId = useId();
  const emptyId = useId();
  return (
    <section className="form__group" aria-labelledby={titleId}>
      <h2 className="form__title" id={titleId}>
        Adresse merken?
      </h2>
      <p className="form__hint" id={hintId}>
        {known ? KNOWN_TEXT : ASK_TEXT}
      </p>
      <div
        className="chips remember__chips"
        role="group"
        aria-labelledby={titleId}
        aria-describedby={describedBy(hintId, emptyHint === null ? null : emptyId)}
      >
        {CHOICES.map(({ answer: choice, label }) => {
          const pressed = answer === choice;
          return (
            <button
              key={choice}
              ref={choice === 'yes' ? yesRef : undefined}
              type="button"
              className="btn"
              aria-pressed={pressed}
              aria-disabled={locked || undefined}
              onClick={() => onAnswer(choice)}
            >
              {pressed ? <TickIcon /> : null}
              {label}
            </button>
          );
        })}
      </div>
      {emptyHint === null ? null : (
        <p className="warn-note" id={emptyId}>
          {emptyHint}
        </p>
      )}
    </section>
  );
}
