import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { OrderDetail, ReprintNotice } from '@fluvo/schemas';
import {
  NOTICE_AFTER_ACKNOWLEDGING_TEXT,
  NOTICE_UNRECORDABLE_TEXT,
  NOTICE_WRITE_LOCKED_TEXT,
  reprintDoneText,
  settledElsewhereClosing,
  type ReprintClosing,
  type SettledClosing,
} from '../amend/ReprintNoticeDialog';
import type { Layer, OrderTarget } from './end-actions';
import { useHeldEntry } from '../new-order/use-sheet-history';
import { useWriteLock } from '../operator/write-lock';
import { formatAddressLine } from './format';
import { needsAcknowledgement } from './needs-ack';

// Offener Pflicht-Hinweis im Detailblatt der Übersicht (ADR 0022 Punkt 9). Ob er offen ist, sagt jedes geladene Detail;
// die Übersicht merkt sich den zuletzt geladenen Stand und legt den Dialog darüber, sobald keine andere Ebene offen ist —
// auch erst, wenn eine andere Ebene schließt. Nach einer Wahl oder nach „Ändern“ (dort kann schon gewählt sein) gilt,
// was der Server neu sagt: Das Detail lädt neu. Ist die Wahl sicher nicht protokolliert oder unklar, ob sie ankam, bleibt
// im Blatt die Aufforderung stehen, und der Dialog kommt erst nach erneutem Öffnen wieder. Kann die Übersicht gar nicht wählen oder
// den Dialog nicht öffnen, steht die Aufforderung von Anfang an da. Schließen oder Wechseln des Blatts vergisst beides.
// Steht der Dialog, bringt jedes neu gelesene Detail ihm Stand und Adresse des Servers; meldet der Server beim Wählen
// einen neueren Stand, wird das Detail dazu neu gelesen. Ist die Bestellung noch nicht quittiert (der Bon kam von
// selbst, FA-06 2a), geht der Dialog nicht auf: Im Blatt steht, dass erst quittiert werden muss. Im Betreiber-Zugriff
// (ADR 0075) geht er nie auf; im Blatt steht still, dass der Bon nicht stimmt, mit dem Grund.

// Die Wahl ist nicht protokolliert (`null`) oder es ist unklar, ob sie ankam (`unconfirmed`). `untilRead`: Gefragt ist
// schon der Server; die Aufforderung steht, bis ein neu gelesenes Detail da ist, auch wenn das Lesen scheitert.
interface Unrecorded {
  readonly orderId: string;
  readonly closing: null | 'unconfirmed';
  readonly untilRead?: boolean;
}

function leavesRequest(closing: ReprintClosing | undefined): closing is null | 'unconfirmed' {
  return closing === null || closing === 'unconfirmed';
}

interface LoadedNotice {
  readonly target: OrderTarget;
  readonly notice: ReprintNotice;
  readonly address: string | null;
  readonly waitsForAcknowledgement: boolean;
}

export interface DetailReprintInput {
  readonly layer: Layer | null;
  readonly selectedId: string | null;
  // Kann die Übersicht die Wahl protokollieren?
  readonly canRecord: boolean;
  // `false`: Der Dialog ließ sich nicht öffnen. `later`: gerade nicht (ein Befehl läuft); ein neuer Handler bietet ihn
  // wieder an.
  readonly openReprint: (
    target: OrderTarget,
    notice: ReprintNotice,
    address: string | null,
  ) => boolean | 'later';
  readonly updateReprint?: (orderId: string, notice: ReprintNotice, address: string | null) => void;
  // Entschieden ist (protokolliert oder schon anderswo): Die Liste liest still neu, damit ihr Zeichen geht.
  readonly onSettled?: () => void;
  // Das neu gelesene Detail trägt keinen Hinweis mehr, während der Dialog steht: anderswo entschieden oder storniert
  // (nach dem Status des Details). Schließt ihn.
  readonly onSettledElsewhere?: (closing: SettledClosing) => void;
  // Das neu gelesene Detail findet die Bestellung nicht mehr, während der Dialog steht. Schließt ihn.
  readonly onGoneElsewhere?: () => void;
  // Verweis der Befehle auf den Stand hier (`useReprintLinks`). Gilt wieder der Server, ist „kommt gleich wieder“ sofort
  // falsch, nicht erst nach dem nächsten Effekt.
  readonly linkRef?: RefObject<ReprintLink>;
}

