import type { KeyboardEvent } from 'react';
import {
  MAX_OFFER_HOLIDAY_LABEL_LENGTH,
  type OwnerOfferHoliday,
  type OwnerOffersResponse,
} from '@fluvo/schemas';
import { AlertIcon, CalendarIcon, PlusIcon } from '../icons';
import {
  BlockedLine,
  describedByOf,
  SectionAccessReason,
  SectionReasonScope,
  useReadOnlyField,
  useWriteLock,
  useWriteLockReasonId,
} from '../operator/write-lock';
import { ActButton, EVERY_TAP } from './ActButton';
import {
  ADDING,
  CLOSED_ELSEWHERE,
  HOLIDAY_KEYS,
  holidayDateSpoken,
  holidayDateText,
  holidayRemoveKey,
  HOLIDAYS_RULE,
  holidayYesKey,
  LABEL_HINT,
  NO_HOLIDAYS,
  REMOVING,
  SENDING_WHY,
} from './offer-holidays-text';
import {
  useOfferHolidays,
  type OfferHolidays as HolidaysState,
  type OfferHolidaysInputs,
} from './use-offer-holidays';
import './owner-offer-holidays.css';

// Abschnitt „Feiertage“ unter der Angebotsliste (Prototyp inhaber-angebote, ADR 0065, Variante B): die kommenden
// Einträge, wie der Server sie liefert, darunter „Neuer Feiertag“ mit Datum und freiwilliger Bezeichnung (auch per
// Enter). Entfernen fragt in der Zeile kurz nach; Frage und Knöpfe stehen dann in einer eigenen Zeile. Pflege nur online;
// gesperrt bleiben die Knöpfe antippbar und nennen den Grund, über dem Knopf steht er sichtbar. Das Datumsfeld hat keine
// eigene Untergrenze: Ob ein Tag vergangen ist, sagt der Server. Vorlesetexte nennen den Wochentag ausgeschrieben.

function HolidayRow({
  holiday,
  confirming,
  why,
  state,
  onBlocked,
}: {
  readonly holiday: OwnerOfferHoliday;
  readonly confirming: boolean;
  readonly why: string | null;
  readonly state: HolidaysState;
  readonly onBlocked: (why: string) => void;
}) {
  const shown = holidayDateText(holiday.holiday_date);
  const spoken = holidayDateSpoken(holiday.holiday_date);
  const removing = state.busy === 'remove' && confirming;
  const busyWhy = why ?? (state.busy === null ? null : SENDING_WHY);
  return (
    <li className={confirming ? 'setrow holiday-row holiday-row--confirm' : 'setrow holiday-row'}>
      <span className="setrow__ic">
        <CalendarIcon />
      </span>
      <div className="setrow__main">
        <b>{shown}</b>
        <span>{holiday.label ?? 'ohne Bezeichnung'}</span>
      </div>
      {confirming ? (
        <div className="holiday-row__confirm">
          <span>{`Feiertag ${shown} entfernen?`}</span>
          <div className="setrow__acts">
            <ActButton
              label={removing ? REMOVING : 'Ja, entfernen'}
              kind="attention"
              srLabel={spoken}
              why={removing ? null : busyWhy}
              busy={removing}
              focusKey={holidayYesKey(holiday.id)}
              counts={EVERY_TAP}
              onBlocked={onBlocked}
              onPress={() => void state.remove(holiday)}
            />
            <ActButton
              label="Abbrechen"
              srLabel={spoken}
              why={state.busy === null ? null : SENDING_WHY}
              focusKey={`holiday-cancel-${holiday.id}`}
              counts={EVERY_TAP}
              onBlocked={onBlocked}
              onPress={() => state.cancelRemove(holiday)}
            />
          </div>
        </div>
      ) : (
        <div className="setrow__acts">
          <ActButton
            label="Entfernen"
            srLabel={spoken}
            why={busyWhy}
            focusKey={holidayRemoveKey(holiday.id)}
            counts={EVERY_TAP}
            onBlocked={onBlocked}
            onPress={() => state.askRemove(holiday)}
          />
        </div>
      )}
    </li>
  );
}

