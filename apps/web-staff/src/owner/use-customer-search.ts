import { useCallback, useEffect, useRef, useState } from 'react';
import {
  OrderNumberLookupSchema,
  type CustomerDataLookupBody,
  type CustomerDataReport,
} from '@fluvo/schemas';
import type { OwnerCustomerDataApi } from '../api/owner-customer-data';
import { countText, foundParts, isNothingStored } from './customer-data-text';

// Suche der Seite „Kundendaten“: Art, Begriff, Prüfung vor dem Senden und das Ergebnis. Der Begriff lebt nur hier im
// Arbeitsspeicher der Seite (ADR 0038); er geht als POST-Body an den Server und nirgends sonst hin.

export type Mode = CustomerDataLookupBody['by'];

export type Result =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly lookup: CustomerDataLookupBody }
  | { readonly kind: 'throttled'; readonly seconds: number }
  | {
      readonly kind: 'done';
      readonly lookup: CustomerDataLookupBody;
      readonly report: CustomerDataReport;
    }
  | {
      readonly kind: 'erased';
      readonly byPhone: boolean;
      readonly customerEntries: number;
      readonly orders: number;
      readonly callbackTickets: number;
    };

export type Done = Extract<Result, { kind: 'done' }>;

export const TERM_KEY = 'q-term';
export const RESULT_KEY = 'h-result';

const MIN_PHONE_DIGITS = 6;
const PHONE_CHARS = /^[\d\s+()/-]+$/;

function termError(mode: Mode, term: string): string | null {
  if (mode === 'phone') {
    const digits = term.replace(/\D/g, '').length;
    return digits < MIN_PHONE_DIGITS || !PHONE_CHARS.test(term)
      ? 'Bitte die ganze Rufnummer eingeben, nur Ziffern.'
      : null;
  }
  return OrderNumberLookupSchema.safeParse(term).success
    ? null
    : 'Bitte eine Bestellnummer aus Ziffern eingeben, zum Beispiel 0405.';
}

function lookupOf(mode: Mode, term: string): CustomerDataLookupBody {
  return mode === 'phone'
    ? { by: 'phone', phone: term }
    : { by: 'order_number', order_number: term };
}

function foundText(report: CustomerDataReport, byPhone: boolean): string {
  if (isNothingStored(report)) return 'Nichts gespeichert.';
  return `${foundParts(report, byPhone).join(', ')} mit Kundendaten gefunden.`;
}

export function useCustomerSearch(
  api: OwnerCustomerDataApi,
  onSessionExpired: () => void,
  // Fokus nach dem nächsten Zeichnen; das Ziel entsteht oft erst dabei.
  focusLater: (key: string) => void,
) {
  const [mode, setMode] = useState<Mode>('phone');
  const [term, setTerm] = useState('');
  const [termProblem, setTermProblem] = useState<string | null>(null);
  const [result, setResult] = useState<Result>({ kind: 'idle' });
  // Nur für Vorleser.
  const [live, setLive] = useState('');
  const searchSeqRef = useRef(0);
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
  });

  // Die neueste Suche gewinnt.
  const runSearch = useCallback(
    async (lookup: CustomerDataLookupBody, buttonVanishes = false) => {
      searchSeqRef.current += 1;
      const seq = searchSeqRef.current;
      setResult({ kind: 'loading' });
      setLive('Sucht.');
      // Der gedrückte Knopf verschwindet mit dem alten Ergebnis: Der Fokus geht mit, statt auf die Seite zu fallen.
      if (buttonVanishes) focusLater(RESULT_KEY);
      const outcome = await api.search(lookup);
      if (seq !== searchSeqRef.current) return;
      if (outcome.status === 'ok') {
        setResult({ kind: 'done', lookup, report: outcome.report });
        focusLater(RESULT_KEY);
        setLive(foundText(outcome.report, lookup.by === 'phone'));
      } else if (outcome.status === 'session_expired') {
        onSessionExpiredRef.current();
        return;
      } else if (outcome.status === 'rate_limited') {
        // Den Grund sagt der Hinweis der Seite selbst.
        setResult({ kind: 'throttled', seconds: outcome.retryAfterSeconds });
        setLive('');
      } else {
        setResult({ kind: 'failed', lookup });
        setLive('');
      }
      if (outcome.status !== 'ok' && buttonVanishes) focusLater(TERM_KEY);
    },
    [api, focusLater],
  );

  const submit = () => {
    const trimmed = term.trim();
    const problem = termError(mode, trimmed);
    setTermProblem(problem);
    if (problem !== null) {
      focusLater(TERM_KEY);
      setLive(problem);
      return;
    }
    void runSearch(lookupOf(mode, trimmed));
  };

  const chooseMode = (next: Mode) => {
    if (next !== mode) {
      setMode(next);
      setTerm('');
      setTermProblem(null);
    }
    focusLater(TERM_KEY);
  };

  const changeTerm = (value: string) => {
    setTerm(value);
    setTermProblem(null);
  };

  // „Alles zu dieser Rufnummer zeigen“ aus einer Bestellung.
  const showPhone = (phone: string) => {
    setMode('phone');
    setTerm(phone);
    setTermProblem(null);
    void runSearch({ by: 'phone', phone }, true);
  };

  const markErased = (erased: Omit<Extract<Result, { kind: 'erased' }>, 'kind'>) => {
    setResult({ kind: 'erased', ...erased });
    setTerm('');
    focusLater(RESULT_KEY);
    setLive(
      [
        'Kundendaten gelöscht.',
        ...(erased.callbackTickets === 0
          ? []
          : [`${countText(erased.callbackTickets, 'Rückruf ist', 'Rückrufe sind')} gelöscht.`]),
        ...(erased.orders === 0 ? [] : ['Die Belege bleiben.']),
        ...(erased.byPhone ? ['Bestellungen ohne Rufnummer sind nicht dabei.'] : []),
      ].join(' '),
    );
  };

  const dropEntry = (done: Done) => {
    setResult({ ...done, report: { ...done.report, customer: null } });
    // Der Satz zum Treffer nennt den Eintrag noch.
    setLive('');
  };

  const reset = () => {
    setResult({ kind: 'idle' });
    focusLater(TERM_KEY);
  };

  return {
    mode,
    term,
    termProblem,
    result,
    live,
    runSearch,
    submit,
    chooseMode,
    changeTerm,
    showPhone,
    markErased,
    dropEntry,
    reset,
  };
}