interface OpenLayer {
  readonly layer: Layer | null;
  readonly close?: (closing: SettledClosing) => void;
  readonly gone?: () => void;
}

function useOpenLayer({
  layer,
  onSettledElsewhere,
  onGoneElsewhere,
}: Pick<
  DetailReprintInput,
  'layer' | 'onSettledElsewhere' | 'onGoneElsewhere'
>): RefObject<OpenLayer> {
  const ref = useRef<OpenLayer>({ layer });
  useEffect(() => {
    ref.current = {
      layer,
      ...(onSettledElsewhere === undefined ? {} : { close: onSettledElsewhere }),
      ...(onGoneElsewhere === undefined ? {} : { gone: onGoneElsewhere }),
    };
  }, [layer, onSettledElsewhere, onGoneElsewhere]);
  return ref;
}

// Was ohne Dialog im Blatt steht.
function silentRequest(loaded: LoadedNotice, canOpen: boolean, locked: boolean): string | null {
  if (locked) return NOTICE_WRITE_LOCKED_TEXT;
  if (loaded.waitsForAcknowledgement) return NOTICE_AFTER_ACKNOWLEDGING_TEXT;
  return canOpen ? null : NOTICE_UNRECORDABLE_TEXT;
}

// Kein Dialog hat die Aufforderung gesagt: Sie wird einmal je Blatt angesagt, sobald sie dasteht, nicht bei jedem
// Neulesen. `obsolete`: Das Detail ist da und verlangt sie nicht mehr; dann verschwindet auch die Ansage.
function useSaidOnce(
  selectedId: string | null,
  text: string | null,
  obsolete: boolean,
): string | null {
  const [said, setSaid] = useState<{ readonly orderId: string | null; readonly text: string }>();
  const gone = said !== undefined && (obsolete || said.orderId !== selectedId);
  if (text !== null && (said?.text !== text || said.orderId !== selectedId)) {
    setSaid({ orderId: selectedId, text });
  } else if (gone) setSaid(undefined);
  return gone || said === undefined ? null : said.text;
}

// Noch nicht quittiert heißt: Kein Dialog geht auf. Dann bleibt die Aufforderung stehen, bis das Detail neu gelesen ist.
function keepWaiting(last: LoadedNotice | null): LoadedNotice | null {
  return last?.waitsForAcknowledgement === true ? last : null;
}

