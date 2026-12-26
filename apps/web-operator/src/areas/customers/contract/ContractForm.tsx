import {
  CONTRACT_MAX_VALID_FROM,
  CONTRACT_MIN_VALID_FROM,
  CONTRACT_STATUSES,
  ContractStatusSchema,
  type OperatorContractResponse,
} from '@fluvo/schemas/operator-contract';
import type { OperatorCustomer } from '@fluvo/schemas/operator-customers';
import { useId } from 'react';
import { CheckIcon, ChevronIcon, ErrorIcon, WarningIcon } from '../../../icons';
import { InputForm } from '../../../InputForm';
import { Link } from '../../../router';
import { Field } from '../../price-list/Field';
import { MODULE_NAMES } from '../../price-list/words';
import type { TodayList } from './api';
import { dateHints, minimumOffered, OPTIONAL_MODULES, type OptionalModule } from './form';
import { customerPagePath } from './paths';
import { FAILURES, useContractForm, type FailureKind } from './use-contract-form';
import { customerLabel, sourceHint, STATUS_HINTS, STATUS_WORDS } from './words';

// Formular für eine neue Fassung unter `/kunden/<Kennung>/vertrag/neu`. Der Name des Kunden steht nur sichtbar in der
// Überschrift, nie in Ansage, Fehlermeldung, Adresse oder Titel.

type FormState = ReturnType<typeof useContractForm>;

const MONTHLY = 'Preis im Monat, in Euro';

// Keine Live-Rolle: Vorgelesen wird die Meldung über die dauerhafte Region der App.
function SendFailure({
  kind,
  tenantId,
}: {
  readonly kind: FailureKind;
  readonly tenantId: string;
}) {
  const { title, text } = FAILURES[kind];
  return (
    <div className="notes op-failure">
      <div className={`note ${kind === 'rejected' ? 'note--error' : 'note--warning'}`}>
        {kind === 'rejected' ? <ErrorIcon /> : <WarningIcon />}
        <div>
          <b>{title}</b>
          <span>{text}</span>
        </div>
      </div>
      <Link className="btn" to={customerPagePath(tenantId)}>
        Zum Kunden
      </Link>
    </div>
  );
}

function StatusField({ state }: { readonly state: FormState }) {
  const id = useId();
  const { status } = state.form;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        Status
      </label>
      <div className="field__box">
        <select
          className="field__input field__select"
          id={id}
          value={status}
          aria-describedby={`${id}-hint`}
          aria-disabled={state.busy ? true : undefined}
          onChange={(event) => {
            const parsed = ContractStatusSchema.safeParse(event.target.value);
            if (parsed.success) state.changeStatus(parsed.data);
          }}
        >
          {CONTRACT_STATUSES.map((value) => (
            <option key={value} value={value}>
              {STATUS_WORDS[value]}
            </option>
          ))}
        </select>
        <ChevronIcon />
      </div>
      <p className="field__hint" id={`${id}-hint`}>
        {STATUS_HINTS[status]}
      </p>
    </div>
  );
}

function ModuleFields({
  module,
  state,
}: {
  readonly module: 'base' | OptionalModule;
  readonly state: FormState;
}) {
  const name = MODULE_NAMES[module];
  const station = module === 'kitchen_station';
  const priceProps = {
    id: state.domId(module),
    hiddenPrefix: name,
    label: station ? 'Preis je Station, in Euro' : MONTHLY,
    value: state.form.values[module],
    error: state.errors[module],
    readOnly: state.busy,
    onChange: (value: string) => state.change(module, value),
  };
  return (
    <div className="op-module__fields">
      <Field {...priceProps} type="amount" />
      {station ? (
        <Field
          id={state.domId('station_count')}
          hiddenPrefix={name}
          label="Anzahl"
          type="whole"
          value={state.form.values.station_count}
          error={state.errors.station_count}
          readOnly={state.busy}
          onChange={(value) => state.change('station_count', value)}
        />
      ) : null}
    </div>
  );
}

