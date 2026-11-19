import { useId, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react';
import type { RememberedCustomer } from '@fluvo/schemas';

// Gemerkter Kunde unter der Rufnummer (Prototyp `t-phone-sug`): höchstens ein Treffer, nur zur ganzen Nummer.
// `shown`: der Vorschlag, wie er in der Liste steht; `null`, wenn keine Liste offen ist. `hint`: der Satz unter dem
// Feld (Vorschlag antippen, Kunde übernommen oder „ist die Nummer vollständig …“).
export interface PhoneSuggestion {
  readonly shown: {
    readonly customer: RememberedCustomer;
    // Name der Zone aus der Ortsliste, sonst der gemerkte Ortsteil.
    readonly placeName: string | null;
  } | null;
  readonly hint: { readonly text: string; readonly known: boolean } | null;
  readonly onPick: () => void;
  // Escape oder Weitergehen: die Liste schließt, bis wieder getippt wird.
  readonly onClose: () => void;
}

type ComboboxAttributes = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'role' | 'aria-autocomplete' | 'aria-expanded' | 'aria-controls' | 'aria-activedescendant'
>;

// Mit offenem Vorschlag ist die Rufnummer eine Combobox (WAI-ARIA 1.2, Liste mit `aria-activedescendant`): Pfeil
// nach unten oder oben markiert den Vorschlag, Enter übernimmt den markierten, Escape und Weitergehen schließen die
// Liste und lassen die Nummer stehen. Ohne Vorschlag bleibt sie ein schlichtes Textfeld ohne diese Attribute.
export function usePhoneCombobox(suggestion: PhoneSuggestion | null) {
  const listId = useId();
  const optionId = useId();
  const shown = suggestion?.shown ?? null;
  // Markiert ist der Vorschlag nur, solange genau er offen ist; eine neue Liste beginnt unmarkiert.
  const [activeFor, setActiveFor] = useState<RememberedCustomer | null>(null);
  const active = shown !== null && activeFor === shown.customer;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (suggestion === null || shown === null || event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveFor(shown.customer);
    } else if (event.key === 'Enter' && active) {
      event.preventDefault();
      suggestion.onPick();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      suggestion.onClose();
    }
  };

  const combobox: ComboboxAttributes =
    shown === null
      ? {}
      : {
          role: 'combobox',
          'aria-autocomplete': 'list',
          'aria-expanded': true,
          'aria-controls': listId,
          ...(active ? { 'aria-activedescendant': optionId } : {}),
        };

  const list =
    suggestion === null || shown === null ? null : (
      <PhoneSuggestionList
        listId={listId}
        optionId={optionId}
        customer={shown.customer}
        placeName={shown.placeName}
        active={active}
        onPick={suggestion.onPick}
      />
    );

  // Weitergehen schließt die Liste auch ohne Vorschlag: dann fällt der Satz zur unvollständigen Nummer weg.
  const onBlur = () => {
    suggestion?.onClose();
  };

  return { attributes: combobox, list, onKeyDown, onBlur };
}

function addressLineOf(customer: RememberedCustomer, placeName: string | null): string {
  const street = [customer.street, customer.house_number]
    .filter((part): part is string => part !== null)
    .join(' ');
  return [street, placeName ?? ''].filter((part) => part !== '').join(', ');
}

// Die Liste mit dem einen Vorschlag: Nummer und Name, darunter die Adresse. Bedient wird sie über die Combobox und
// mit einem Tipp; ein Druck hinein lässt den Fokus im Feld, damit am Gerät die Tastatur offen bleibt.
function PhoneSuggestionList({
  listId,
  optionId,
  customer,
  placeName,
  active,
  onPick,
}: {
  readonly listId: string;
  readonly optionId: string;
  readonly customer: RememberedCustomer;
  readonly placeName: string | null;
  readonly active: boolean;
  readonly onPick: () => void;
}) {
  return (
    <ul
      id={listId}
      role="listbox"
      className="sug sug--stack"
      aria-label="Gemerkter Kunde"
      onMouseDown={(event) => event.preventDefault()}
    >
      {/* Bedienbar über die Combobox (Pfeiltasten, Enter); ein eigener Fokus widerspräche
          `aria-activedescendant`. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events */}
      <li id={optionId} role="option" className="sug__opt" aria-selected={active} onClick={onPick}>
        <b>
          {customer.phone_display}
          {customer.name === null ? null : ` · ${customer.name}`}
        </b>
        <span>{addressLineOf(customer, placeName)}</span>
      </li>
    </ul>
  );
}
