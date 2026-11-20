import { useEffect, useRef } from 'react';
import type { CreateComboOutcome, UpdateComboOutcome } from '../api/owner-offers';
import type { SaveOutcome } from './offer-save-result';

// Anlegen und Ändern mit Idempotenz-Schlüssel: ein neuer Schlüssel je Speicher-Absicht, nicht je Tipp. Derselbe Inhalt
// nach einem offenen Ausgang (Netz, Zeitlimit, ein noch laufender gleicher Auftrag) geht mit demselben Schlüssel
// hinaus — so legt eine Wiederholung nichts doppelt an. Nach jeder sicheren Antwort gilt der Schlüssel nicht mehr.
// Läuft derselbe Schlüssel gerade in einer zweiten Anfrage, wartet die App die genannte Zeit, höchstens aber
// `MAX_WAIT_SECONDS` je Versuch (die Sperre des Blatts soll nie minutenlang halten), und fragt begrenzt oft neu.
// Verlässt der Inhaber die Seite, endet das Warten sofort und es geht keine weitere Anfrage hinaus; eine schon laufende
// HTTP-Anfrage bricht das nicht ab.

export const MAX_REPEATS = 3;
export const MAX_WAIT_SECONDS = 5;

export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;
export type SendKind = 'create' | 'update';

// Endet nach `ms` oder sobald `signal` abbricht; der Zeitgeber wird dann aufgeräumt.
export function defaultWait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

interface Held {
  readonly input: string;
  readonly key: string;
}

// Antworten, nach denen der Schlüssel bleibt: Der Ausgang ist offen, oder die Route hat vor dem Befehl abgelehnt
// (Drossel, Anmeldung, Recht) — dann hat der Server den Schlüssel nicht angesehen, und dieselbe Eingabe danach ist eine
// echte Wiederholung.
// Tagespreis und Kombi senden auf dieselbe Weise; jede Seite hält ihre eigenen Schlüssel.
export type KeyedOutcome = SaveOutcome | CreateComboOutcome | UpdateComboOutcome;

const waitOf = (outcome: KeyedOutcome): number | null =>
  outcome.status === 'in_progress' ? outcome.retryAfterSeconds : null;

const KEEPS_KEY: readonly KeyedOutcome['status'][] = [
  'unclear',
  'in_progress',
  'rate_limited',
  'session_expired',
  'forbidden',
];

export function useOfferSend(wait: Wait) {
  // Getrennte Plätze: Ein Ändern ersetzt nie den Schlüssel eines unklaren Anlegens.
  const keysRef = useRef<Readonly<Record<SendKind, Held | null>>>({ create: null, update: null });
  const abortRef = useRef<AbortController | null>(null);
  const waitRef = useRef(wait);
  useEffect(() => {
    waitRef.current = wait;
  });
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    return () => controller.abort();
  }, []);

  const hold = (kind: SendKind, held: Held | null) => {
    keysRef.current = { ...keysRef.current, [kind]: held };
  };

  const keyFor = (kind: SendKind, input: string): string => {
    const previous = keysRef.current[kind];
    if (previous?.input === input) return previous.key;
    const key = crypto.randomUUID();
    hold(kind, { input, key });
    return key;
  };

  // `input`: der Inhalt der Absicht (Angebot und Körper ohne Schlüssel). `onWait`: einmal, bevor zum ersten Mal
  // gewartet wird. Nach einem Abbruch kommt der letzte Ausgang zurück, ohne weitere Anfrage.
  const sendKeyed = async <O extends KeyedOutcome>(
    kind: SendKind,
    input: string,
    call: (key: string) => Promise<O>,
    onWait: () => void,
  ): Promise<O> => {
    const signal = abortRef.current?.signal;
    const key = keyFor(kind, input);
    let outcome = await call(key);
    for (let repeat = 0; repeat < MAX_REPEATS; repeat += 1) {
      const seconds = waitOf(outcome);
      if (seconds === null) break;
      if (signal === undefined || signal.aborted) return outcome;
      if (repeat === 0) onWait();
      await waitRef.current(Math.min(seconds, MAX_WAIT_SECONDS) * 1000, signal);
      if (signal.aborted) return outcome;
      outcome = await call(key);
    }
    if (!KEEPS_KEY.includes(outcome.status)) hold(kind, null);
    return outcome;
  };

  // Der Inhalt, dessen Schlüssel noch gilt; `null`: keiner.
  const heldInput = (kind: SendKind): string | null => keysRef.current[kind]?.input ?? null;

  // Derselbe Inhalt später ist eine neue Absicht und braucht einen neuen Schlüssel — sonst erkennt der Server eine
  // Wiederholung und schreibt nicht, obwohl inzwischen etwas anderes gespeichert ist. Beim Schließen oder Ersetzen
  // eines Blatts gilt das für Ändern (Änderungen sind Zielwerte; was doppelt ankäme, lehnt der Server ab und das Blatt
  // richtet sich neu aus), nicht für Anlegen: Ein unverändertes neues Anlegen soll kein zweites Angebot anlegen.
  const release = (kind: SendKind) => {
    hold(kind, null);
  };

  return { sendKeyed, heldInput, release };
}
