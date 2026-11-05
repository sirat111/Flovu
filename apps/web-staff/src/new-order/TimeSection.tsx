import { useId, type RefObject } from 'react';
import type { OrderTimeChoice, OrderType } from '@fluvo/schemas';
import { AlertIcon, CalendarIcon, ClockIcon, TickIcon } from '../icons';
import { minutesLabel } from './delivery-format';
import { describedBy } from './described-by';
import type { DraftTime, DraftWhen, PreorderField } from './order-draft';
import { chosenMinutesOf, requestedDayName, type RequestedText } from './time-text';

// Zeit-Abschnitt auf „Kunde“ (Prototyp annahme-bestellung, `timeBox`): Dauer aus dem Raster, kein Freitext, oder
// Vorbestellung mit Datum und Uhrzeit. Beide Felder sind nativ: Am Tablet öffnet ein Tipp die Auswahl des Geräts.
// Raster und Vorauswahl kommen vom Server; ob die Wunschzeit geht, sagt die Zeile darunter.
// Nur diese Zeile spricht bei einer Änderung, nie die Felder selbst.

const TITLE: Readonly<Record<OrderType, string>> = {
  delivery: 'Lieferzeit',
  pickup: 'Abholzeit',
  takeaway: 'Fertig in',
};

export interface TimeSectionProps {
  readonly orderType: OrderType;
  readonly time: DraftTime;
  readonly when: DraftWhen;
  // Letzte Antwort des Servers zu dieser Bestellart und diesem Ort; `null`: noch keine.
  readonly choice: OrderTimeChoice | null;
  // Bezeichnung der Zone hinter dem Vorauswahl-Satz; `null` ohne bestimmte Zone.
  readonly zoneName: string | null;
  // Geschlossen laut Server und Satz dazu.
  readonly closedText: string | null;
  readonly preorderText: RequestedText;
  readonly today: string;
  readonly locked: boolean;
  readonly dateRef: RefObject<HTMLInputElement | null>;
  readonly clockRef: RefObject<HTMLInputElement | null>;
  readonly onWhen: (when: DraftWhen) => void;
  readonly onMinutes: (minutes: number) => void;
  readonly onPreorderField: (field: PreorderField, value: string) => void;
}

export function TimeSection(props: TimeSectionProps) {
  const { orderType, when, time } = props;
  const titleId = useId();
  const title = orderType === 'takeaway' && when === 'preorder' ? 'Fertig um' : TITLE[orderType];
  return (
    <section className="form__group" aria-labelledby={titleId}>
      <h2 className="form__title" id={titleId}>
        {title}
      </h2>
      <div className="timebox">
        <div className="seg seg--when" role="group" aria-labelledby={titleId}>
          <WhenButton
            label="Dauer"
            pressed={when === 'minutes'}
            icon={<ClockIcon />}
            locked={props.locked}
            onClick={() => props.onWhen('minutes')}
          />
          <WhenButton
            label="Vorbestellung"
            pressed={when === 'preorder'}
            icon={<CalendarIcon />}
            locked={props.locked}
            onClick={() => props.onWhen('preorder')}
          />
        </div>
        {when === 'preorder' ? (
          <PreorderFields {...props} />
        ) : (
          <DurationChoice {...props} titleId={titleId} minutes={time.minutes} />
        )}
      </div>
    </section>
  );
}

function WhenButton({
  label,
  pressed,
  icon,
  locked,
  onClick,
}: {
  readonly label: string;
  readonly pressed: boolean;
  readonly icon: React.ReactNode;
  readonly locked: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="btn"
      aria-pressed={pressed}
      aria-disabled={locked || undefined}
      onClick={onClick}
    >
      {pressed ? <TickIcon /> : icon}
      {label}
    </button>
  );
}

function hintOf(props: TimeSectionProps, preselected: number | null): string {
  if (props.choice === null) return 'Die Zeiten kommen mit dem ersten Artikel.';
  if (preselected !== null) {
    return props.zoneName === null
      ? `Vorausgewählt: ${minutesLabel(preselected)}.`
      : `Vorausgewählt: ${minutesLabel(preselected)} aus ${props.zoneName}.`;
  }
  if (props.orderType !== 'delivery') return 'Zeit wählen.';
  return props.zoneName === null ? 'Der Wert der Zone kommt mit dem Ort.' : 'Zeit wählen.';
}

function DurationChoice(
  props: TimeSectionProps & { readonly titleId: string; readonly minutes: number | null },
) {
  const { choice, time, titleId, closedText } = props;
  if (closedText !== null) {
    return (
      <div className="zone zone--out">
        <ClockIcon />
        <div>
          <b>Jetzt geschlossen</b>
          <span>{closedText}</span>
        </div>
      </div>
    );
  }
  const preselected = choice?.preselected_minutes ?? null;
  const chosen = chosenMinutesOf(time, preselected);
  return (
    <>
      <p className="form__hint">{hintOf(props, preselected)}</p>
      {choice === null ? null : (
        <div className="chips" role="group" aria-labelledby={titleId}>
          {choice.raster_minutes.map((minutes) => {
            const pressed = chosen === minutes;
            return (
              <button
                key={minutes}
                type="button"
                className="btn"
                aria-pressed={pressed}
                aria-disabled={props.locked || undefined}
                onClick={() => props.onMinutes(minutes)}
              >
                {pressed ? <TickIcon /> : null}
                {minutesLabel(minutes)}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function PreorderFields(props: TimeSectionProps) {
  const { time, preorderText, today, locked, dateRef, clockRef, onPreorderField } = props;
  const dateId = useId();
  const clockId = useId();
  const stateId = useId();
  return (
    <>
      <div className="pre-fields">
        <div className="field">
          <label className="field__label" htmlFor={dateId}>
            Datum
          </label>
          <input
            ref={dateRef}
            id={dateId}
            className="field__input"
            type="date"
            min={today}
            autoComplete="off"
            readOnly={locked}
            aria-invalid={
              preorderText.field === 'date' && preorderText.tone === 'bad' ? true : undefined
            }
            aria-describedby={describedBy(stateId)}
            value={time.date}
            onChange={(event) => onPreorderField('date', event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={clockId}>
            Uhrzeit
          </label>
          <input
            ref={clockRef}
            id={clockId}
            className="field__input"
            type="time"
            autoComplete="off"
            readOnly={locked}
            aria-invalid={
              preorderText.field === 'time' && preorderText.tone === 'bad' ? true : undefined
            }
            aria-describedby={describedBy(stateId)}
            value={time.clock}
            onChange={(event) => onPreorderField('clock', event.target.value)}
          />
        </div>
      </div>
      <div className="pre-state" id={stateId} role="status">
        <p className="when">
          <CalendarIcon />
          <span>
            {requestedDayName(time.date, today)}
            {time.clock === '' ? '' : ` · ${time.clock}`}
          </span>
        </p>
        <StateLine text={preorderText} />
      </div>
    </>
  );
}

function StateLine({ text }: { readonly text: RequestedText }) {
  if (text.tone === 'bad') {
    return (
      <div className="zone zone--out">
        <AlertIcon />
        <div>
          <b>{text.title}</b>
          <span>{text.text}</span>
        </div>
      </div>
    );
  }
  return (
    <p className={text.tone === 'ok' ? 'zone zone--ok' : 'zone'}>
      {text.tone === 'ok' ? <TickIcon /> : <ClockIcon />}
      <span>
        <b>{text.title}</b>
        {text.text === '' ? null : ` · ${text.text}`}
      </span>
    </p>
  );
}
