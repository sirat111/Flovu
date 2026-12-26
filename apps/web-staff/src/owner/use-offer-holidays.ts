import { useEffect, useRef, useState, type RefObject } from 'react';
import type { OwnerOfferHoliday } from '@fluvo/schemas';
import type { AddHolidayOutcome, OfferCommandOutcome, OwnerOffersApi } from '../api/owner-offers';
import { useWorkHold } from '../pwa/work-holds';
import {
  addedText,
  cleanLabel,
  CONFLICT_TEXT,
  DATE_MISSING,
  HOLIDAY_KEYS,
  holidayRemoveKey,
  holidayYesKey,
  KEY_REUSED,
  NOT_ACCEPTED,
  NOT_LISTED,
  OWNER_ONLY,
  removedNotReloadedText,
  removedText,
  SENDING_WHY,
  STILL_RUNNING,
  stillListedText,
  tooMany,
  UNCLEAR_ADD,
} from './offer-holidays-text';
import type { RequestFocus } from './offers-page-hooks';
import { MAX_REPEATS, MAX_WAIT_SECONDS, type Wait } from './use-offer-send';
import type { ReloadOutcome } from './use-offers-load';

// Feiertage eintragen und entfernen (ADR 0065, Variante B). Ein Idempotenz-Schlüssel je Absicht (Datum und
// Bezeichnung), wie beim Speichern eines Angebots: Er bleibt nach einem offenen Ausgang und nach Ablehnungen vor dem
// Befehl (Drossel, Anmeldung, Recht), sonst gilt er nicht mehr. Er gilt auch nicht mehr, sobald eine geladene Liste den
// Tag zeigt (dann ist die Absicht erfüllt) oder der Tag entfernt ist (dann ist ein neues Eintragen eine neue Absicht).
// Ein Erfolg zählt erst, wenn die neu geladene Liste den Tag zeigt — die zurückgegebene Kennung allein beweist nichts
// (eine Wiederholung unter altem Schlüssel nach dem Entfernen meldet die Kennung des entfernten Eintrags). Während
// gesendet wird, ist die Eingabe fest, damit Fehler und Leeren zur gesendeten Eingabe gehören. Die App prüft kein Datum.

export interface HolidayForm {
  readonly date: string;
  readonly label: string;
  readonly dateError: string | null;
  // Hinweis über „Feiertag eintragen“, der keinem Feld gehört.
  readonly notice: string | null;
}

const EMPTY: HolidayForm = { date: '', label: '', dateError: null, notice: null };

const KEEPS_KEY: readonly AddHolidayOutcome['status'][] = [
  'unclear',
  'in_progress',
  'rate_limited',
  'session_expired',
  'forbidden',
];

export type HolidayBusy = 'add' | 'remove' | null;

export interface OfferHolidaysInputs {
  readonly api: OwnerOffersApi;
  readonly wait: Wait;
  readonly reload: () => Promise<ReloadOutcome>;
  readonly announce: (text: string, toast?: boolean) => void;
  readonly requestFocus: RequestFocus;
  readonly onSessionExpired: () => void;
}

type Shown = { readonly field: string } | { readonly notice: string };

function rejectedText(outcome: Exclude<AddHolidayOutcome, { status: 'ok' | 'unclear' }>): Shown {
  switch (outcome.status) {
    case 'conflict':
      return { field: CONFLICT_TEXT[outcome.error] };
    case 'invalid':
      return { notice: NOT_ACCEPTED };
    case 'key_reused':
      return { notice: KEY_REUSED };
    case 'in_progress':
      return { notice: STILL_RUNNING };
    case 'rate_limited':
      return { notice: tooMany(outcome.retryAfterSeconds, 'eintragen') };
    case 'forbidden':
      return { notice: OWNER_ONLY };
    case 'not_found':
    case 'session_expired':
      return { notice: UNCLEAR_ADD };
  }
}

function listedOn(result: ReloadOutcome, date: string): OwnerOfferHoliday | undefined {
  return result.kind === 'ok'
    ? result.data.upcoming_holidays.find((h) => h.holiday_date === date)
    : undefined;
}

function removeText(outcome: OfferCommandOutcome, result: ReloadOutcome, date: string): string {
  if (outcome.status === 'rate_limited') return tooMany(outcome.retryAfterSeconds, 'entfernen');
  if (outcome.status === 'forbidden') return OWNER_ONLY;
  // Der Server hat bestätigt; nur die Liste ist alt.
  if (outcome.status === 'ok' && result.kind === 'failed') return removedNotReloadedText(date);
  return stillListedText(date);
}

