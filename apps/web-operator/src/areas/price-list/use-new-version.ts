import type { OperatorPriceListResponse } from '@fluvo/schemas/operator-price-list';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { usePageHooks } from '../../page-hooks';
import { replacePath } from '../../router';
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
import { versionPath } from './paths';

export const FAILURES = {
  rejected: {
    title: 'Fassung nicht angelegt.',
    text: 'Der Server hat die Eingabe abgelehnt. Es wurde nichts angelegt.',
  },
  unclear: {
    title: 'Unklar, ob die Fassung angelegt wurde.',
    text: 'Sieh zuerst unter „Alle Fassungen“ nach, bevor du sie noch einmal anlegst.',
  },
} as const;
export type FailureKind = keyof typeof FAILURES;

// Ein unerwarteter Fehler beim Senden sagt so wenig über den Ausgang wie ein Netzfehler.
const UNCLEAR: () => CreateResult = () => ({ kind: 'unclear' });

export function useNewVersion(list: OperatorPriceListResponse) {
  const { shout, sessionLost } = usePageHooks();
  const formId = useId();
  const [values, setValues] = useState(() => initialValues(list));
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [failure, setFailure] = useState<FailureKind | null>(null);
  const [busy, setBusy] = useState(false);
  // Jede Bitte ist ein neues Objekt, damit auch dieselbe zweimal wirkt.
  const [focus, setFocus] = useState<{ readonly id: FieldId } | null>(null);
  // Der Zustand kommt erst nach dem Zeichnen an; ein zweiter Klick davor darf keine zweite Fassung anlegen.
  const busyRef = useRef(false);
  // Wer das Formular verlassen hat, wird von einer späten Antwort nicht zurückgeholt.
  const shown = useRef(false);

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
  const showErrors = (found: FieldErrors): void => {
    const wrong = FIELD_ORDER.filter((id) => found[id] !== null);
    const first = wrong[0];
    if (first === undefined) return;
    setErrors(found);
    setFocus({ id: first });
    const count = wrong.length === 1 ? 'Ein Feld' : `${wrong.length} Felder`;
    shout(`${count} prüfen. ${FIELD_LABELS[first]}.`);
  };

  const settle = (result: CreateResult): void => {
    switch (result.kind) {
      case 'created':
        // Ersetzt die Adresse des Formulars: „Zurück“ führt nicht in die abgeschickte Eingabe.
        replacePath(versionPath(result.version.id));
        shout('Fassung angelegt.');
        return;
      case 'signed-out':
        sessionLost();
        return;
      case 'valid-from-in-past':
        showErrors({ ...NO_ERRORS, valid_from: DATE_IN_PAST });
        return;
      case 'rejected':
      case 'unclear':
        setFailure(result.kind);
        shout(`${FAILURES[result.kind].title} ${FAILURES[result.kind].text}`);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busyRef.current) return;
    const read = readForm(values, list.today);
    if (!read.ok) {
      showErrors(read.errors);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    const result = await createVersion(read.body).catch(UNCLEAR);
    busyRef.current = false;
    if (!shown.current) return;
    setBusy(false);
    settle(result);
  };

  return { values, errors, failure, busy, domId, change, submit };
}
