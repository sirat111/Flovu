import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PrintCopyLabel } from '@fluvo/schemas';
import type { OrderReprintApi, ReprintOutcome } from '../api/order-reprint';
import { MAX_REPEATS, MAX_WAIT_SECONDS, defaultWait, type Wait } from '../api/repeat-wait';
import {
  COPY_TEXT,
  PRINT_FAILED_TEXT,
  PRINT_OFFLINE_TEXT,
  PRINT_RATE_LIMITED_TEXT,
  PRINT_UNCLEAR_TEXT,
  REFUSAL_TEXT,
  requestedHint,
} from './print-texts';
import { useReprintKeys, type ReprintKeys } from './reprint-keys';

// Nachdruck je Exemplar (FA-06 4d), mit Idempotenz-Schlüssel wie beim Speichern der Angebote (`use-offer-send`): je
// Tipp ein neuer Schlüssel; nur wenn der Ausgang offen ist (Netz, Zeitlimit, 5xx, ein noch laufender gleicher Auftrag)
// oder die Route vor dem Befehl ablehnte (Drossel, Anmeldung), bleibt er für dieses Exemplar stehen — so schickt der
// nächste Tipp denselben Schlüssel, und der Server antwortet mit dem früheren Ergebnis statt einen zweiten Bon
// anzulegen. Der behaltene Schlüssel liegt im Speicher `keys` über dem Blatt (`reprint-keys`), damit er Schließen und
// erneutes Öffnen übersteht; ohne ihn hält der Abschnitt einen eigenen. Läuft derselbe Schlüssel gerade in einer
// zweiten Anfrage, wartet die App die genannte Zeit (höchstens `MAX_WAIT_SECONDS`) und fragt begrenzt oft neu. Solange
// ein Exemplar angefordert wird, sendet ein weiterer Tipp darauf nichts; das andere Exemplar bleibt frei. Nach dem
// Abbau (Blatt zu, andere Bestellung) zeigt keine Antwort mehr etwas an und während des Wartens geht keine weitere
// Anfrage hinaus; eine sichere Antwort verbraucht den Schlüssel aber noch, weil der Speicher das Blatt überdauert.

export type CopyState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'requested' }
  | { readonly kind: 'failed'; readonly text: string };

// Schlüssel in der Live-Region: eine neue ID baut die Ansage neu auf, so wird auch ein gleicher Text erneut angesagt.
export interface PrintAnnouncement {
  readonly id: number;
  readonly text: string;
}

export interface UseReprintOptions {
  readonly api: OrderReprintApi;
  readonly orderId: string;
  readonly wait?: Wait | undefined;
  readonly onSessionExpired: () => void;
  // Die Bestellung gibt es nicht mehr (404).
  readonly onGone: () => void;
  // Inzwischen storniert: das Blatt lädt den Stand neu.
  readonly onCancelled: () => void;
  // Behaltene Schlüssel über dem Blatt; ohne Angabe nur für die Lebenszeit des Abschnitts.
  readonly keys?: ReprintKeys | undefined;
  // Hinweis nach dem Anfordern, nach dem Druckerzustand der Seite; ohne Angabe der Satz ohne bekannten Druckerzustand.
  readonly requestedHint?: string | undefined;
  // Dieses Exemplar ist angefordert: der Abschnitt lädt den Zustand der Exemplare neu.
  readonly onRequested?: ((copy: PrintCopyLabel) => void) | undefined;
}

type Copies = Readonly<Record<PrintCopyLabel, CopyState>>;

const IDLE: CopyState = { kind: 'idle' };
const NO_COPIES: Copies = { station: IDLE, fahrer_kunde: IDLE, single: IDLE };

const KEEPS_KEY: readonly ReprintOutcome['status'][] = [
  'unclear',
  'in_progress',
  'rate_limited',
  'session_expired',
];

function requestedText(copy: PrintCopyLabel, hint: string): string {
  return `${COPY_TEXT[copy].label} angefordert. ${hint}`;
}

