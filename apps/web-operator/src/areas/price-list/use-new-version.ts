import type { OperatorPriceListResponse } from '@fluvo/schemas/operator-price-list';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { usePageHooks } from '../../page-hooks';
import { replacePath } from '../../router';
import { refusedFate, runSave, toldAfter, useAttempts } from '../../unsaved-input';
import { createVersion, type CreateResult } from './api';
import {
  DATE_IN_PAST,
  FIELD_LABELS,
  FIELD_ORDER,
  initialValues,
  NO_ERRORS,
  readForm,
  type FieldErrors,
  type FieldId,
} from './form-values';
import { PRICE_LIST_PATH, versionPath } from './paths';

export const FAILURES = {
  conflict: {
    title: 'Inzwischen gibt es eine neuere Fassung.',
    text: 'Diese hier wurde nicht angelegt. Erst alle Fassungen ansehen, dann neu ausfüllen.',
  },
  rejected: {
    title: 'Fassung nicht angelegt.',
    text: 'Der Server hat die Eingabe abgelehnt. Es wurde nichts angelegt.',
  },
  unclear: {
    title: 'Unklar, ob die Fassung angelegt wurde.',
    text: 'Sieh zuerst unter „Alle Fassungen“ nach, bevor du sie noch einmal anlegst.',
  },
  probably: {
    title: 'Vermutlich schon angelegt.',
    text: 'Beim vorigen Versuch blieb offen, ob es geklappt hat. Inzwischen gibt es eine neuere Fassung. Bitte unter „Alle Fassungen“ nachsehen, bevor du sie noch einmal anlegst.',
  },
} as const;
export type FailureKind = keyof typeof FAILURES;

export const ALL_VERSIONS = 'Alle Fassungen ansehen';

// Ein unerwarteter Fehler beim Senden sagt so wenig über den Ausgang wie ein Netzfehler.
const UNCLEAR: () => CreateResult = () => ({ kind: 'unclear' });

export function useNewVersion(list: OperatorPriceListResponse) {
  const { say, shout, sessionLost, lateFailure, newAttempt } = usePageHooks();
  const formId = useId();
  const [start] = useState(() => initialValues(list));
  const [values, setValues] = useState(start);
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [failure, setFailure] = useState<FailureKind | null>(null);
  const [busy, setBusy] = useState(false);
  // Jede Bitte ist ein neues Objekt, damit auch dieselbe zweimal wirkt.
  const [focus, setFocus] = useState<{ readonly id: FieldId } | null>(null);
  // Der Zustand kommt erst nach dem Zeichnen an; ein zweiter Klick davor darf keine zweite Fassung anlegen.
  const busyRef = useRef(false);
  const shown = useRef(false);
  const attempts = useAttempts();

  const domId = (id: FieldId): string => `${formId}-${id}`;

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  useEffect(() => {
    if (focus !== null) document.getElementById(`${formId}-${focus.id}`)?.focus();
  }, [focus, formId]);

  const change = (id: FieldId, value: string): void => {
    setValues((previous) => ({ ...previous, [id]: value }));
    setErrors((previous) => ({ ...previous, [id]: null }));
  };

  // Vorgelesen werden Anzahl und das erste Feld; seinen Fehler liest der Fokus vor, jeder weitere steht an seinem Feld.
  // `before`: was dazu noch zu sagen ist; zwei Ansagen nacheinander löschten einander.
  const showErrors = (found: FieldErrors, before = ''): void => {
    const wrong = FIELD_ORDER.filter((id) => found[id] !== null);
    const first = wrong[0];
    if (first === undefined) return;
    setErrors(found);
    setFocus({ id: first });
    const count = wrong.length === 1 ? 'Ein Feld' : `${wrong.length} Felder`;
    shout(`${before}${count} prüfen. ${FIELD_LABELS[first]}.`);
  };

  const fail = (kind: Exclude<FailureKind, 'probably'>): void => {
    const told = toldAfter(kind, attempts);
    if (shown.current) {
      setFailure(told);
      shout(`${FAILURES[told].title} ${FAILURES[told].text}`);
      return;
    }
    // Das Formular steht nicht mehr da; die Hülle trägt die Meldung.
    lateFailure({
      tone: told === 'rejected' ? 'error' : 'warning',
      input: refusedFate(attempts),
      title: `Preisliste: ${FAILURES[told].title}`,
      text: FAILURES[told].text,
      link: { to: PRICE_LIST_PATH, text: ALL_VERSIONS },
    });
  };

  const settle = (result: CreateResult): void => {
    switch (result.kind) {
      case 'created':
        // Wer das Formular schon verlassen hat, wird nicht zurückgeholt und hört höflich, worum es ging.
        if (!shown.current) {
          say('Preisliste: Fassung angelegt.');
          return;
        }
        // Ersetzt die Adresse des Formulars: „Zurück“ führt nicht in die abgeschickte Eingabe.
        replacePath(versionPath(result.version.id));
        shout('Fassung angelegt.');
        return;
      case 'signed-out':
        sessionLost(refusedFate(attempts));
        return;
      case 'valid-from-in-past':
        if (!shown.current) {
          fail('rejected');
          return;
        }
        // Der Fehler am Feld sagt nichts über einen früheren Versuch, dessen Ausgang offen blieb.
        if (attempts.doubtful) setFailure('unclear');
        showErrors(
          { ...NO_ERRORS, valid_from: DATE_IN_PAST },
          attempts.doubtful ? `${FAILURES.unclear.title} ` : '',
        );
        return;
      case 'conflict':
      case 'rejected':
      case 'unclear':
        fail(result.kind);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busyRef.current) return;
    const read = readForm(values, list);
    if (!read.ok) {
      showErrors(read.errors);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    const settleNotes = newAttempt(PRICE_LIST_PATH);
    const result = await runSave(attempts, () => createVersion(read.body)).catch(UNCLEAR);
    busyRef.current = false;
    setBusy(false);
    if (result.kind === 'created') settleNotes();
    settle(result);
  };

  const changed = FIELD_ORDER.some((id) => values[id] !== start[id]);
  return { values, changed, errors, failure, attempts, busy, domId, change, submit };
}
