import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { OrderDetail } from '@fluvo/schemas';
import {
  NOTICE_AFTER_ACKNOWLEDGING_TEXT,
  NOTICE_UNRECORDABLE_TEXT,
  NOTICE_WRITE_LOCKED_TEXT,
  ReprintNoticeDialog,
  reprintDoneText,
  settledElsewhereClosing,
  type ReprintClosedInfo,
  type ReprintClosing,
} from '../amend/ReprintNoticeDialog';
import type { OrderChangedBonApi } from '../api/order-changed-bon';
import { formatAddressLine } from '../orders/format';
import { needsAcknowledgement } from '../orders/needs-ack';
import { useWriteLock } from '../operator/write-lock';
import { useNoticeHeldBack } from '../orders/use-detail-reprint';
import type { DetailState } from './sheet-state';
import { useTapPause } from '../use-tap-pause';

// Offener Pflicht-Hinweis im Blatt der Seite „Heute“ (ADR 0022 Punkt 9), mit demselben Dialog wie die Übersicht. Er
// liegt über dem Blatt, das so lange inert ist (`inert`). Nach einer protokollierten Wahl lädt das Blatt neu; der eben
// entschiedene Stand (`notice_seq`) bietet ihn bis dahin nicht wieder an. Nach dem Schließen hat die Überschrift des
// Blatts den Fokus, und das Ergebnis wird im Blatt angesagt. Meldet der Server beim Wählen einen neueren Stand, liest
// das Blatt die Bestellung neu und reicht deren Adresse nach. Scheitert dieses stille Neuladen oder läuft es noch,
// bleibt der Dialog beim zuletzt gelesenen Stand stehen; erst ein gelesenes Detail ohne Hinweis schließt ihn. Ist die
// Wahl sicher nicht protokolliert oder unklar, ob sie ankam, bleibt die Aufforderung im Blatt stehen, bis es schließt.
// Ohne Zugang für die Wahl steht sie von Anfang an da, im Betreiber-Zugriff ohne diese Befugnis (ADR 0075) mit dessen
// Grund statt einer Aufforderung. Was der Dialog schon angesagt hat, sagt das Blatt nicht noch einmal.

export interface TodayReprint {
  readonly inert: boolean;
  readonly dialog: ReactNode;
  // Die stehende Aufforderung, still im Blatt.
  readonly warning: ReactNode;
  // Die Ansage nach einer Wahl: eine Live-Region, die von Anfang an außerhalb jedes inerten Teils steht. Würde sie im
  // selben Zug erreichbar, in dem ihr Text kommt, ließen manche Vorleseprogramme die Ansage fallen.
  readonly region: ReactNode;
  // „Nicht mehr vorhanden“ ist schon über `region` angesagt: Das Blatt zeigt den Satz dann nur still.
  readonly saidGone: boolean;
}

// Die Wahl ist nicht protokolliert (`null`) oder es ist unklar, ob sie ankam (`unconfirmed`).
interface Unrecorded {
  readonly orderId: string;
  readonly closing: null | 'unconfirmed';
}

interface SheetSaid {
  readonly id: number;
  readonly text: string;
}

// Schließt der Dialog — mit einer Wahl oder weil das neu gelesene Detail keinen Hinweis mehr trägt —, geht der Fokus
// auf die Überschrift, sobald das Blatt nicht mehr inert ist; nie ins Leere.
function useFocusWhenClosed(open: boolean, headingRef: RefObject<HTMLElement | null>) {
  const wasOpenRef = useRef(open);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (wasOpen && !open) headingRef.current?.focus();
  }, [open, headingRef]);
}

// Verschwindet der Dialog ohne Wahl hier, weil anderswo entschieden ist, sagt das Blatt es mit den Worten von „schon
// entschieden“ — oder „storniert“ bzw. „abgeschlossen“, wenn das gelesene Detail (`read`) so steht. Ist die
// Bestellung fort (`gone`), sagt es „nicht mehr vorhanden“ — hier, in der Region, die schon erreichbar war: Die des
// Blatts wird im selben Zug erst erreichbar, ihre Ansage ginge verloren. Nach einer Wahl hier sagt es der Dialog oder
// `sayOnce`.
export const SHEET_GONE_TEXT =
  'Diese Bestellung ist nicht mehr vorhanden. Bitte das Blatt schließen und neu laden.';
function useSettledElsewhere(
  open: boolean,
  gone: boolean,
  read: OrderDetail | null,
  say: (text: string) => void,
) {
  const [openBefore, setOpenBefore] = useState(open);
  const [chose, setChose] = useState(false);
  if (openBefore !== open) {
    setOpenBefore(open);
    setChose(false);
    if (!open && !chose) {
      say(gone ? SHEET_GONE_TEXT : reprintDoneText(settledElsewhereClosing(read?.status)));
    }
  }
  return () => setChose(true);
}

function isGoneSaid(said: SheetSaid | null): boolean {
  return said?.text === SHEET_GONE_TEXT;
}

