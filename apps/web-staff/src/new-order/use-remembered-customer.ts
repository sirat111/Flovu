import { useCallback, useEffect, useRef, useState } from 'react';
import { phoneKeyOf, type DeliveryPlace, type RememberedCustomer } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import type { PhoneSuggestion } from './PhoneSuggestionList';
import { rememberedPlaceOf, type OrderDraft } from './order-draft';

// Gemerkter Kunde zur getippten Rufnummer (ADR 0066 Abschnitt 3a): Der Server findet nur den genauen Treffer
// auf die ganze Nummer. Gefragt wird erst ab `MIN_PHONE_DIGITS` Ziffern und nach `delayMs` Ruhe — nicht je Taste —
// und je Suchschlüssel nur einmal: dieselbe Nummer in anderer Schreibweise („030 …“, „+49 30 …“) fragt nicht
// noch einmal (Ortsnummer und volle Nummer bilden hier verschiedene Schluessel, das kostet hoechstens eine Anfrage
// mehr; die Ortsvorwahl kennt nur der Server). Nur online; offline, nach einem Fehler oder ohne Suchweg gibt es still keinen Vorschlag. Bremst der
// Server (429), wartet die Suche die genannte Frist ab und fragt dann genau einmal für die stehende Nummer neu.
// Ändert sich die Nummer oder verschwindet die Ansicht, wird eine laufende Anfrage abgebrochen (wie die Straßensuche).
//
// Die Antworten tragen Name und Adresse: Sie bleiben im Arbeitsspeicher dieser Ansicht (sie verschwinden mit ihr)
// und gehen nie in Adresse, Verlauf, Konsole oder Browser-Speicher (ADR 0038, ADR 0042).

// Ab so vielen Ziffern kann die Eingabe eine ganze Nummer sein: Eine Ortsrufnummer ohne Vorwahl ist auf dem Land
// oft nur vier- bis fünfstellig, kürzer ist sie praktisch nie. Weniger Ziffern fragen nicht.
export const MIN_PHONE_DIGITS = 5;

// Tipp-Pause vor der Anfrage: Wer die Nummer mitschreibt, setzt zwischen den Blöcken ab; erst danach fragen.
export const CUSTOMER_SEARCH_DELAY_MS = 500;

// Der Suchschlüssel, nach dem gefragt würde; `null`, solange zu wenige Ziffern dastehen.
export function lookupKeyOf(phone: string): string | null {
  if (phone.replace(/\D/g, '').length < MIN_PHONE_DIGITS) return null;
  return phoneKeyOf(phone);
}

export interface RememberedLookup {
  // Treffer zur stehenden Nummer; `null` ohne Treffer, ohne Antwort oder ohne Suche.
  readonly customer: RememberedCustomer | null;
  // Die Suche läuft für diese Ansicht (Suchweg vorhanden, online).
  readonly available: boolean;
}

type Search = NonNullable<NewOrderApi['searchRememberedCustomer']>;

export function useRememberedCustomer(
  search: Search | undefined,
  phone: string,
  options: {
    readonly offline: boolean;
    readonly onSessionExpired: () => void;
    readonly delayMs?: number | undefined;
  },
): RememberedLookup {
  const { offline, onSessionExpired, delayMs = CUSTOMER_SEARCH_DELAY_MS } = options;
  const available = search !== undefined && !offline;
  const key = available ? lookupKeyOf(phone) : null;

  // Antwort je Schlüssel, auch `null` (kein gemerkter Kunde). Fehler stehen nicht darin: dann fragt eine spätere
  // Eingabe wieder.
  const [answers, setAnswers] = useState<ReadonlyMap<string, RememberedCustomer | null>>(
    () => new Map(),
  );
  const answersRef = useRef(answers);
  const phoneRef = useRef(phone);
  const onExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    answersRef.current = answers;
    phoneRef.current = phone;
    onExpiredRef.current = onSessionExpired;
  });

  // Bremse des Servers: bis zum Ablauf keine Anfrage; danach stößt `retryTick` genau einen neuen Lauf an.
  const limitedRef = useRef(false);
  const limitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (limitTimerRef.current !== null) clearTimeout(limitTimerRef.current);
    };
  }, []);

  const startLimit = useCallback((seconds: number) => {
    if (!mountedRef.current) return;
    limitedRef.current = true;
    if (limitTimerRef.current !== null) clearTimeout(limitTimerRef.current);
    limitTimerRef.current = setTimeout(() => {
      limitedRef.current = false;
      limitTimerRef.current = null;
      setRetryTick((tick) => tick + 1);
    }, seconds * 1000);
  }, []);

  useEffect(() => {
    if (key === null || search === undefined || limitedRef.current) return;
    if (answersRef.current.has(key)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (limitedRef.current) return;
      // Die Nummer, wie sie jetzt dasteht; zum selben Schlüssel gehört dieselbe Antwort.
      const sent = phoneRef.current;
      void (async () => {
        try {
          const result = await search(sent, controller.signal);
          if (result.status === 'aborted') return;
          if (result.status === 'rate_limited') {
            startLimit(result.retryAfterSeconds);
            return;
          }
          if (!mountedRef.current) return;
          if (result.status === 'session_expired') {
            onExpiredRef.current();
            return;
          }
          if (result.status !== 'ok') return;
          setAnswers((previous) => new Map(previous).set(key, result.customer));
        } catch {
          // Die API wirft vertragsgemäß nicht; tut sie es doch, gibt es still keinen Vorschlag.
        }
      })();
    }, delayMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, search, delayMs, retryTick, startLimit]);

  return { customer: key === null ? null : (answers.get(key) ?? null), available };
}

