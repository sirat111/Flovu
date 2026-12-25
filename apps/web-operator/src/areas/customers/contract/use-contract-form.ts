import {
  ContractDateSchema,
  type ContractStatus,
  type OperatorContractResponse,
} from '@fluvo/schemas/operator-contract';
import type { PriceListTerms } from '@fluvo/schemas/operator-price-list';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { usePageHooks } from '../../../page-hooks';
import { replacePath } from '../../../router';
import { refusedFate, runSave, useAttempts, type Attempts } from '../../../unsaved-input';
import { loadVersionOn, type VersionOnResult } from '../../price-list/api';
import { appendContract, type AppendResult, type TodayList } from './api';
import {
  changeDay,
  differs,
  FIELD_ORDER,
  fieldName,
  NO_ERRORS,
  readContractForm,
  startForm,
  toggle,
  touch,
  withoutFilled,
  withStatus,
  type FieldErrors,
  type FieldId,
  type OptionalModule,
} from './form';
import { customerPagePath } from './paths';

export const FAILURES = {
  conflict: {
    title: 'Inzwischen gibt es eine neuere Fassung.',
    text: 'Diese hier wurde nicht angelegt. Erst den Verlauf ansehen, dann neu ausfüllen.',
  },
  rejected: {
    title: 'Fassung nicht angelegt.',
    text: 'Der Server hat die Eingabe abgelehnt. Es wurde nichts angelegt.',
  },
  unclear: {
    title: 'Unklar, ob die Fassung angelegt wurde.',
    text: 'Sieh zuerst beim Kunden im Verlauf nach, bevor du sie noch einmal anlegst.',
  },
} as const;
export type FailureKind = keyof typeof FAILURES;

const WAIT_FOR_LIST = 'Die Preisliste wird noch geladen. Danach erneut anlegen.';

// Ein unerwarteter Fehler sagt so wenig über den Ausgang wie ein Netzfehler.
const UNCLEAR: () => AppendResult = () => ({ kind: 'unclear' });
const NO_LIST: () => VersionOnResult = () => ({ kind: 'unavailable' });

function useLatest<T>(value: T): { readonly current: T } {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  return latest;
}

// Eine Meldung nach dem Senden steht im Formular. Hat es die Person inzwischen verlassen, trägt sie die Hülle, ohne den
// Kunden zu nennen.
function useFailure(tenantId: string, shown: { readonly current: boolean }, attempts: Attempts) {
  const { shout, lateFailure } = usePageHooks();
  const [failure, setFailure] = useState<FailureKind | null>(null);
  const fail = (kind: FailureKind): void => {
    if (shown.current) {
      setFailure(kind);
      shout(`${FAILURES[kind].title} ${FAILURES[kind].text}`);
      return;
    }
    // Blieb ein früherer Versuch unklar, kann trotz der Ablehnung etwas angelegt sein.
    const input = refusedFate(attempts);
    const told = input === 'unclear' ? 'unclear' : kind;
    lateFailure({
      tone: told === 'rejected' ? 'error' : 'warning',
      input,
      title: `Vertrag: ${FAILURES[told].title}`,
      text: FAILURES[told].text,
      link: { to: customerPagePath(tenantId), text: 'Zum Kunden' },
    });
  };
  return { failure, setFailure, fail };
}

