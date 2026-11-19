import { useId, type ReactNode, type RefObject } from 'react';
import type { OrderType } from '@fluvo/schemas';
import { InfoIcon, TickIcon } from '../icons';
import { CUSTOMER_FIELD_LIMIT, type CustomerField, type DraftCustomer } from './order-draft';
import { usePhoneCombobox, type PhoneSuggestion } from './PhoneSuggestionList';

// Kundenangaben wie im Prototyp annahme-bestellung (Bausteine `.form`, `.field`): Die Rufnummer
// steht oben im Bestellzettel (bis 760 px über der Karte) — sie kann zuerst, zwischendurch oder
// zuletzt fallen und ist in jedem Schritt da; bei Mitnehmen gibt es sie nicht (Gast am Tresen).
// Name, Zahlung und Notiz stehen im Schritt „Kunde“ (`pickupForm`); bei Lieferung Name, Adresse und
// Notiz für Küche und Fahrer, ohne Zahlung (`customerForm`). Die Abholzeit („Abholzeit“ bzw.
// „Fertig in“) folgt mit dem Zeitraster in einem eigenen Paket und fehlt hier bewusst. Der Name ist
// ein Hinweis, keine Sperre — fehlt er, fragt „Bestellung anlegen“ nach; deshalb kein `required`.
// Die Grenzen kommen aus dem Schema. Nach dem Absenden sind die Felder nur lesbar (nicht
// deaktiviert). Kein Feld lässt den Browser etwas vorschlagen, prüft die Rechtschreibung oder merkt sich
// etwas im Browser; nur die Rufnummer schlägt einen gemerkten Kunden des Restaurants vor (ADR 0066).
// Beanstandet der Server ein Feld, steht die Meldung am Feld (`aria-invalid`, `.field__error`).

export const CUSTOMER_FIELD_LABEL: Readonly<Record<CustomerField, string>> = {
  name: 'Name',
  phone: 'Rufnummer',
  note: 'Notiz',
};

export type CustomerFieldErrors = Readonly<Partial<Record<CustomerField, string>>>;

// Meldung am Feld, wenn der Server es beanstandet: was geht, nicht nur dass etwas nicht geht. Der Name des
// Feldes steht schon in seiner Beschriftung.
export function fieldErrorText(field: CustomerField): string {
  return `So nicht möglich. Erlaubt sind höchstens ${CUSTOMER_FIELD_LIMIT[field]} Zeichen.`;
}

function describedBy(...ids: readonly (string | null)[]): string | undefined {
  const present = ids.filter((id): id is string => id !== null);
  return present.length === 0 ? undefined : present.join(' ');
}

function FieldError({
  id,
  message,
}: {
  readonly id: string;
  readonly message: string | undefined;
}) {
  return message === undefined ? null : (
    <p className="field__error" id={id}>
      {message}
    </p>
  );
}

// Rufnummer oben im Bestellzettel. Mit einem gemerkten Kunden steht er als Vorschlag darunter, und das Feld wird zur
// Combobox (`usePhoneCombobox`); der Satz darunter sagt, was ein Tipp übernimmt oder dass übernommen ist. Er steht
// an der Stelle des Formathinweises (im Prototyp ist das Beispiel der Platzhalter), damit der Zettel bei fester Höhe
// nicht wächst; vorgelesen wird der Formathinweis weiter.
export function PhoneField({
  value,
  locked,
  error,
  emptyHint = null,
  inputRef,
  onChange,
  suggestion = null,
}: {
  readonly value: string;
  readonly locked: boolean;
  readonly error: string | undefined;
  // Nach „Zurück zum Ausfüllen“: warum das Feld den Fokus hat.
  readonly emptyHint?: string | null;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
  readonly suggestion?: PhoneSuggestion | null;
}) {
  const id = useId();
  const hintId = useId();
  const errorId = useId();
  const emptyId = useId();
  const lookupId = useId();
  const lookupHint = suggestion?.hint ?? null;
  const combobox = usePhoneCombobox(suggestion);

  return (
    <div className="field ticket__phone">
      <label className="field__label" htmlFor={id}>
        Rufnummer <span className="field__opt">(freiwillig)</span>
      </label>
      <div className="field__box">
        <input
          ref={inputRef}
          id={id}
          className="field__input"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          spellCheck={false}
          maxLength={CUSTOMER_FIELD_LIMIT.phone}
          readOnly={locked}
          {...combobox.attributes}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(
            hintId,
            lookupHint === null ? null : lookupId,
            emptyHint === null ? null : emptyId,
            error === undefined ? null : errorId,
          )}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={combobox.onKeyDown}
          onBlur={combobox.onBlur}
        />
        {combobox.list}
      </div>
      <p className="field__hint" id={hintId} hidden={lookupHint !== null}>
        ohne Vorwahl, z. B. 23125 017
      </p>
      {lookupHint === null ? null : (
        <p className="field__hint" id={lookupId}>
          {lookupHint.known ? <TickIcon /> : null}
          {lookupHint.text}
        </p>
      )}
      {emptyHint === null ? null : (
        <p className="warn-note" id={emptyId}>
          {emptyHint}
        </p>
      )}
      <FieldError id={errorId} message={error} />
    </div>
  );
}