export function useDetailReprint({
  layer,
  selectedId,
  canRecord,
  openReprint,
  updateReprint,
  onSettled,
  onSettledElsewhere,
  onGoneElsewhere,
  linkRef,
}: DetailReprintInput) {
  const forgetReopen = useCallback(() => {
    if (linkRef !== undefined) linkRef.current = { ...linkRef.current, reopensFor: null };
  }, [linkRef]);
  const openLayerRef = useOpenLayer({
    layer,
    ...(onSettledElsewhere === undefined ? {} : { onSettledElsewhere }),
    ...(onGoneElsewhere === undefined ? {} : { onGoneElsewhere }),
  });
  // Läuft die eigene Wahl noch, gewinnt ihre Antwort: Ein Detail ohne Hinweis kann gerade sie widerspiegeln.
  const sendingRef = useRef(false);
  const onReprintSending = useCallback((sending: boolean) => {
    sendingRef.current = sending;
  }, []);
  const locked = useWriteLock('receipt') !== null;
  const [loaded, setLoaded] = useState<LoadedNotice | null>(null);
  const [unrecorded, setUnrecorded] = useState<Unrecorded | null>(null);
  const [cannotOpen, setCannotOpen] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [seen, setSeen] = useState(selectedId);
  if (seen !== selectedId) {
    setSeen(selectedId);
    setLoaded(null);
    setUnrecorded(null);
    setCannotOpen(null);
  }

  const onLoaded = useCallback(
    (order: OrderDetail) => {
      const notice = order.reprint_notice;
      const target = { id: order.id, orderNumber: order.order_number, orderType: order.order_type };
      const address = formatAddressLine(order.customer?.address ?? null);
      setLoaded(
        notice === undefined
          ? null
          : { target, notice, address, waitsForAcknowledgement: needsAcknowledgement(order) },
      );
      const shown = openLayerRef.current;
      if (
        notice === undefined &&
        !sendingRef.current &&
        shown.layer?.kind === 'reprint' &&
        shown.layer.target.id === order.id
      ) {
        shown.close?.(settledElsewhereClosing(order.status));
      }
      setUnrecorded((last) =>
        last?.untilRead === true && last.orderId === order.id ? null : last,
      );
    },
    [openLayerRef],
  );

  const onNotFound = useCallback(
    (orderId: string) => {
      const shown = openLayerRef.current;
      if (sendingRef.current) return;
      if (shown.layer?.kind === 'reprint' && shown.layer.target.id === orderId) shown.gone?.();
    },
    [openLayerRef],
  );

  useEffect(() => {
    if (layer !== null || loaded === null || loaded.target.id !== selectedId) return;
    if (loaded.waitsForAcknowledgement || locked) return;
    if (unrecorded?.orderId === selectedId || cannotOpen === selectedId) return;
    if (openReprint(loaded.target, loaded.notice, loaded.address) !== false) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Ob der Dialog aufgeht, weiß erst der Versuch; bleibt er zu, muss die Aufforderung im Blatt stehen (einmal je Blatt, kein Kreislauf).
    setCannotOpen(selectedId);
  }, [layer, loaded, selectedId, unrecorded, cannotOpen, openReprint, locked]);

  useEffect(() => {
    if (layer?.kind !== 'reprint' || loaded?.target.id !== layer.target.id) return;
    updateReprint?.(loaded.target.id, loaded.notice, loaded.address);
  }, [layer, loaded, updateReprint]);

  // Gilt wieder, was der Server sagt: neu laden, bis dahin nichts anbieten.
  const askServer = useCallback(() => {
    forgetReopen();
    setUnrecorded(null);
    setCannotOpen(null);
    setLoaded(null);
    setReloads((n) => n + 1);
  }, [forgetReopen]);

  // Ein Befehl mit unklarem Ausgang (etwa ein Storno) kann den Hinweis erledigt haben: Bis ein neu gelesenes Detail da
  // ist, wird er nicht wieder angeboten — auch nicht, wenn das Lesen scheitert.
  const onCommandUnclear = useCallback(() => {
    forgetReopen();
    setCannotOpen(null);
    setLoaded(keepWaiting);
  }, [forgetReopen]);

  // Der Dialog zeigt schon den neueren Stand; die Adresse dazu kommt aus dem neu gelesenen Detail.
  const onNoticeChanged = useCallback(
    (orderId: string, notice: ReprintNotice) => {
      updateReprint?.(orderId, notice, null);
      setLoaded(null);
      setReloads((n) => n + 1);
    },
    [updateReprint],
  );

  const onReprintClosed = useCallback(
    (orderId: string, closing: ReprintClosing) => {
      if (leavesRequest(closing)) {
        setUnrecorded({ orderId, closing });
        return;
      }
      askServer();
      onSettled?.();
    },
    [askServer, onSettled],
  );

  // Nach „Ändern“ gilt wieder der Server. Eine Aufforderung — von hier oder vom Hinweis der Änderung selbst — steht
  // aber, bis er geantwortet hat: Ein gescheitertes Lesen nimmt sie nicht weg.
  const onAmendClosed = useCallback(
    (closing?: ReprintClosing) => {
      forgetReopen();
      setCannotOpen(null);
      setLoaded(keepWaiting);
      setReloads((n) => n + 1);
      setUnrecorded((last) => {
        if (selectedId === null) return null;
        if (leavesRequest(closing)) return { orderId: selectedId, closing, untilRead: true };
        return last?.orderId === selectedId ? { ...last, untilRead: true } : null;
      });
    },
    [selectedId, forgetReopen],
  );

  const shown = selectedId !== null && loaded?.target.id === selectedId ? loaded : null;
  const canOpen = canRecord && cannotOpen !== selectedId;
  const silent = shown === null ? null : silentRequest(shown, canOpen, locked);
  const asked = unrecorded?.orderId === selectedId && shown?.waitsForAcknowledgement !== true;
  const warning = asked && unrecorded !== null ? reprintDoneText(unrecorded.closing) : silent;
  const said = useSaidOnce(selectedId, asked ? null : silent, shown !== null && silent === null);
  // Für welche Bestellung der Dialog wieder aufgeht, sobald keine Ebene mehr offen ist.
  const reopensFor = shown !== null && silent === null && !asked ? selectedId : null;
  return {
    onLoaded,
    onNotFound,
    onReprintClosed,
    onReprintSending,
    onNoticeChanged,
    onAmendClosed,
    onCommandUnclear,
    reopensFor,
    reloads,
    warning,
    said,
  };
}