export function useContractForm({
  tenantId,
  contract,
  todayList,
}: {
  readonly tenantId: string;
  readonly contract: OperatorContractResponse;
  readonly todayList: TodayList;
}) {
  const { say, shout, sessionLost, newAttempt } = usePageHooks();
  const formId = useId();
  const { today, versions } = contract;
  // Ausweichliste für einen Tag ohne eigene Preisliste: die heutige.
  const todayTerms: PriceListTerms | null = todayList.kind === 'ok' ? todayList.version : null;

  const [start] = useState(() =>
    startForm(today, versions, todayList.kind === 'ok' ? todayList.version : 'unavailable'),
  );
  const [form, setForm] = useState(start.form);
  const [source, setSource] = useState(start.source);
  const [failedDay, setFailedDay] = useState<string | null>(
    todayList.kind === 'unavailable' ? today : null,
  );
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  // Jede Bitte ist ein neues Objekt, damit auch dieselbe zweimal wirkt.
  const [focus, setFocus] = useState<{ readonly id: FieldId } | null>(null);
  // Der Zustand kommt erst nach dem Zeichnen an; ein zweiter Klick davor darf keine zweite Fassung anlegen.
  const busyRef = useRef(false);
  const shown = useRef(false);
  const attempts = useAttempts();
  const { failure, setFailure, fail } = useFailure(tenantId, shown, attempts);
  // Die laufende Frage nach der Preisliste eines Tages; eine neue bricht sie ab.
  const listRequest = useRef<AbortController | null>(null);

  // Der gezeichnete Stand, damit eine späte Antwort mit ihm vergleicht statt mit dem beim Fragen.
  const shownForm = useLatest(form);

  const domId = (id: FieldId): string => `${formId}-${id}`;

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      listRequest.current?.abort();
      listRequest.current = null;
    };
  }, []);
  useEffect(() => {
    if (focus !== null) document.getElementById(`${formId}-${focus.id}`)?.focus();
  }, [focus, formId]);

  const change = (id: FieldId, value: string): void => {
    setForm((previous) => touch(previous, id, value));
    setErrors((previous) => ({ ...previous, [id]: null }));
  };

  const askList = async (day: string): Promise<void> => {
    const controller = new AbortController();
    listRequest.current = controller;
    const result = await loadVersionOn(day, controller.signal).catch(NO_LIST);
    if (controller.signal.aborted) return;
    listRequest.current = null;
    if (result.kind === 'signed-out') return sessionLost();
    const list = result.kind === 'unavailable' ? 'unavailable' : result.version;
    const before = shownForm.current;
    const next = changeDay(before, day, versions, list, todayTerms);
    // Sofort gezeichnet: Ein Klick zwischen Antwort und Zeichnen träfe sonst noch die alten Preise, und das Umschalten
    // eines Moduls schriebe sie über die neuen.
    flushSync(() => {
      setFailedDay(list === 'unavailable' ? day : null);
      setForm(next.form);
      setErrors((previous) => withoutFilled(previous, before, next.form));
      if (next.source !== null) setSource(next.source);
    });
    // Eine Ansage für alles: Ein zweites `say` gleich danach verschluckte das erste.
    if (next.said !== null) say(next.said);
  };

  const changeDate = (value: string): void => {
    change('valid_from', value);
    listRequest.current?.abort();
    listRequest.current = null;
    if (ContractDateSchema.safeParse(value).success) void askList(value);
    // Ohne gültigen Tag gibt es keine Preisliste, die fehlen könnte.
    else setFailedDay(null);
  };

  // Während des Sendens wirkt keine Eingabe: Gesendet wird, was beim Klick dastand.
  const changeStatus = (status: ContractStatus): void => {
    if (busyRef.current) return;
    setForm((previous) => withStatus(previous, status));
  };

  const flip = (module: OptionalModule): void => {
    if (busyRef.current) return;
    const { form: next, said } = toggle(form, module);
    if (said === null) return;
    setForm(next);
    say(said);
  };

  // Vorgelesen werden Anzahl und das erste Feld; seinen Fehler liest der Fokus vor.
  const showErrors = (found: FieldErrors): boolean => {
    const wrong = FIELD_ORDER.filter((id) => found[id] !== null);
    const first = wrong[0];
    if (first === undefined) return false;
    setErrors(found);
    setFocus({ id: first });
    const count = wrong.length === 1 ? 'Ein Feld' : `${wrong.length} Felder`;
    shout(`${count} prüfen. ${fieldName(first)}.`);
    return true;
  };

  const settle = (result: AppendResult): void => {
    switch (result.kind) {
      case 'created':
        // Wer das Formular schon verlassen hat, wird nicht zurückgeholt und hört, worum es ging.
        if (!shown.current) {
          say('Vertrag: Fassung angelegt.');
          return;
        }
        // Ersetzt die Adresse des Formulars: „Zurück“ führt nicht in die abgeschickte Eingabe.
        replacePath(customerPagePath(tenantId));
        // Höflich: Der Fokus auf der Überschrift der Kundenseite wird zuerst gelesen, die Ansage danach.
        say('Fassung angelegt.');
        return;
      case 'signed-out':
        sessionLost(refusedFate(attempts));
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
    // Erst wenn feststeht, welche Preise für den Tag gelten.
    if (listRequest.current !== null) {
      shout(WAIT_FOR_LIST);
      return;
    }
    const read = readContractForm(form, tenantId, contract.latest_version_no);
    if (!read.ok) {
      if (!showErrors(read.errors)) fail('rejected');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    const settleNotes = newAttempt(customerPagePath(tenantId));
    const result = await runSave(attempts, () => appendContract(read.body)).catch(UNCLEAR);
    busyRef.current = false;
    setBusy(false);
    if (result.kind === 'created') settleNotes();
    settle(result);
  };

  return {
    form,
    changed: differs(form, start.form),
    source,
    failedDay,
    errors,
    failure,
    attempts,
    busy,
    domId,
    change,
    changeDate,
    changeStatus,
    flip,
    submit,
  };
}