// Text einer Antwort, die das Exemplar nicht angefordert hat.
function failureText(outcome: Exclude<ReprintOutcome, { status: 'requested' }>): string {
  switch (outcome.status) {
    case 'refused':
      return REFUSAL_TEXT[outcome.error];
    case 'rate_limited':
      return PRINT_RATE_LIMITED_TEXT;
    case 'unclear':
      return outcome.cause === 'connection' ? PRINT_OFFLINE_TEXT : PRINT_UNCLEAR_TEXT;
    case 'in_progress':
      return PRINT_UNCLEAR_TEXT;
    case 'rejected':
    case 'not_found':
    case 'session_expired':
      return PRINT_FAILED_TEXT;
  }
}

export function useReprint(options: UseReprintOptions) {
  const [copies, setCopies] = useState<Copies>(NO_COPIES);
  const [announcement, setAnnouncement] = useState<PrintAnnouncement | null>(null);
  const announcementIdRef = useRef(0);
  // Sofort gültig, noch im selben Tipp; der Zustand trägt die Sperre nur in die Knöpfe.
  const sendingRef = useRef<ReadonlySet<PrintCopyLabel>>(new Set());
  const ownKeys = useReprintKeys();
  const abortRef = useRef<AbortController | null>(null);
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    return () => controller.abort();
  }, []);

  const announce = useCallback((text: string) => {
    announcementIdRef.current += 1;
    setAnnouncement({ id: announcementIdRef.current, text });
  }, []);

  const setCopy = useCallback((copy: PrintCopyLabel, state: CopyState) => {
    setCopies((current) => ({ ...current, [copy]: state }));
  }, []);

  const send = useCallback(
    async (copy: PrintCopyLabel, signal: AbortSignal) => {
      sendingRef.current = new Set([...sendingRef.current, copy]);
      setCopy(copy, { kind: 'sending' });
      const { api, orderId, keys = ownKeys } = optionsRef.current;
      const key = keys.kept(orderId, copy) ?? crypto.randomUUID();
      keys.keep(orderId, copy, key);
      const call = async (): Promise<ReprintOutcome> => {
        try {
          return await api.requestReprint(orderId, { copy_label: copy, idempotency_key: key });
        } catch {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt der Knopf nicht gesperrt.
          return { status: 'unclear', cause: 'server' };
        }
      };
      let outcome = await call();
      for (let repeat = 0; repeat < MAX_REPEATS && outcome.status === 'in_progress'; repeat += 1) {
        if (signal.aborted) return;
        const wait = optionsRef.current.wait ?? defaultWait;
        await wait(Math.min(outcome.retryAfterSeconds, MAX_WAIT_SECONDS) * 1000, signal);
        if (signal.aborted) return;
        outcome = await call();
      }
      // Auch nach dem Abbau: der Speicher überdauert das Blatt, ein sicherer Ausgang verbraucht den Schlüssel.
      if (!KEEPS_KEY.includes(outcome.status)) keys.release(orderId, copy, key);
      if (signal.aborted) return;

      sendingRef.current = new Set([...sendingRef.current].filter((c) => c !== copy));
      const { onSessionExpired, onGone, onCancelled, onRequested } = optionsRef.current;
      if (outcome.status === 'not_found') {
        onGone();
        return;
      }
      if (outcome.status === 'session_expired') {
        setCopy(copy, IDLE);
        onSessionExpired();
        return;
      }
      if (outcome.status === 'requested') {
        setCopy(copy, { kind: 'requested' });
        announce(requestedText(copy, optionsRef.current.requestedHint ?? requestedHint(null)));
        onRequested?.(copy);
        return;
      }
      const text = failureText(outcome);
      setCopy(copy, { kind: 'failed', text });
      announce(text);
      if (outcome.status === 'refused' && outcome.error === 'order_cancelled') onCancelled();
    },
    [announce, setCopy, ownKeys],
  );

  // `blocked`: der Grund, warum gerade nichts angefordert werden kann. Ein Tipp sagt ihn dann nur an; sichtbar steht er
  // am Knopf, die Sperre des Betreiber-Zugriffs im Kopf des Blatts und kurz als Toast (`PrintSection`).
  const tap = useCallback(
    (copy: PrintCopyLabel, blocked: string | null) => {
      if (blocked !== null) {
        announce(blocked);
        return;
      }
      if (sendingRef.current.has(copy)) {
        announce(`${COPY_TEXT[copy].busy}.`);
        return;
      }
      const signal = abortRef.current?.signal;
      if (signal === undefined || signal.aborted) return;
      void send(copy, signal);
    },
    [announce, send],
  );

  return { copies, announcement, tap };
}