const PAYMENT_TEXT: Readonly<Record<Exclude<OrderType, 'delivery'>, string>> = {
  pickup: 'Bezahlt wird bei der Abholung an der Kasse des Restaurants. flovu kassiert nicht.',
  takeaway: 'Bezahlt wird an der Kasse des Restaurants. flovu kassiert nicht.',
};

const NOTE_LABEL: Readonly<Record<OrderType, string>> = {
  pickup: 'Notiz für die Küche',
  takeaway: 'Notiz für die Küche',
  delivery: 'Notiz für Küche und Fahrer',
};

const NOTE_PLACEHOLDER: Readonly<Record<OrderType, string>> = {
  pickup: 'z. B. holt der Nachbar ab',
  takeaway: 'z. B. Besteck dazu',
  delivery: 'z. B. beim Nachbarn klingeln',
};

// Schritt „Kunde“: Name, bei Abholung und Mitnehmen die Zahlung (nur angezeigt), bei Lieferung die
// Adresse (`address`), dann die Notiz.
// Bei Lieferung ist der Abschnitt „Adresse“ Pflicht, sonst gibt es ihn nicht. Der Zeit-Abschnitt (`time`) steht nach
// Name bzw. Adresse wie im Prototyp.
// Bei Lieferung folgt nach der Zeit „Adresse merken?“ (`remember`, nur mit Straße), wie im Prototyp.
type CustomerStepProps = (
  | { readonly orderType: 'delivery'; readonly address: ReactNode; readonly remember?: ReactNode }
  | {
      readonly orderType: Exclude<OrderType, 'delivery'>;
      readonly address?: never;
      readonly remember?: never;
    }
) & {
  readonly customer: DraftCustomer;
  // Der Server erwartet keinen Namen (Mitnehmen beim Restaurant ohne Namenspflicht).
  readonly nameOptional: boolean;
  readonly locked: boolean;
  readonly errors: CustomerFieldErrors;
  // Nach „Zurück zum Ausfüllen“: warum der Name den Fokus hat.
  readonly nameEmptyHint?: string | null;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly nameRef: RefObject<HTMLInputElement | null>;
  readonly noteRef: RefObject<HTMLTextAreaElement | null>;
  readonly onChange: (field: CustomerField, value: string) => void;
  readonly time?: ReactNode;
};

export function CustomerStep(props: CustomerStepProps) {
  const {
    orderType,
    customer,
    nameOptional,
    locked,
    errors,
    nameEmptyHint = null,
    headingRef,
    nameRef,
    noteRef,
    onChange,
  } = props;
  const ids = {
    title: useId(),
    payment: useId(),
    name: useId(),
    nameHint: useId(),
    nameError: useId(),
    nameEmpty: useId(),
    note: useId(),
    noteError: useId(),
  };
  return (
    <div className="form">
      <section className="form__group" aria-labelledby={ids.title}>
        <h2 className="form__title" id={ids.title} ref={headingRef} tabIndex={-1}>
          Kunde
        </h2>
        <div className="field">
          <label className="field__label" htmlFor={ids.name}>
            Name{nameOptional ? <span className="field__opt"> (freiwillig)</span> : null}
          </label>
          <input
            ref={nameRef}
            id={ids.name}
            className="field__input"
            type="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={CUSTOMER_FIELD_LIMIT.name}
            readOnly={locked}
            aria-invalid={errors.name === undefined ? undefined : true}
            aria-describedby={describedBy(
              orderType === 'takeaway' ? ids.nameHint : null,
              nameEmptyHint === null ? null : ids.nameEmpty,
              errors.name === undefined ? null : ids.nameError,
            )}
            value={customer.name}
            onChange={(event) => onChange('name', event.target.value)}
          />
          {orderType === 'takeaway' ? (
            <p className="form__hint" id={ids.nameHint}>
              Aufgerufen wird über die Bestellnummer; ein Name steht zusätzlich auf dem Bon.
            </p>
          ) : null}
          {nameEmptyHint === null ? null : (
            <p className="warn-note" id={ids.nameEmpty}>
              {nameEmptyHint}
            </p>
          )}
          <FieldError id={ids.nameError} message={errors.name} />
        </div>
      </section>
      {props.orderType === 'delivery' ? props.address : null}
      {props.time}
      {props.orderType === 'delivery' ? props.remember : null}
      {props.orderType === 'delivery' ? null : (
        <section className="form__group" aria-labelledby={ids.payment}>
          <h2 className="form__title" id={ids.payment}>
            Zahlung
          </h2>
          <p className="zone">
            <InfoIcon />
            <span>{PAYMENT_TEXT[props.orderType]}</span>
          </p>
        </section>
      )}
      <section className="form__group">
        <label className="form__title" htmlFor={ids.note}>
          {NOTE_LABEL[orderType]} <span className="field__opt">(freiwillig)</span>
        </label>
        <textarea
          ref={noteRef}
          id={ids.note}
          className="field__input field__input--area"
          rows={2}
          autoComplete="off"
          spellCheck={false}
          placeholder={NOTE_PLACEHOLDER[orderType]}
          maxLength={CUSTOMER_FIELD_LIMIT.note}
          readOnly={locked}
          aria-invalid={errors.note === undefined ? undefined : true}
          aria-describedby={describedBy(errors.note === undefined ? null : ids.noteError)}
          value={customer.note}
          onChange={(event) => onChange('note', event.target.value)}
        />
        <FieldError id={ids.noteError} message={errors.note} />
      </section>
    </div>
  );
}
