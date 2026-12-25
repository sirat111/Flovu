import { PriceListDateSchema } from '@fluvo/schemas/operator-price-list';
import { useId, useState, type FormEvent } from 'react';
import { InputForm } from '../../InputForm';
import { usePageHooks } from '../../page-hooks';
import { Failure } from '../customers/Failure';
import type { PriceListResult } from './api';
import { Field } from './Field';
import { DATE_INVALID } from './form-values';
import { Terms } from './Terms';
import { DAY_FAILED, useDayPrices, type DayPrices, type DayState } from './use-day-prices';
import { formatDay } from './words';

// Ein Satz nennt Stichtag und Fassung: Das Feld kann schon einen anderen Tag zeigen als die Preise darunter.
function sentenceFor(state: DayState, today: string): string {
  if (state.kind === 'loading') return 'Preise werden geladen …';
  if (state.kind === 'unavailable') return '';
  const verb = state.on < today ? 'galt' : 'gilt';
  const version =
    state.version === null
      ? 'noch keine Fassung'
      : `die Fassung ab ${formatDay(state.version.valid_from)}`;
  return `Am ${formatDay(state.on)} ${verb} ${version}.`;
}

// „Preise am Stichtag“: Welche Fassung an einem Tag gilt, sagt immer der Server.
export function DayPricesBlock({
  today,
  initial,
  list,
}: {
  readonly today: string;
  readonly initial: DayPrices;
  readonly list: PriceListResult;
}) {
  const id = useId();
  const dayId = `${id}-on`;
  const headingId = `${id}-title`;
  const { focusHeading } = usePageHooks();
  const { state, asked, show } = useDayPrices(initial, list);
  const [day, setDay] = useState(initial.on);
  const [error, setError] = useState<string | null>(null);

  const ask = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!PriceListDateSchema.safeParse(day).success) {
      setError(DATE_INVALID);
      document.getElementById(dayId)?.focus();
      return;
    }
    show(day);
  };
  const retry = (on: string): void => {
    // Der Knopf verschwindet mit der Meldung; der Fokus geht deshalb an die Überschrift der Seite.
    focusHeading();
    show(on);
  };

  return (
    <section className="op-block" aria-labelledby={headingId}>
      <h2 id={headingId}>Preise am Stichtag</h2>
      {/* Steht im Feld ein anderer Tag als der zuletzt gefragte, ginge er beim Weggehen verloren. */}
      <InputForm className="op-day" changed={day !== asked} onSubmit={ask}>
        <Field
          id={dayId}
          label="Stichtag"
          type="date"
          value={day}
          error={error}
          onChange={(value) => {
            setDay(value);
            setError(null);
          }}
        />
        <button type="submit" className="btn">
          Anzeigen
        </button>
      </InputForm>
      {/* Steht immer da, damit Vorleser den Satz zu einem neuen Stichtag hören; Beträge stehen außerhalb. */}
      <p className="op-quiet" role="status">
        {sentenceFor(state, today)}
      </p>
      {state.kind === 'unavailable' ? (
        <Failure title={DAY_FAILED} onRetry={() => retry(state.on)} />
      ) : null}
      {state.kind === 'ok' && state.version !== null ? <Terms terms={state.version} /> : null}
    </section>
  );
}
