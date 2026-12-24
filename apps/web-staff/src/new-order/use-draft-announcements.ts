import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { OrderQuoteDraft, OrderType } from '@fluvo/schemas';
import { useOutageCause } from '../connectivity/outage-cause';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { useInOperatorAccess } from '../operator/write-lock';
import { deliveryStatusText, type PlacesState } from './DeliveryFields';
import type { MenuState } from './MenuPanel';
import { closedBlockText, type OpeningKnown } from './opening-text';
import { NOTHING_SAID, nextSumAnnouncement, type SumSaid } from './OrderTicket';
import type { DraftStep } from './order-draft';
import type { MenuSearchState } from './use-menu-search';
import type { OrderPreviewState } from './use-order-preview';
import {
  NOTHING_SAID_STATUS,
  menuSaidText,
  nextSaid,
  nextSearchSaid,
  nextStatus,
  placesFailedText,
  type Said,
  type SearchSaid,
  type StatusSaid,
} from './announcements';

// Ansagen der Seite „Neue Bestellung“: Zustand und Effekte zu den drei Live-Regionen. Jeder Hook mit
// Effekt ist ein eigener, weil seine Stelle unter den Effekten der Seite das Verhalten trägt: die Seite
// ruft ihn genau dort auf, wo der Effekt laufen muss. Die übrigen führen ihren Stand während des
// Zeichnens nach (abgeleiteter Zustand).

export type SetSaid = Dispatch<SetStateAction<Said | null>>;

// Die Region für Handgriffe: `say` sagt einen Text an, `setSaid` setzt den Stand unmittelbar.
export function useAnnouncer() {
  const [said, setSaid] = useState<Said | null>(null);
  const say = (text: string) => setSaid(nextSaid(text));
  return { said, setSaid, say };
}

// Nach einer Ortswahl: „wird geprüft“ erst ansagen, wenn die Anfrage nach der Tipp-Pause
// hinausgeht — Pfeiltasten auf der Auswahl lösen bei jedem Schritt eine Wahl aus. `onRequest` geht an
// die Vorschau.
export function usePlaceCheckAnnouncement(setSaid: SetSaid) {
  const placeCheckRef = useRef(false);
  const onRequest = (body: OrderQuoteDraft) => {
    if (body.order_type !== 'delivery') placeCheckRef.current = false;
    if (!placeCheckRef.current) return;
    placeCheckRef.current = false;
    setSaid(nextSaid('Liefergebiet wird geprüft …'));
  };
  // Mit dem nächsten Senden der Vorschau „wird geprüft“ ansagen (`true`) oder nicht.
  const armPlaceCheck = (armed: boolean) => {
    placeCheckRef.current = armed;
  };
  return { armPlaceCheck, onRequest };
}

// Wechsel nach geschlossen: einmal mit der Uhrzeit ansagen, gleich bei welcher Bestellart. Was beim
// Einhängen schon galt, ist bekannt. Die Rückkehr sagen die Summe bzw. der Satz zur Lieferung an.
export function useClosedAnnouncement(
  nextOpening: OpeningKnown | null,
  connection: ConnectionStatus,
  timezone: string,
  now: () => number,
  setSaid: SetSaid,
): void {
  const closedNow = nextOpening !== null;
  const [closedSaid, setClosedSaid] = useState(closedNow);
  if (closedSaid !== closedNow && connection !== 'checking') {
    setClosedSaid(closedNow);
    if (nextOpening !== null) {
      const text = closedBlockText(nextOpening.reopensAt, timezone, now());
      setSaid(nextSaid(text));
    }
  }
}

// Zuletzt angesagter Stand der Summe; nachgeführt während des Zeichnens (abgeleiteter Zustand),
// damit eine Ansage nur bei einem neuen Stand erscheint. Beim Einhängen (anderer Entwurf,
// gemerkte Vorschau) wird nichts angesagt: der Stand beim ersten Zeichnen gilt als schon gesagt.
// Bei Lieferung schweigt sie; dort sagt der eine Satz zum Stand an (unten). Während Lieferung
// hält sie `NOTHING_SAID`: nach einem Wechsel zu Abholung oder Mitnehmen kommt kein veralteter
// Satz der Lieferung und kein „Summe steht wieder da“. Gibt den Text der Region zurück.
export function useSumAnnouncement(
  delivery: boolean,
  connection: ConnectionStatus,
  preview: OrderPreviewState,
): string | null {
  const [sumSaidAtMount] = useState(() =>
    delivery ? NOTHING_SAID : nextSumAnnouncement(NOTHING_SAID, preview),
  );
  const [sumSaid, setSumSaid] = useState<SumSaid>(sumSaidAtMount);
  // Während die Verbindung geprüft wird, schweigt die Summe: ein Fehlschlag kann noch zur Störung
  // gehören, die die Hülle ansagt (ADR 0045). Endet die Prüfung mit online, gilt er und wird gesagt.
  const nextSumSaid = delivery
    ? NOTHING_SAID
    : connection === 'checking'
      ? sumSaid
      : nextSumAnnouncement(sumSaid, preview);
  if (nextSumSaid !== sumSaid) setSumSaid(nextSumSaid);
  return delivery || nextSumSaid === sumSaidAtMount ? null : nextSumSaid.text;
}