// Ob ein Tag nach dem Entfernen weg ist: laut Server oder laut neu geladener Liste.
function dayGoneAfter(outcome: OfferCommandOutcome, result: ReloadOutcome, date: string): boolean {
  if (outcome.status === 'ok') return true;
  return (
    result.kind === 'ok' && !result.data.upcoming_holidays.some((h) => h.holiday_date === date)
  );
}

// Ein gehaltener Schlüssel und das, wofür er gilt.
type Held = { readonly date: string; readonly input: string; readonly key: string };
type KeyBox = { current: Held | null };

function keyFor(box: KeyBox, date: string, input: string): string {
  if (box.current?.input === input) return box.current.key;
  const key = crypto.randomUUID();
  box.current = { date, input, key };
  return key;
}

// Derselbe Auftrag läuft gerade in einer zweiten Anfrage: kurz warten, höchstens `MAX_WAIT_SECONDS` je Versuch.
// Verlässt der Inhaber die Seite, geht keine weitere Anfrage hinaus.
async function sendHolidayAdd(
  api: OwnerOffersApi,
  box: KeyBox,
  signal: AbortSignal | undefined,
  wait: Wait,
  date: string,
  label: string | null,
): Promise<AddHolidayOutcome> {
  const key = keyFor(box, date, JSON.stringify([date, label]));
  const call = () => api.addHoliday({ holiday_date: date, label, idempotency_key: key });
  let outcome = await call();
  for (let repeat = 0; repeat < MAX_REPEATS && outcome.status === 'in_progress'; repeat += 1) {
    if (signal === undefined || signal.aborted) return outcome;
    await wait(Math.min(outcome.retryAfterSeconds, MAX_WAIT_SECONDS) * 1000, signal);
    if (signal.aborted) return outcome;
    outcome = await call();
  }
  if (!KEEPS_KEY.includes(outcome.status)) box.current = null;
  return outcome;
}

// Bricht ab, sobald der Inhaber die Seite verlässt.
function useAbortOnLeave(): RefObject<AbortController | null> {
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    return () => controller.abort();
  }, []);
  return abortRef;
}

