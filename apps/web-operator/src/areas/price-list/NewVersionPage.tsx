import {
  PRICE_LIST_MODULES,
  type OperatorPriceListResponse,
} from '@fluvo/schemas/operator-price-list';
import { useId } from 'react';
import { ErrorIcon, WarningIcon } from '../../icons';
import { InputForm } from '../../InputForm';
import { Link } from '../../router';
import { Failure, RETRY_HINT } from '../customers/Failure';
import { useLoaded } from '../customers/use-loaded';
import { loadPriceList, type PriceListResult } from './api';
import { Field } from './Field';
import { FIELD_LABELS, latestCreated, type FieldId } from './form-values';
import { PRICE_LIST_PATH } from './paths';
import { ALL_VERSIONS, FAILURES, useNewVersion, type FailureKind } from './use-new-version';
import { FAILED, formatDay, NET } from './words';

// Neue Fassung unter `/preisliste/neu`, vorausgefüllt mit der zuletzt angelegten.

const UNAVAILABLE: PriceListResult = { kind: 'unavailable' };

// Keine Live-Rolle: Vorgelesen wird die Meldung über die dauerhafte Region der App.
function CreateFailure({ kind }: { readonly kind: FailureKind }) {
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
      {kind === 'rejected' ? null : (
        <Link className="btn" to={PRICE_LIST_PATH}>
          {ALL_VERSIONS}
        </Link>
      )}
    </div>
  );
}

function NewVersionForm({ list }: { readonly list: OperatorPriceListResponse }) {
  const id = useId();
  const { values, changed, errors, failure, attempts, busy, domId, change, submit } =
    useNewVersion(list);
  const template = latestCreated(list);
  const replaces = list.versions.some((version) => version.valid_from === values.valid_from);

  const fieldProps = (field: FieldId) => ({
    id: domId(field),
    label: FIELD_LABELS[field],
    value: values[field],
    error: errors[field],
    readOnly: busy,
    onChange: (value: string) => change(field, value),
  });

  return (
    <InputForm
      className="form"
      changed={changed}
      saving={busy}
      attempts={attempts}
      aria-labelledby={`${id}-title`}
      onSubmit={(event) => void submit(event)}
    >
      <div className="form__group">
        <h2 className="form__title" id={`${id}-title`}>
          Neue Fassung
        </h2>
        <p className="form__hint">
          {template === null
            ? NET
            : `Vorausgefüllt mit der zuletzt angelegten Fassung, gültig ab ${formatDay(template.valid_from)}. ${NET}`}
        </p>
        <div className="form__row">
          <Field
            {...fieldProps('valid_from')}
            type="date"
            min={list.today}
            hints={[
              'Heute oder später.',
              ...(replaces
                ? [
                    `Ab ${formatDay(values.valid_from)} gibt es schon eine Fassung. Die neue ersetzt sie.`,
                  ]
                : []),
            ]}
          />
        </div>
      </div>
      <div className="form__group" role="group" aria-labelledby={`${id}-modules`}>
        <h2 className="form__title" id={`${id}-modules`}>
          Preis je Modul und Monat, in Euro
        </h2>
        <div className="form__row">
          {PRICE_LIST_MODULES.map((module) => (
            <Field key={module} {...fieldProps(module)} type="amount" />
          ))}
        </div>
      </div>
      <div className="form__group" role="group" aria-labelledby={`${id}-rate`}>
        <h2 className="form__title" id={`${id}-rate`}>
          Provision und Einrichtung
        </h2>
        <div className="form__row">
          <Field {...fieldProps('commission_rate')} type="amount" />
          <Field {...fieldProps('setup_fee')} type="amount" />
        </div>
      </div>
      <p className="op-quiet">
        Eine Fassung lässt sich nicht ändern oder löschen. Berichtigen: neue Fassung mit demselben
        Datum anlegen.
      </p>
      {failure === null ? null : <CreateFailure kind={failure} />}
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

export function NewVersionPage() {
  const { state, retry } = useLoaded(loadPriceList, UNAVAILABLE, `${FAILED} ${RETRY_HINT}`);

  if (state.kind === 'loading') return <p className="op-quiet">Formular wird geladen …</p>;
  if (state.kind !== 'ok') return <Failure title={FAILED} onRetry={retry} />;
  return <NewVersionForm list={state} />;
}
