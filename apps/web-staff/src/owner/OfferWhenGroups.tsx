import type { ReactNode } from 'react';
import { OrderTypeSchema } from '@fluvo/schemas';
import { TickIcon } from '../icons';
import { toggleAllDays, toggleDay, toggleHolidays, toggleType, type OfferForm } from './offer-form';
import type { FieldConflicts } from './offer-merge';
import type { SheetControls } from './offer-sheet-controls';
import { KEYS } from './offer-sheet-text';
import { HOLIDAY_CHIP_HINT } from './offer-holidays-text';
import { TYPE_NAME, WEEK } from './offers-text';

// „Gilt an“ und „Bestellarten“ im Blatt „Angebot“: Mehrfachwahl mit `aria-pressed`, nie nur über Farbe. „Jeden Tag“
// schaltet alle sieben und sagt das im Namen; „Feiertag“ hinter Sonntag lässt das Angebot zusätzlich an den
// eingetragenen Feiertagen gelten (ADR 0065, Variante B). Der Fehler einer Gruppe steht in ihrem Namen; der inzwischen anderswo
// gespeicherte Wert (beide haben dasselbe geändert) steht ebenso darin.

function Chip({
  on,
  focusKey,
  counts,
  onPress,
  children,
}: {
  readonly on: boolean;
  readonly focusKey: string;
  readonly counts: SheetControls['counts'];
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="btn"
      aria-pressed={on}
      data-focus-key={focusKey}
      onClick={(event) => {
        if (counts(event)) onPress();
      }}
    >
      {on ? <TickIcon /> : null}
      {children}
    </button>
  );
}

function Group({
  id,
  title,
  error,
  saved,
  hint,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly error: string | undefined;
  readonly saved: string | undefined;
  // Erklärsatz unter der Gruppe, als Beschreibung mit ihr verknüpft.
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="sheet__group">
      <h3 id={id}>{title}</h3>
      <div
        className="chips"
        role="group"
        aria-labelledby={[
          id,
          ...(error === undefined ? [] : [`${id}-err`]),
          ...(saved === undefined ? [] : [`${id}-saved`]),
        ].join(' ')}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
      >
        {children}
      </div>
      {hint === undefined ? null : (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {saved === undefined ? null : (
        <p className="field__hint" id={`${id}-saved`}>
          {saved}
        </p>
      )}
      {error === undefined ? null : (
        <p className="field__error" id={`${id}-err`}>
          {error}
        </p>
      )}
    </div>
  );
}

export function OfferWhenGroups({
  c,
  form,
  conflicts,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly conflicts: FieldConflicts;
}) {
  const all = form.weekdays.length === WEEK.length;
  return (
    <>
      <Group
        id={`${c.ids}-days`}
        title="Gilt an"
        error={form.errors.fields.days}
        saved={conflicts.days}
        hint={HOLIDAY_CHIP_HINT}
      >
        <Chip
          on={all}
          focusKey={KEYS.allDays}
          counts={c.counts}
          onPress={() => c.edit(toggleAllDays)}
        >
          <span aria-hidden="true">Jeden Tag</span>
          <span className="visually-hidden">Jeden Tag, schaltet alle sieben Tage</span>
        </Chip>
        {WEEK.map((entry) => (
          <Chip
            key={entry.day}
            on={form.weekdays.includes(entry.day)}
            focusKey={`day-${entry.day}`}
            counts={c.counts}
            onPress={() => c.edit((f) => toggleDay(f, entry.day))}
          >
            <span aria-hidden="true">{entry.short}</span>
            <span className="visually-hidden">{entry.long}</span>
          </Chip>
        ))}
        <Chip
          on={form.holidays}
          focusKey={KEYS.holidays}
          counts={c.counts}
          onPress={() => c.edit(toggleHolidays)}
        >
          <span aria-hidden="true">Feiertag</span>
          <span className="visually-hidden">
            Feiertag, gilt zusätzlich an den eingetragenen Feiertagen
          </span>
        </Chip>
      </Group>
      <Group
        id={`${c.ids}-types`}
        title="Bestellarten"
        error={form.errors.fields.types}
        saved={conflicts.types}
      >
        {OrderTypeSchema.options.map((type) => (
          <Chip
            key={type}
            on={form.orderTypes.includes(type)}
            focusKey={`type-${type}`}
            counts={c.counts}
            onPress={() => c.edit((f) => toggleType(f, type))}
          >
            {TYPE_NAME[type]}
          </Chip>
        ))}
      </Group>
    </>
  );
}