// Der eine Satz zum Stand einer Lieferung (`deliveryStatusText`), nachgeführt während des
// Zeichnens: ändert er sich, während die Seite eingehängt ist, wird er einmal angesagt. Beim
// Einhängen gilt der aktuelle Satz als gesagt; ist noch keine Antwort da, wird die erste zur
// selben Fassung still übernommen. Ohne Lieferung (und nach einer Ortswahl) ist er vergessen.
// Gibt zurück, wie er vergessen wird (nach einer Ortswahl).
export function useDeliveryStatusAnnouncement(
  orderType: OrderType,
  nextOpening: OpeningKnown | null,
  preview: { readonly state: OrderPreviewState; readonly versionKey: string },
  connection: ConnectionStatus,
  setSaid: SetSaid,
): () => void {
  const statusForgotten = orderType !== 'delivery' || nextOpening !== null;
  const statusText = statusForgotten ? null : deliveryStatusText(preview.state);
  const [statusSaid, setStatusSaid] = useState<StatusSaid>(() => ({
    text: statusText,
    adoptVersion: statusText === null && !statusForgotten ? preview.versionKey : null,
  }));
  const statusStep = nextStatus(
    statusSaid,
    statusText,
    statusForgotten,
    preview.versionKey,
    preview.state.kind === 'ready',
  );
  // Während der Prüfung der Verbindung hält der Satz wie die Summe still (ADR 0045, siehe oben).
  if (statusStep.next !== statusSaid && connection !== 'checking') {
    setStatusSaid(statusStep.next);
    const said = statusStep.next.text;
    if (statusStep.announce && said !== null) setSaid(nextSaid(said));
  }
  return () => setStatusSaid(NOTHING_SAID_STATUS);
}

// Stand der Suche einmal ansagen, nie mit dem Begriff: die Zahl der Treffer je Begriff (wieder bei
// jedem Wechsel des Begriffs, auch zurück zu einem schon beantworteten), gebremst, gescheitert,
// unzulässig. Ein leeres Feld vergisst die letzte Ansage.
// Den Wechsel der Verbindung sagt die Hülle an, nicht die Suche: beim Wechsel nach offline wird der
// stehende Begriff nur gemerkt (erst Tippen während der Störung sagt einmal, warum es nichts gibt), und
// die Antwort der nach der Rückkehr wiederholten Suche zum selben Begriff wird nicht angesagt.
// Gibt zurück, wie die letzte Ansage vergessen wird (ein erneuter Fehler ist eine neue Nachricht).
export function useSearchAnnouncement(
  searchState: MenuSearchState,
  searchTerm: string,
  offline: boolean,
  setSaid: SetSaid,
): () => void {
  const cause = useOutageCause();
  const searchSaidRef = useRef<SearchSaid | null>(null);
  const searchOfflineRef = useRef(offline);
  useEffect(() => {
    const switched = searchOfflineRef.current !== offline;
    searchOfflineRef.current = offline;
    const step = nextSearchSaid(
      searchSaidRef.current,
      searchTerm,
      searchState,
      offline,
      switched,
      cause,
    );
    searchSaidRef.current = step.said;
    if (step.text !== null) setSaid(nextSaid(step.text));
  }, [searchState, searchTerm, offline, cause, setSaid]);
  return () => {
    searchSaidRef.current = null;
  };
}

// Scheitert das Laden der Orte, während Schritt 2 einer Lieferung offen ist: einmal ansagen.
export function usePlacesFailedAnnouncement(
  placesKind: PlacesState['kind'],
  step: DraftStep,
  delivery: boolean,
  offline: boolean,
  setSaid: SetSaid,
): void {
  const withPaper = !useInOperatorAccess();
  const cause = useOutageCause();
  const placesKindRef = useRef(placesKind);
  useEffect(() => {
    const before = placesKindRef.current;
    placesKindRef.current = placesKind;
    if (placesKind !== 'failed' || before === 'failed' || step !== 'customer' || !delivery) return;
    setSaid(nextSaid(placesFailedText(offline, withPaper, cause)));
    // Nur beim Scheitern ansagen; einen späteren Wechsel der Verbindung sagt die Hülle an.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placesKind, step, delivery, setSaid]);
}

// Ansage zum Stand der Karte nur bei ihrem eigenen Wechsel (Laden, Scheitern — offline mit dem Satz
// zum Papier), nie beim Wechsel der Verbindung: den sagt die Hülle an, und nach der Rückkehr lädt die
// Karte selbst still neu — ohne die alte Fehleransage und ohne „Karte wird geladen“.
export function useMenuAnnouncement(
  menu: MenuState,
  quietLoading: boolean,
  offline: boolean,
): string {
  const withPaper = !useInOperatorAccess();
  const cause = useOutageCause();
  const [menuSaid, setMenuSaid] = useState(() => ({
    state: menu,
    text: menuSaidText(menu, quietLoading, offline, withPaper, cause),
  }));
  if (menuSaid.state !== menu) {
    setMenuSaid({
      state: menu,
      text: menuSaidText(menu, quietLoading, offline, withPaper, cause),
    });
  }
  return menuSaid.text;
}