// `holidays`: die zuletzt geladene Liste; zeigt sie den gehaltenen Tag, ist dessen Schlüssel erledigt. `why`: der
// Sperrgrund der Seite (ohne Verbindung, Server gestört); er gilt für jeden Weg des Absendens, auch für Enter.
export function useOfferHolidays(
  inputs: OfferHolidaysInputs,
  holidays: readonly OwnerOfferHoliday[] | null,
  why: string | null,
) {
  const { api, reload, announce, requestFocus, onSessionExpired } = inputs;
  const [form, setForm] = useState<HolidayForm>(EMPTY);
  const [busy, setBusy] = useState<HolidayBusy>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // Ein Neuladen nähme die Eingabe weg oder ließe offen, ob der Tag eingetragen ist.
  useWorkHold(busy !== null || form.date !== '' || form.label !== '');
  // Sofort gesetzt, nicht erst nach dem Zeichnen: Ein Doppeltipp sendet nur einmal.
  const busyRef = useRef(false);
  const keyRef = useRef<Held | null>(null);
  const abortRef = useAbortOnLeave();
  const waitRef = useRef(inputs.wait);
  useEffect(() => {
    waitRef.current = inputs.wait;
  });
  useEffect(() => {
    const held = keyRef.current;
    if (held !== null && holidays?.some((h) => h.holiday_date === held.date) === true) {
      keyRef.current = null;
    }
  }, [holidays]);

  const sendAdd = (date: string, label: string | null) =>
    sendHolidayAdd(api, keyRef, abortRef.current?.signal, waitRef.current, date, label);

  const showNotice = (notice: string) => {
    setForm((current) => ({ ...current, notice }));
    announce(notice);
  };

  const showRejection = async (
    outcome: Exclude<AddHolidayOutcome, { status: 'ok' | 'unclear' }>,
  ) => {
    const shown = rejectedText(outcome);
    if ('notice' in shown) {
      showNotice(shown.notice);
      return;
    }
    setForm((current) => ({ ...current, dateError: shown.field }));
    announce(shown.field);
    requestFocus(HOLIDAY_KEYS.date);
    // „Gibt es schon“: Die Liste lädt neu, damit der Tag dasteht.
    if (outcome.status === 'conflict' && outcome.error === 'holiday_exists') await reload();
  };

  const afterAnswer = async (outcome: AddHolidayOutcome, date: string, label: string | null) => {
    if (outcome.status === 'session_expired') {
      onSessionExpired();
      return;
    }
    if (outcome.status !== 'ok' && outcome.status !== 'unclear') {
      await showRejection(outcome);
      return;
    }
    const result = await reload();
    if (result.kind === 'session_expired') return;
    const listed = listedOn(result, date);
    // Steht am Tag ein Eintrag mit anderer Bezeichnung, war er schon vorher da: kein Erfolg, die Eingabe bleibt.
    if (listed !== undefined && cleanLabel(listed.label ?? '') !== label) {
      keyRef.current = null;
      setForm((current) => ({ ...current, dateError: CONFLICT_TEXT.holiday_exists }));
      announce(CONFLICT_TEXT.holiday_exists);
      requestFocus(HOLIDAY_KEYS.date);
      return;
    }
    if (listed !== undefined) {
      keyRef.current = null;
      setForm(EMPTY);
      announce(addedText(date), true);
      requestFocus(holidayRemoveKey(listed.id));
      return;
    }
    // Ein Erfolg ohne Eintrag in der Liste ist keiner; der Schlüssel ist schon frei. Bei offenem Ausgang bleibt er.
    showNotice(outcome.status === 'ok' ? NOT_LISTED : UNCLEAR_ADD);
  };

  const begin = (kind: Exclude<HolidayBusy, null>): boolean => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(kind);
    return true;
  };
  const end = () => {
    busyRef.current = false;
    setBusy(null);
  };

  const add = async () => {
    const blocked = why ?? (busyRef.current ? SENDING_WHY : null);
    if (blocked !== null) {
      announce(blocked);
      return;
    }
    // Ein halb ausgefülltes Datumsfeld liefert wie ein leeres keinen Wert.
    if (form.date === '') {
      setForm((current) => ({ ...current, dateError: DATE_MISSING }));
      announce(DATE_MISSING);
      requestFocus(HOLIDAY_KEYS.date);
      return;
    }
    if (!begin('add')) return;
    const date = form.date;
    const label = cleanLabel(form.label);
    setForm((current) => ({ ...current, notice: null, dateError: null }));
    try {
      await afterAnswer(await sendAdd(date, label), date, label);
    } finally {
      end();
    }
  };

  // Während des Sendens bleibt die Eingabe, wie sie gesendet wurde.
  const setDate = (date: string) => {
    if (busyRef.current) return;
    setForm((current) => ({ ...current, date, dateError: null, notice: null }));
  };
  const setLabel = (label: string) => {
    if (busyRef.current) return;
    setForm((current) => ({ ...current, label, notice: null }));
  };

  const askRemove = (holiday: OwnerOfferHoliday) => {
    setConfirmId(holiday.id);
    requestFocus(holidayYesKey(holiday.id));
  };
  const cancelRemove = (holiday: OwnerOfferHoliday) => {
    setConfirmId(null);
    requestFocus(holidayRemoveKey(holiday.id));
  };

  const remove = async (holiday: OwnerOfferHoliday) => {
    if (!begin('remove')) return;
    try {
      const outcome = await api.removeHoliday(holiday.id);
      if (outcome.status === 'session_expired') {
        onSessionExpired();
        return;
      }
      const result = await reload();
      if (result.kind === 'session_expired') return;
      // Entfernt ist der Tag (laut Server oder laut neuer Liste): Ein neues Eintragen ist eine neue Absicht.
      const dayGone = dayGoneAfter(outcome, result, holiday.holiday_date);
      if (dayGone && keyRef.current?.date === holiday.holiday_date) keyRef.current = null;
      setConfirmId(null);
      const gone =
        result.kind === 'ok' && !result.data.upcoming_holidays.some((h) => h.id === holiday.id);
      if (gone) {
        announce(removedText(holiday.holiday_date), true);
        requestFocus(HOLIDAY_KEYS.date);
        return;
      }
      announce(removeText(outcome, result, holiday.holiday_date));
      requestFocus(holidayRemoveKey(holiday.id));
    } finally {
      end();
    }
  };

  return { form, busy, confirmId, setDate, setLabel, add, askRemove, cancelRemove, remove };
}

export type OfferHolidays = ReturnType<typeof useOfferHolidays>;