// Das zuletzt gelesene Detail dieser Bestellung: Lädt das Blatt still neu oder scheitert das, bleibt es stehen. Ist die
// Bestellung fort, gilt nichts mehr.
function useLastReadOrder(detail: DetailState, orderId: string): OrderDetail | null {
  const ready = detail.kind === 'ready' && detail.order.id === orderId ? detail.order : null;
  const [last, setLast] = useState<OrderDetail | null>(ready);
  if (ready !== null && ready !== last) setLast(ready);
  if (ready !== null) return ready;
  if (detail.kind === 'not_found' || last?.id !== orderId) return null;
  return last;
}

// Was ohne Dialog im Blatt steht: erst quittieren (der Bon kam von selbst, FA-06 2a), oder hier lässt sich nicht wählen.
function silentRequest(
  order: OrderDetail | null,
  canRecord: boolean,
  locked: boolean,
): string | null {
  if (order?.reprint_notice === undefined) return null;
  if (locked) return NOTICE_WRITE_LOCKED_TEXT;
  if (needsAcknowledgement(order)) return NOTICE_AFTER_ACKNOWLEDGING_TEXT;
  return canRecord ? null : NOTICE_UNRECORDABLE_TEXT;
}

export function useTodayReprint(
  detail: DetailState,
  orderId: string,
  api: OrderChangedBonApi | undefined,
  onRecorded: () => void,
  onSessionExpired: () => void,
  headingRef: RefObject<HTMLElement | null>,
  // Entschieden ist: Die Liste des Tages liest still neu, damit „Fahrer-Bon prüfen“ geht.
  onSettled: () => void = () => undefined,
): TodayReprint {
  // Höchster Stand, über den schon entschieden ist, und das Detail, das ihn trug: Bis ein neues Detail gelesen ist, fragt
  // nur ein neuerer Stand wieder. Was das neu gelesene Detail sagt, gilt — auch derselbe Stand, wenn die Wahl nicht mehr
  // gilt (nach „Drucken“ entstand kein Bon).
  const [decided, setDecided] = useState<{
    readonly seq: number;
    readonly read: OrderDetail;
  } | null>(null);
  const [unrecorded, setUnrecorded] = useState<Unrecorded | null>(null);
  const [said, setSaid] = useState<SheetSaid | null>(null);
  // Neuerer Stand, den der Server beim Wählen meldete, als das Detail noch den alten trug.
  const [changedSeq, setChangedSeq] = useState(0);
  const order = useLastReadOrder(detail, orderId);
  const notice = order?.reprint_notice;
  const isUnrecorded = unrecorded?.orderId === orderId;
  const locked = useWriteLock('receipt') !== null;
  const silent = silentRequest(order, api !== undefined, locked);
  const open =
    order !== null &&
    notice !== undefined &&
    api !== undefined &&
    silent === null &&
    !isUnrecorded &&
    (decided?.read !== order || notice.notice_seq > decided.seq);
  useTapPause(String(open));
  const onExpiredChange = useNoticeHeldBack(open);
  useFocusWhenClosed(open, headingRef);
  const sayText = (text: string) => setSaid((last) => ({ id: (last?.id ?? 0) + 1, text }));
  const choseHere = useSettledElsewhere(open, detail.kind === 'not_found', order, sayText);

  const text = isUnrecorded ? reprintDoneText(unrecorded.closing) : silent;
  // Kein Dialog hat die Aufforderung gesagt: Das Blatt sagt sie einmal je Bestellung an.
  const [silentSaidFor, setSilentSaidFor] = useState<string | null>(null);
  if (text !== null && text === silent && silentSaidFor !== orderId) {
    setSilentSaidFor(orderId);
    sayText(text);
  }
  // Die Aufforderung steht still im Blatt, in keiner Live-Region: Der Dialog hat sie eben angesagt, ein zweites Mal
  // käme sie bei jedem Neulesen wieder. Die Ansage nach einer Wahl steht in einer Region, die immer da ist.
  const warning = text === null ? null : <p className="warn-note">{text}</p>;
  const region = (
    <div role="status" className="visually-hidden">
      {said === null ? null : <p key={said.id}>{said.text}</p>}
    </div>
  );
  const sayOnce = (closing: ReprintClosing, info: ReprintClosedInfo | undefined) => {
    if (info?.said !== true) sayText(reprintDoneText(closing, info?.copies));
  };
  const saidGone = isGoneSaid(said);
  if (!open) return { inert: false, dialog: null, warning, region, saidGone };
  return {
    inert: true,
    saidGone,
    warning,
    region,
    dialog: (
      <ReprintNoticeDialog
        key={order.id}
        api={api}
        orderId={order.id}
        orderNumber={order.order_number}
        notice={notice}
        newAddress={formatAddressLine(order.customer?.address ?? null)}
        onExpiredChange={onExpiredChange}
        onDecided={(closing, info) => {
          choseHere();
          sayOnce(closing, info);
          if (closing === null || closing === 'unconfirmed') {
            setUnrecorded({ orderId: order.id, closing });
            return;
          }
          setDecided({ seq: Math.max(notice.notice_seq, changedSeq), read: order });
          onRecorded();
          onSettled();
        }}
        onNoticeChanged={(changed) => {
          setChangedSeq(changed.notice_seq);
          onRecorded();
        }}
        onSessionExpired={onSessionExpired}
      />
    ),
  };
}