interface ReprintLink {
  readonly onCommandUnclear: () => void;
  readonly reopensFor: string | null;
}

// Die Befehle entstehen vor dem Pflicht-Hinweis des Details, brauchen aber zwei seiner Antworten: Was nach einem unklaren
// Befehl gemerkt bleibt, und ob der Hinweis nach dem Schließen einer Ebene wiederkommt. `useReprintLinks` gibt den
// Befehlen beides als Optionen, `useLinkedReprint` trägt den jeweils aktuellen Stand nach.
export function useReprintLinks() {
  const linkRef = useRef<ReprintLink>({ onCommandUnclear: () => undefined, reopensFor: null });
  const options = useMemo(
    () => ({
      onCommandUnclear: () => linkRef.current.onCommandUnclear(),
      reopensNotice: (orderId: string) => linkRef.current.reopensFor === orderId,
    }),
    [],
  );
  return { linkRef, options };
}

export function useLinkedReprint(
  links: { readonly linkRef: RefObject<ReprintLink> },
  { onCommandUnclear, reopensFor }: ReprintLink,
): void {
  const { linkRef } = links;
  useEffect(() => {
    linkRef.current = { onCommandUnclear, reopensFor };
  }, [linkRef, onCommandUnclear, reopensFor]);
}

// Eigener Verlaufseintrag, solange der Pflicht-Hinweis steht (`useHeldEntry`): Die Zurück-Geste verlässt nur ihn, der
// Dialog und alles darunter bleiben. Er teilt sich mit den Blättern den Merker „Rücksprung unterwegs“, damit kein
// verwaister Eintrag bleibt. Die Adresse bleibt dieselbe; der Eintrag trägt nur eine zufällige Kennung (Regel 8). Nicht,
// solange nach abgelaufener Sitzung die Anmeldung über dem Hinweis liegt: Dann gehört ihr die Zurück-Geste, wie Escape.
// Die Rückgabe nimmt die Meldung des Dialogs (`onExpiredChange`).
export function useNoticeHeldBack(open: boolean): (expired: boolean) => void {
  const [expired, setExpired] = useState(false);
  if (!open && expired) setExpired(false);
  useHeldEntry(open && !expired);
  return setExpired;
}