function AddFields({ ids, state }: { readonly ids: string; readonly state: HolidaysState }) {
  const { form } = state;
  // Im Betreiber-Zugriff (ADR 0075) sind Feiertage immer gesperrt, auch neben offenen Angeboten: Die Felder nehmen nichts
  // an und verweisen auf den Grund.
  const readOnly = useReadOnlyField(state.busy !== null);
  const lockId = useWriteLockReasonId(useWriteLock());
  const dateId = `${ids}-holiday-date`;
  const labelId = `${ids}-holiday-label`;
  const onEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void state.add();
  };
  return (
    <>
      <div className="field">
        <label className="field__label" htmlFor={dateId}>
          Datum
        </label>
        <input
          className="field__input"
          id={dateId}
          type="date"
          data-focus-key={HOLIDAY_KEYS.date}
          value={form.date}
          readOnly={readOnly}
          aria-required="true"
          aria-invalid={form.dateError === null ? undefined : true}
          aria-describedby={describedByOf(
            form.dateError === null ? undefined : `${dateId}-err`,
            lockId,
          )}
          onChange={(event) => state.setDate(event.target.value)}
          onKeyDown={onEnter}
        />
        {form.dateError === null ? null : (
          <p className="field__error" id={`${dateId}-err`}>
            {form.dateError}
          </p>
        )}
      </div>
      <div className="field">
        <label className="field__label" htmlFor={labelId}>
          Bezeichnung <span className="field__opt">· freiwillig</span>
        </label>
        <input
          className="field__input"
          id={labelId}
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          data-focus-key={HOLIDAY_KEYS.label}
          maxLength={MAX_OFFER_HOLIDAY_LABEL_LENGTH}
          value={form.label}
          readOnly={readOnly}
          aria-describedby={describedByOf(`${labelId}-hint`, lockId)}
          onChange={(event) => state.setLabel(event.target.value)}
          onKeyDown={onEnter}
        />
        <p className="field__hint" id={`${labelId}-hint`}>
          {LABEL_HINT}
        </p>
      </div>
    </>
  );
}

function AddForm({
  ids,
  why,
  state,
  onBlocked,
}: {
  readonly ids: string;
  readonly why: string | null;
  readonly state: HolidaysState;
  readonly onBlocked: (why: string) => void;
}) {
  const headingId = `${ids}-holiday-add`;
  const noticeId = `${ids}-holiday-notice`;
  const adding = state.busy === 'add';
  return (
    <form
      className="holiday-add"
      aria-labelledby={headingId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void state.add();
      }}
    >
      <h3 id={headingId}>Neuer Feiertag</h3>
      <AddFields ids={ids} state={state} />
      {state.form.notice === null ? null : (
        <div className="note note--error" id={noticeId}>
          <AlertIcon />
          <div>
            <span>{state.form.notice}</span>
          </div>
        </div>
      )}
      <BlockedLine why={why} />
      <ActButton
        label={adding ? ADDING : 'Feiertag eintragen'}
        icon={<PlusIcon />}
        why={adding ? null : (why ?? (state.busy === null ? null : SENDING_WHY))}
        busy={adding}
        {...(state.form.notice === null ? {} : { describedBy: noticeId })}
        focusKey={HOLIDAY_KEYS.add}
        counts={EVERY_TAP}
        onBlocked={onBlocked}
        onPress={() => void state.add()}
      />
    </form>
  );
}

export function OfferHolidays({
  ids,
  holidays,
  why,
  state,
  onBlocked,
}: {
  readonly ids: string;
  readonly holidays: readonly OwnerOfferHoliday[];
  // Sperrgrund für alle Änderungen (ohne Verbindung, Server gestört); `null`: frei.
  readonly why: string | null;
  readonly state: HolidaysState;
  readonly onBlocked: (why: string) => void;
}) {
  const headingId = `${ids}-holidays`;
  return (
    <section className="panel owner-offer-holidays" aria-labelledby={headingId}>
      <div className="panel__head">
        <h2 id={headingId}>
          {holidays.length === 0 ? 'Feiertage' : `Feiertage · ${holidays.length}`}
        </h2>
      </div>
      <SectionAccessReason />
      <p className="panel__hint">{HOLIDAYS_RULE}</p>
      {holidays.length === 0 ? (
        <p className="panel__hint">{NO_HOLIDAYS}</p>
      ) : (
        // `role="list"`: Mit `list-style: none` lassen manche Vorleser (Safari) die Liste sonst fallen.
        // eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe oben
        <ul className="setrows" role="list" aria-labelledby={headingId}>
          {holidays.map((holiday) => (
            <HolidayRow
              key={holiday.id}
              holiday={holiday}
              confirming={state.confirmId === holiday.id}
              why={why}
              state={state}
              onBlocked={onBlocked}
            />
          ))}
        </ul>
      )}
      <AddForm ids={ids} why={why} state={state} onBlocked={onBlocked} />
      <p className="panel__hint">{CLOSED_ELSEWHERE}</p>
    </section>
  );
}

// Ohne geladene Liste steht der Abschnitt nicht da; der Zustand des Eintragens bleibt trotzdem erhalten.
export function OfferHolidaysSection({
  ids,
  data,
  why,
  inputs,
}: {
  readonly ids: string;
  readonly data: OwnerOffersResponse | null;
  readonly why: string | null;
  readonly inputs: OfferHolidaysInputs;
}) {
  const state = useOfferHolidays(inputs, data?.upcoming_holidays ?? null, why);
  if (data === null) return null;
  return (
    <SectionReasonScope>
      <OfferHolidays
        ids={ids}
        holidays={data.upcoming_holidays}
        why={why}
        state={state}
        onBlocked={inputs.announce}
      />
    </SectionReasonScope>
  );
}