const INCOMPLETE_TEXT = 'Ist die Rufnummer vollständig, erscheint ein gemerkter Kunde.';

// Nach der Übernahme kurz und einzeilig, auch im schmalen Zettel am Pilotgerät: Name und Adresse stehen sichtbar in
// den Feldern.
const KNOWN_TEXT = 'Gemerkter Kunde übernommen.';

function pickText(delivery: boolean): string {
  return `Gemerkten Kunden antippen, um ${delivery ? 'Name und Adresse' : 'den Namen'} zu übernehmen.`;
}

// Was die Rufnummer zum gemerkten Kunden zeigt (Prototyp `updatePhone`): den Treffer als Vorschlag, solange er nicht
// übernommen und die Liste nicht geschlossen ist; den Satz darunter; und eine Ansage, wenn ein Vorschlag erscheint —
// ohne Nummer, Name oder Adresse. Eine geschlossene Liste öffnet erst wieder, wenn sich die Nummer ändert. Wie im
// Prototyp (`psug.open`) gehört auch „Ist die Rufnummer vollständig …“ zur offenen Liste: Nach dem Verlassen des
// Feldes steht der Satz nicht mehr da und nimmt im Zettel keine Zeile weg.
export function usePhoneSuggestion(input: {
  readonly api: NewOrderApi;
  readonly draft: OrderDraft;
  // Abgeschickt: die Nummer ist nur lesbar, es wird nicht mehr gefragt.
  readonly locked: boolean;
  readonly offline: boolean;
  // Die geladene Ortsliste, für den Namen der Zone im Vorschlag; `null`, solange sie nicht geladen ist.
  readonly places: readonly DeliveryPlace[] | null;
  readonly onSessionExpired: () => void;
  readonly delayMs: number | undefined;
  // Nur das Personal des Restaurants bekommt gemerkte Kunden vorgeschlagen; im Betreiber-Zugriff fragt die Seite nicht.
  readonly allowed: boolean;
  readonly say: (text: string) => void;
  readonly onPick: (customer: RememberedCustomer) => void;
}): PhoneSuggestion {
  const { draft, places, say, onPick } = input;
  const phone = draft.customer.phone;
  // Mitnehmen hat keine Rufnummer (Gast am Tresen).
  const search =
    draft.orderType === 'takeaway' || input.locked || !input.allowed
      ? undefined
      : input.api.searchRememberedCustomer;
  const lookup = useRememberedCustomer(search, phone, {
    offline: input.offline,
    onSessionExpired: input.onSessionExpired,
    delayMs: input.delayMs,
  });
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const customer =
    lookup.customer !== null && !draft.knownCustomer && closedAt !== phone ? lookup.customer : null;

  // Nachgeführt während des Zeichnens: angesagt wird nur ein neu erscheinender Vorschlag.
  const [announced, setAnnounced] = useState<RememberedCustomer | null>(null);
  if (customer !== announced) {
    setAnnounced(customer);
    if (customer !== null) say('Gemerkter Kunde gefunden.');
  }

  const delivery = draft.orderType === 'delivery';
  const hint = draft.knownCustomer
    ? { text: KNOWN_TEXT, known: true }
    : customer !== null
      ? { text: pickText(delivery), known: false }
      : lookup.available && closedAt !== phone && /\d/.test(phone)
        ? { text: INCOMPLETE_TEXT, known: false }
        : null;
  const place = customer === null || places === null ? null : rememberedPlaceOf(customer, places);
  return {
    shown:
      customer === null ? null : { customer, placeName: place?.name ?? customer.city_district },
    hint,
    onPick: () => {
      if (customer !== null) onPick(customer);
    },
    onClose: () => setClosedAt(phone),
  };
}