function ModuleCheck({
  module,
  state,
}: {
  readonly module: OptionalModule;
  readonly state: FormState;
}) {
  const id = useId();
  const on = state.form.booked[module];
  const station = module === 'kitchen_station';
  // Ohne Küchenmanager keine Station: antippbar, aber wirkungslos. Der Grund steht sichtbar im Knopf und wird als
  // Beschreibung vorgelesen, nicht als Teil des Namens. Während des Sendens wirkt kein Kästchen.
  const locked = station && !state.form.booked.kitchen;
  return (
    <button
      type="button"
      className="check"
      role="checkbox"
      aria-checked={on}
      aria-labelledby={`${id}-name`}
      aria-describedby={station ? `${id}-part` : undefined}
      aria-disabled={locked || state.busy ? true : undefined}
      onClick={() => {
        if (!locked) state.flip(module);
      }}
    >
      <span className="check__box" aria-hidden="true">
        {on ? <CheckIcon /> : null}
      </span>
      <span className="check__name">
        <span id={`${id}-name`}>{MODULE_NAMES[module]}</span>
        {station ? (
          <span className="check__part" id={`${id}-part`}>
            Nur mit {MODULE_NAMES.kitchen}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function Modules({ state, later }: { readonly state: FormState; readonly later: boolean }) {
  const id = useId();
  return (
    <div className="form__group" role="group" aria-labelledby={id}>
      <h2 className="form__title" id={id}>
        Gebuchte Module
      </h2>
      <p className="form__hint">
        Preise je Monat. 0,00 heißt gebucht und kostenlos.
        {later ? ' Neu angehakte Module bekommen den Preis aus der Preisliste.' : ''}
      </p>
      <ul className="op-modules">
        <li>
          <div className="op-module" role="group" aria-label={MODULE_NAMES.base}>
            <p className="op-module__fixed">
              {MODULE_NAMES.base}
              <span className="visually-hidden">, </span>
              {'\u00a0'}
              <span className="field__opt">· immer dabei</span>
            </p>
            <ModuleFields module="base" state={state} />
          </div>
        </li>
        {OPTIONAL_MODULES.map((module) => (
          <li key={module}>
            <div className="op-module" role="group" aria-label={MODULE_NAMES[module]}>
              <ModuleCheck module={module} state={state} />
              {state.form.booked[module] ? <ModuleFields module={module} state={state} /> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ContractForm({
  customer,
  contract,
  todayList,
}: {
  readonly customer: OperatorCustomer;
  readonly contract: OperatorContractResponse;
  readonly todayList: TodayList;
}) {
  const id = useId();
  const tenantId = customer.tenant_id;
  const state = useContractForm({ tenantId, contract, todayList });
  const { form, errors, busy, domId } = state;
  const later = contract.versions.length > 0;

  const textField = (field: 'commission_rate' | 'setup_fee', label: string) => (
    <Field
      id={domId(field)}
      label={label}
      type="amount"
      value={form.values[field]}
      error={errors[field]}
      readOnly={busy}
      onChange={(value) => state.change(field, value)}
    />
  );

  return (
    <InputForm
      className="form"
      changed={state.changed}
      saving={busy}
      attempts={state.attempts}
      aria-labelledby={`${id}-title`}
      onSubmit={state.submit}
    >
      <div className="form__group">
        <h2 className="form__title" id={`${id}-title`}>
          {later ? 'Neue Fassung' : 'Erste Fassung'} für <bdi>{customerLabel(customer)}</bdi>
        </h2>
        <p className="form__hint">{sourceHint(state.source, state.failedDay)}</p>
        <div className="form__row">
          <Field
            id={domId('valid_from')}
            label="Gültig ab"
            type="date"
            min={CONTRACT_MIN_VALID_FROM}
            max={CONTRACT_MAX_VALID_FROM}
            value={form.values.valid_from}
            error={errors.valid_from}
            hints={dateHints(
              form.values.valid_from,
              contract.today,
              contract.versions,
              form.status,
            )}
            readOnly={busy}
            onChange={state.changeDate}
          />
          <StatusField state={state} />
        </div>
      </div>
      <Modules state={state} later={later} />
      <div className="form__group" role="group" aria-labelledby={`${id}-rate`}>
        <h2 className="form__title" id={`${id}-rate`}>
          Provision und Einrichtung
        </h2>
        <div className="form__row">
          {textField('commission_rate', 'Provision KI-Bestellungen, in Prozent')}
          {textField('setup_fee', 'Einrichtung einmalig, in Euro')}
        </div>
        {minimumOffered(form.booked) ? (
          <div className="form__row">
            <Field
              id={domId('minimum')}
              label="Mindestbetrag im Monat, in Euro"
              optional
              type="amount"
              value={form.values.minimum}
              error={errors.minimum}
              hints={['Liegt die Provision darunter, kommt die Differenz dazu.']}
              readOnly={busy}
              onChange={(value) => state.change('minimum', value)}
            />
          </div>
        ) : (
          <p className="op-quiet">Einen Mindestbetrag gibt es nur mit KI-Telefon oder WhatsApp.</p>
        )}
      </div>
      <p className="op-quiet">
        Eine Fassung lässt sich nicht ändern oder löschen. Berichtigen: neue Fassung mit demselben
        Datum anlegen.
      </p>
      {state.failure === null ? null : <SendFailure kind={state.failure} tenantId={tenantId} />}
      <button
        type="submit"
        className="btn btn--primary btn--big op-start"
        aria-disabled={busy ? true : undefined}
        aria-busy={busy ? true : undefined}
      >
        {busy ? 'Wird angelegt …' : 'Fassung anlegen'}
      </button>
    </InputForm>
  );
}
