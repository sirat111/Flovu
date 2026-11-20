import {
  useId,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type {
  Cents,
  OrderLinesError,
  OrderPreviewError,
  OrderType,
  PreviewManualTotal,
  QuoteLine,
} from '@fluvo/schemas';
import { MinusIcon, NoteIcon, PenIcon, PlusIcon, TrashIcon } from '../icons';
import { ORDER_TYPE_LABEL, formatCents } from '../orders/format';
import {
  belowMinimumText,
  FEE_FOLLOWS_TEXT,
  INVALID_PREVIEW_TEXT,
  placeSumText,
  previewFailedText,
} from './delivery-format';
import { ComboGroup, type ComboPart } from './ComboGroup';
import type { TicketLine } from './ticket-line';
import { opensKeyboard } from './keyboard-open';
import { CLOSED_ON_TICKET_TEXT } from './opening-text';
import { UNAVAILABLE_TEXT } from './MenuPanel';
import type { OrderDraft } from './order-draft';
import { isComboError, type ComboGroupView } from './ticket-combos';
import { useTicketOffers } from './ticket-offers';
import { previewRejectionOf, type OrderPreviewState } from './use-order-preview';

// Bestellzettel (Prototyp annahme-bestellung, Bausteine `.ticket`, `.cart`, `.qty`, `.sum`): die
// Positionen mit Mengenwahl — bei Menge 1 wird „Eins weniger“ zu „Entfernen“. Steht eine aktuelle
// Antwort des Servers da, zeigt der Zettel alle Beträge, die der Server gerechnet hat; ein Grund steht
// daneben, nicht stattdessen. Ohne aktuelle Antwort steht kein Euro-Betrag da, sondern der Stand („wird
// berechnet“, gebremst, nicht verfügbar mit „Summe erneut berechnen“, offline; ADR 0013). Bei Lieferung
// stehen Warenwert, Liefergebühr der Zone, Summe und Lieferzeit da. Ohne Ort oder bei abgelehntem Ort
// ist der Warenwert die fette Zeile: Eine Endsumme gibt es ohne Gebühr nie (ADR 0040, Nachtrag
// 2026-11-03). Nur bei einer abgelehnten Position hat der Server keinen Betrag. Die Seite rechnet nie
// selbst (Regel 5). Eine Grenze (Menge, Positionen) steht sichtbar am Zettel. In
// einer änderbaren Eingabe ist jede Position ein Knopf „…: Extras und Notiz“ (Prototyp `cartLine`);
// er nennt gewählte Extras und die Notiz. Gesamtpreis von Hand (ADR 0048 §8): Steht eine angenommene
// Summe da und ist die Eingabe änderbar und online, ist die fette Summenzeile ein Knopf „…, Gesamtpreis
// ändern“ (Prototyp `sum__tap`, Stift). Anders als im Prototyp ist die Zeile ohne angenommene Summe kein
// Knopf: Der Server nimmt ohne `charge` keinen gesetzten Betrag an, und der Betrag hebt keine Ablehnung
// auf. Nennt der Server einen gesetzten Betrag, ist die fette Summe der zahlbare, darunter stehen beide
// Beträge als Text (`sum__changed`). Ist ein Betrag gesetzt, nennt der Server ihn aber nicht, steht
// daneben das Merkmal mit „Zurücknehmen“ — nie ein Betrag aus dem Entwurf. Fett steht dann nichts: Gezahlt
// würde der gesetzte Betrag, also heißt die Zeile „Berechnet“ und der Warenwert steht in normaler Schrift,
// damit die Annahme keine falsche Zahl als den zu nennenden Betrag liest. Ist geschlossen, bleibt alles
// stehen, was der Server rechnet (ADR 0040, Nachtrag 2026-11-03): bei Abholung und Mitnehmen die fette
// Summe, nicht antippbar, bei Lieferung der fette Warenwert; der Grund steht kurz daneben, die Uhrzeit nennt
// der Hinweis der Seite.

const GOODS_ERROR_TEXT: Readonly<Record<OrderLinesError, string>> = {
  item_unavailable: UNAVAILABLE_TEXT,
  not_found: 'nicht mehr auf der Karte',
  price_missing: 'ohne Preis auf der Karte, oder ein Extra dieser Position',
  choice_missing: 'Wahl fehlt',
  choice_conflict: 'zwei Wahlen aus einer Gruppe',
};

// Grund der Ablehnung, am Zettel und als Ansage, nie mit Betrag — vollständig je Code (der Typprüfer
// meldet neue). „Keine Summe“ nur bei einer abgelehnten Position, weil dann wirklich kein Betrag dasteht.
export function rejectionText(error: OrderPreviewError): string {
  switch (error) {
    case 'item_unavailable':
      return 'Keine Summe: eine Position ist momentan aus.';
    case 'not_found':
      return 'Keine Summe: eine Position steht nicht mehr auf der Karte.';
    case 'price_missing':
      return 'Keine Summe: eine Position oder ein Extra dieser Position hat keinen Preis auf der Karte.';
    case 'choice_missing':
      return 'Keine Summe: bei einer Position fehlt die Wahl.';
    case 'choice_conflict':
      return 'Keine Summe: bei einer Position sind zwei Wahlen aus einer Gruppe.';
    case 'invalid_input':
      return 'Über der Obergrenze für eine Bestellung.';
    case 'below_minimum_order':
      return 'Unter dem Mindestbestellwert.';
    case 'outside_delivery_area':
      return placeSumText('outside_delivery_area');
    case 'delivery_unavailable':
      return placeSumText('delivery_unavailable');
    case 'closed':
      return CLOSED_ON_TICKET_TEXT;
    case 'manual_total_exceeds_limit':
      return 'Gesamtpreis von Hand über der Obergrenze für eine Bestellung.';
    case 'requested_time_past':
      return 'Die Wunschzeit ist schon vorbei.';
    // Eine gewählte Kombi (ADR 0065 Punkt 6); die Rechnung daneben steht ohne Kombi. Auf dem Bestellzettel nennt die
    // Gruppe selbst den Grund.
    case 'combo_not_allowed':
    case 'combo_not_found':
    case 'combo_not_valid_today':
    case 'combo_wrong_order_type':
    case 'combo_position_unknown':
    case 'combo_position_carried':
    case 'combo_position_conflict':
    case 'combo_position_not_single':
    case 'combo_mismatch':
    case 'combo_not_cheaper':
    case 'combo_over_limit':
      return 'Die gewählte Kombi passt so nicht.';
    default: {
      const unknown: never = error;
      return unknown;
    }
  }
}

// Hinweis unter den Positionen, solange man sie antippen kann (Schritt „Artikel“).
export const EDIT_HINT = 'Position antippen für Extras und Notiz.';

// Die Zeilen einer bepreisten Rechnung, gleich wie das Urteil lautet, aber nur, wenn sie genau zum
// Zettel passen (Anzahl und Menge je Position); sonst stünden Betrag oder Name an der falschen Position.
// `null`: keine passenden Zeilen (die Summe gilt trotzdem). Eine Stelle für Zeilenbeträge und
// Positionsnamen.
export function matchingServerLines(
  preview: OrderPreviewState,
  draft: OrderDraft,
): readonly QuoteLine[] | null {
  if (preview.kind !== 'ready') return null;
  const { goods } = preview.preview.quote;
  if (!goods.ok || goods.lines.length !== draft.lines.length) return null;
  return goods.lines.every((line, index) => line.quantity === draft.lines[index]?.quantity)
    ? goods.lines
    : null;
}

function articles(count: number): string {
  return count === 1 ? '1 Artikel' : `${count} Artikel`;
}

// Gesamtpreis von Hand am Zettel; die Seite füllt es (`useManualTotal`).
export interface TicketManualTotal {
  // Summenzeile als Knopf; fehlt er, ist sie kein Knopf.
  readonly onEdit: (() => void) | undefined;
  // Gesetzt, aber keine Summe: das Merkmal steht für sich.
  readonly setWithoutSum: boolean;
  // „Zurücknehmen“ am Merkmal; fehlt er (gesperrte Eingabe), gibt es den Knopf nicht.
  readonly onRevert: (() => void) | undefined;
}

const NO_MANUAL_TOTAL: TicketManualTotal = {
  onEdit: undefined,
  setWithoutSum: false,
  onRevert: undefined,
};

// Gewählte Kombis am Zettel (ADR 0065 Punkt 6); die Seite füllt es. `hint`: die Vorschlagszeile über der Summe,
// `notice`: der Hinweis auf eine weggefallene Kombi über den Positionen.
export interface TicketCombos {
  readonly groups: readonly ComboGroupView[];
  // Grund an der Gruppe, die der Server ablehnt; `null` für jede andere.
  readonly whyOf: (view: ComboGroupView) => string | null;
  // „Kombi lösen“; fehlt er (gesperrte Eingabe), gibt es den Knopf nicht.
  readonly onRelease: ((comboId: string) => void) | undefined;
  readonly hint: ReactNode;
  readonly notice: ReactNode;
}

// Tippen bleibt Tippen (Prototyp): Ein Tipp auf „+“ oder „−“ nimmt dem Eingabefeld den Fokus nicht, die
// Bildschirmtastatur bleibt offen. Tastatur und Vorleser lösen kein `mousedown` im Feld aus und bleiben
// unberührt. Knöpfe, die ein Blatt öffnen oder weiterführen, nehmen den Fokus bewusst.
function keepFieldFocus(event: MouseEvent<HTMLButtonElement>): void {
  const active = document.activeElement;
  if (active !== null && opensKeyboard(active)) event.preventDefault();
}

export function OrderTicket({
  draft,
  lines,
  preview,
  pricedLines,
  notice,
  headingRef,
  onIncrease,
  onDecrease,
  onRetryPreview,
  phone,
  emptyText,
  actions,
  onEditLine,
  editHint = false,
  manualTotal = NO_MANUAL_TOTAL,
  reasonNamedBeside = false,
  totalLabel = 'Summe',
  timeHint,
  combos,
}: {
  readonly draft: OrderDraft;
  readonly lines: readonly TicketLine[];
  readonly preview: OrderPreviewState;
  // Aus `matchingServerLines`: Zeilenbeträge nur, wenn die Rechnung zum Zettel passt.
  readonly pricedLines: readonly QuoteLine[] | null;
  // Sichtbarer Hinweis am Zettel (Grenze erreicht); `null` = keiner.
  readonly notice: string | null;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onIncrease: (lineId: string) => void;
  readonly onDecrease: (lineId: string) => void;
  readonly onRetryPreview: () => void;
  // Rufnummer oben im Zettel (in jedem Schritt) und darunter je Schritt „Weiter“ bzw. Anlegen; die Seite
  // füllt sie.
  readonly phone?: ReactNode;
  // Text bei leerem Zettel je Schritt.
  readonly emptyText?: string;
  readonly actions?: ReactNode;
  // Position antippen öffnet das Positionsblatt; fehlt er (gesperrte Eingabe), ist sie kein Knopf.
  readonly onEditLine?: ((lineId: string) => void) | undefined;
  readonly editHint?: boolean;
  readonly manualTotal?: TicketManualTotal;
  // Im Schritt „Kunde“ nennen der Hinweis am Knopf den Grund (geschlossen, Mindestwert) und die Zonenbox den
  // Fehlbetrag. Der Satz im Zettel fiele dann doppelt und kostete die Zeile, die bei niedriger Höhe die Seite
  // zum Scrollen brächte.
  readonly reasonNamedBeside?: boolean;
  // Bezeichnung der fetten Summenzeile; beim Ändern „Neue Summe“ (Prototyp).
  readonly totalLabel?: string;
  // Zeit unter der Summe: beim Anlegen die gewählte, beim Ändern die zugesagte. `null`: keine.
  readonly timeHint: string | null;
  readonly combos?: TicketCombos;
}) {
  const titleId = useId();
  const restRef = useRef<HTMLDivElement>(null);
  useStickyNoticePadding(restRef, combos?.notice !== null && combos?.notice !== undefined);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const goods = preview.kind === 'ready' ? preview.preview.quote.goods : null;
  const offerAt = useTicketOffers(draft, pricedLines, preview);
  const groupOfLine = new Map<string, ComboGroupView>();
  for (const view of combos?.groups ?? []) {
    for (const lineId of view.lineIds) groupOfLine.set(lineId, view);
  }
  // Eine offene Wahl steht schon als „… wählen“ da, nicht noch einmal als Ablehnung (ADR 0055).
  const rejectedAt = (line: TicketLine, index: number): string | null =>
    goods?.ok === false &&
    goods.item_index === index &&
    !(goods.error === 'choice_missing' && line.open !== null)
      ? GOODS_ERROR_TEXT[goods.error]
      : null;

  return (
    <aside className="ticket" aria-labelledby={titleId}>
      <div className="ticket__head">
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>
          Bestellzettel
        </h2>
        <span className="ticket__meta">
          {ORDER_TYPE_LABEL[draft.orderType]} · {articles(count)}
        </span>
      </div>
      {phone}
      {/* Baustein `.ticket__rest`: bei fester Höhe scrollen nur die Positionen in sich; Rufnummer,
          Hinweise und Fuß mit „Weiter“ stehen (styles.css). */}
      <div className="ticket__rest" ref={restRef}>
        {/* Hinweis auf eine aufgelöste Kombi als Erstes im Positionsbereich: Bei fester Höhe klebt er oben
            (styles.css) und nimmt dem Fuß keinen festen Platz; Fokus und Nachrollen halten Abstand darunter. */}
        {combos?.notice ?? null}
        {lines.length === 0 ? (
          <p className="ticket__empty">
            {emptyText ?? 'Noch leer. Artikel per Nummer oder Name suchen und die Größe antippen.'}
          </p>
        ) : (
          <ul className="cart" aria-label="Positionen">
            {lines.map((line, index) => {
              const view = groupOfLine.get(line.lineId);
              if (view === undefined) {
                return (
                  <CartLine
                    key={line.lineId}
                    line={line}
                    serverLine={pricedLines?.[index]}
                    rejected={rejectedAt(line, index)}
                    offer={offerAt(index)}
                    onIncrease={onIncrease}
                    onDecrease={onDecrease}
                    onEditLine={onEditLine}
                  />
                );
              }
              // Die Gruppe steht einmal, an der Stelle ihres ersten Teils.
              if (view.lineIds[0] !== line.lineId) return null;
              return (
                <ComboGroup
                  key={view.combo.comboId}
                  view={view}
                  parts={comboPartsOf(view, lines, pricedLines, rejectedAt)}
                  why={combos?.whyOf(view) ?? null}
                  onEditLine={onEditLine}
                  onRelease={combos?.onRelease}
                />
              );
            })}
          </ul>
        )}
      </div>
      {/* Außerhalb der scrollenden Positionen: der Bedienhinweis gilt für alle und steht bei voller Liste
          nicht unsichtbar unter der letzten. */}
      {editHint && lines.length > 0 && onEditLine !== undefined ? (
        <p className="cart__hint">{EDIT_HINT}</p>
      ) : null}
      {notice === null ? null : <p className="blocked">{notice}</p>}
      <div className="ticket__foot">
        {combos?.hint ?? null}
        <TicketSum
          comboAtGroups={combos !== undefined}
          preview={preview}
          orderType={draft.orderType}
          onRetry={onRetryPreview}
          onEditTotal={manualTotal.onEdit}
          reasonNamedBeside={reasonNamedBeside}
          manualUnconfirmed={manualTotal.setWithoutSum}
          totalLabel={totalLabel}
          timeHint={timeHint}
        />
        {manualTotal.setWithoutSum ? <ManualTotalMark onRevert={manualTotal.onRevert} /> : null}
        {actions}
      </div>
    </aside>
  );
}

// Klebt oben im Positionsbereich ein Hinweis, gilt seine Höhe als Abstand oben (`scroll-padding-top`): Fokus per
// Tastatur und `revealInOwnArea` rollen eine Position dann unter den Hinweis statt dahinter (WCAG 2.4.11). Zum
// Grundabstand des Bereichs (`scroll-padding-block`, unten unverändert) kommt die Höhe hinzu, nachgeführt, wenn sie
// sich ändert.
function useStickyNoticePadding(restRef: RefObject<HTMLDivElement | null>, shown: boolean): void {
  useLayoutEffect(() => {
    const area = restRef.current;
    const notice = area?.querySelector<HTMLElement>(':scope > .combo-notice');
    if (!shown || area === null || notice === null || notice === undefined) return;
    const base = Number.parseFloat(getComputedStyle(area).scrollPaddingBottom);
    const apply = () => {
      area.style.scrollPaddingTop = `${(Number.isNaN(base) ? 0 : base) + notice.offsetHeight}px`;
    };
    apply();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply);
    observer?.observe(notice);
    return () => {
      observer?.disconnect();
      area.style.scrollPaddingTop = '';
    };
  }, [restRef, shown]);
}

// Die Teile einer Gruppe in der Reihenfolge des Zettels, je mit der Zeile der Rechnung an ihrer Stelle.
function comboPartsOf(
  view: ComboGroupView,
  lines: readonly TicketLine[],
  pricedLines: readonly QuoteLine[] | null,
  rejectedAt: (line: TicketLine, index: number) => string | null,
): readonly ComboPart[] {
  const blamed = view.state.kind === 'rejected' ? view.state.itemIndex : null;
  const pieces = view.state.kind === 'applied' ? view.state.group.pieces : [];
  const onTopAt = (index: number): number | null =>
    pieces.find((piece) => piece.item_index === index)?.on_top_cents ?? null;
  return lines.flatMap((line, index) =>
    view.lineIds.includes(line.lineId)
      ? [
          {
            line,
            serverLine: pricedLines?.[index],
            rejected: rejectedAt(line, index),
            blamed: blamed === index,
            onTopCents: onTopAt(index),
          },
        ]
      : [],
  );
}

// Eine freie Position mit Mengenwahl; bei Menge 1 wird „Eins weniger“ zu „Entfernen“.
function CartLine({
  line,
  serverLine,
  rejected,
  offer,
  onIncrease,
  onDecrease,
  onEditLine,
}: {
  readonly line: TicketLine;
  readonly serverLine: QuoteLine | undefined;
  readonly rejected: string | null;
  readonly offer: string | null;
  readonly onIncrease: (lineId: string) => void;
  readonly onDecrease: (lineId: string) => void;
  readonly onEditLine: ((lineId: string) => void) | undefined;
}) {
  return (
    <li className="cart__line">
      {/* Fokus-Ziel nach dem Entfernen einer Nachbarzeile: die Gruppe nennt Position und Menge. */}
      <div
        className="qty"
        role="group"
        aria-label={`Menge ${line.label}`}
        tabIndex={-1}
        data-line-id={line.lineId}
      >
        <button
          type="button"
          className="btn"
          onMouseDown={keepFieldFocus}
          onClick={() => onDecrease(line.lineId)}
        >
          {line.quantity === 1 ? <TrashIcon /> : <MinusIcon />}
          <span className="visually-hidden">
            {line.quantity === 1 ? 'Entfernen' : 'Eins weniger'}
          </span>
        </button>
        <span className="qty__n">{line.quantity}</span>
        <button
          type="button"
          className="btn"
          onMouseDown={keepFieldFocus}
          onClick={() => onIncrease(line.lineId)}
        >
          <PlusIcon />
          <span className="visually-hidden">Eins mehr</span>
        </button>
      </div>
      {onEditLine === undefined ? (
        <div className="cart__what">
          <LineWhat line={line} rejected={rejected} offer={offer} />
        </div>
      ) : (
        <button
          type="button"
          className="cart__what"
          data-edit-line-id={line.lineId}
          onClick={() => onEditLine(line.lineId)}
        >
          <LineWhat line={line} rejected={rejected} offer={offer} />
          <span className="visually-hidden">: Extras und Notiz</span>
        </button>
      )}
      <span className="cart__sum">
        {serverLine === undefined ? null : formatCents(serverLine.line_total_cents)}
      </span>
    </li>
  );
}

function LineWhat({
  line,
  rejected,
  offer,
}: {
  readonly line: TicketLine;
  readonly rejected: string | null;
  // Nebenzeile des Angebots (`ticketOfferOf`); `null`: keine.
  readonly offer: string | null;
}) {
  return (
    <>
      <span className="cart__name">{line.label}</span>
      {rejected === null ? null : <small className="cart__off">{rejected}</small>}
      {line.open === null ? null : <small className="cart__off">{line.open}</small>}
      {offer === null ? null : <small>{offer}</small>}
      {line.extras.length === 0 ? null : <small>{line.extras.join(', ')}</small>}
      {line.note === '' ? null : <small className="itemnote">Notiz: {line.note}</small>}
    </>
  );
}

function SumNote({
  title,
  detail,
  onRetry,
}: {
  readonly title: string;
  readonly detail: string;
  readonly onRetry?: () => void;
}) {
  return (
    <div className="note note--warning">
      <NoteIcon />
      <div>
        <b>{title}</b>
        <span>{detail}</span>
        {onRetry === undefined ? null : (
          <button type="button" className="btn sum__retry" data-refocus="ticket" onClick={onRetry}>
            Summe erneut berechnen
          </button>
        )}
      </div>
    </div>
  );
}

// Zuletzt angesagter Stand der Summe; `problem`: die Summe galt gerade nicht (Fehler, Bremse, Ablehnung).
export interface SumSaid {
  readonly text: string;
  readonly problem: boolean;
}

export const NOTHING_SAID: SumSaid = { text: '', problem: false };

const RATE_LIMITED_TEXT = 'Summe kurz gebremst — gleich erneut';

// Ohne Verbindung rechnet niemand: kein Betrag, auch nicht der zuletzt berechnete.
const PREVIEW_OFFLINE_TEXT = 'Summe ohne Verbindung nicht verfügbar. Keinen Betrag nennen.';

// Nächste Ansage zum Stand der Summe, nie mit Betrag. Dasselbe Objekt heißt: nichts Neues ansagen.
// Während neu gerechnet wird (`pending`) bleibt die letzte Ansage stehen, damit derselbe Fehler nach
// einem Neuversuch nicht noch einmal angesagt wird. Steht die Summe nach einem Problem wieder da, kommt
// ein knappes „Summe steht wieder da.“ (Bei Lieferung sagt die Seite stattdessen den einen Satz zum
// Stand an, `deliveryStatusText`.)
export function nextSumAnnouncement(last: SumSaid, preview: OrderPreviewState): SumSaid {
  let next: SumSaid;
  switch (preview.kind) {
    case 'pending':
    case 'expired':
    // Ohne Verbindung bleibt die Summe still: den Wechsel sagt die Hülle an, die Seite zeigt den Hinweis.
    case 'offline':
      return last;
    case 'empty':
      next = NOTHING_SAID;
      break;
    case 'failed':
      next = {
        text: `${previewFailedText(preview.failure)}.`,
        problem: true,
      };
      break;
    case 'rate_limited':
      next = { text: `${RATE_LIMITED_TEXT}.`, problem: true };
      break;
    case 'invalid':
      next = { text: 'Keine Summe für diese Angaben.', problem: true };
      break;
    case 'ready': {
      const { verdict } = preview.preview;
      const raw = previewRejectionOf(preview.preview);
      // Eine abgelehnte Kombi sagt die Seite mit ihrem Namen an; die Summe steht dann ohne Kombi da. Kehrt die Summe
      // damit zurück, sagt das die Ansage der Kombi mit; ein zweites „Summe steht wieder da“ fiele darüber.
      const comboOnly = raw !== null && isComboError(raw);
      if (comboOnly && last.problem) return { text: '', problem: false };
      const rejection = comboOnly ? null : raw;
      // Geschlossen sagt die Seite einmal mit der Uhrzeit an, gleich bei welcher Bestellart; hier zählt es
      // nur als Stand ohne Summe, damit die Rückkehr angesagt wird.
      if (rejection === 'closed') next = { text: '', problem: true };
      else if (rejection !== null) next = { text: rejectionText(rejection), problem: true };
      // Noch keine Summe und keine Ablehnung: Hier gibt es nichts anzusagen.
      else if (!verdict.ok && !comboOnly) next = NOTHING_SAID;
      else if (last.problem) next = { text: 'Summe steht wieder da.', problem: false };
      else return last;
      break;
    }
  }
  return next.text === last.text && next.problem === last.problem ? last : next;
}

// Gesetzter Gesamtpreis ohne Summe: nur das Merkmal, kein Betrag.
function ManualTotalMark({ onRevert }: { readonly onRevert: (() => void) | undefined }) {
  return (
    <div className="sum sum__manual">
      <span className="sum__hint sum__changed">Gesamtpreis von Hand gesetzt</span>
      {onRevert === undefined ? null : (
        // Sichtbar „Zurücknehmen“; der Name sagt dazu, was zurückgenommen wird. Der ganze Name steht
        // versteckt in einem Stück: ein versteckter Zusatz allein bekäme in Chrome ein Leerzeichen davor
        // („Zurücknehmen : …“), weil der Baustein ihn absolut setzt.
        <button type="button" className="btn" data-refocus="ticket" onClick={onRevert}>
          <span aria-hidden="true">Zurücknehmen</span>
          <span className="visually-hidden">Zurücknehmen: Gesamtpreis von Hand</span>
        </button>
      )}
    </div>
  );
}

// Fette Summenzeile; mit `onEdit` ein Knopf „…, Gesamtpreis ändern“ (Stift).
// `describedBy`: der Hinweis mit beiden Beträgen, solange ein Betrag gesetzt ist.
function TotalRow({
  cents,
  onEdit,
  describedBy,
  label,
}: {
  readonly cents: Cents;
  readonly label: string;
  readonly onEdit: (() => void) | undefined;
  readonly describedBy: string | undefined;
}) {
  if (onEdit === undefined) {
    return (
      <>
        <span className="total">{label}</span>
        <span className="total">{formatCents(cents)}</span>
      </>
    );
  }
  return (
    <button
      type="button"
      className="sum__tap"
      data-sum-tap=""
      aria-describedby={describedBy}
      onClick={onEdit}
    >
      <span className="total">{label}</span>{' '}
      <span className="total sum__amount">
        {formatCents(cents)}
        <PenIcon />
      </span>
      <span className="visually-hidden">, Gesamtpreis ändern</span>
    </button>
  );
}

function TicketSum({
  comboAtGroups,
  preview,
  orderType,
  onRetry,
  onEditTotal,
  reasonNamedBeside,
  manualUnconfirmed,
  totalLabel,
  timeHint,
}: {
  // Den Grund einer abgelehnten Kombi nennt ihre Gruppe am Zettel.
  readonly comboAtGroups: boolean;
  readonly preview: OrderPreviewState;
  readonly orderType: OrderType;
  readonly onRetry: () => void;
  readonly onEditTotal: (() => void) | undefined;
  readonly reasonNamedBeside: boolean;
  // Ein Betrag von Hand ist gesetzt, der Server bestätigt ihn nicht: keine Zeile fett.
  readonly manualUnconfirmed: boolean;
  readonly totalLabel: string;
  readonly timeHint: string | null;
}) {
  const changedId = useId();
  const timeLine = timeHint === null ? null : <span className="sum__hint">{timeHint}</span>;
  switch (preview.kind) {
    case 'empty':
    case 'expired':
      return null;
    case 'pending':
      return (
        <div className="sum">
          <span className="sum__hint">Summe wird berechnet …</span>
        </div>
      );
    case 'offline':
      return (
        <div className="sum">
          <span className="sum__hint">{PREVIEW_OFFLINE_TEXT}</span>
        </div>
      );
    case 'rate_limited':
      return (
        <SumNote
          title={RATE_LIMITED_TEXT}
          detail="Der Zettel bleibt stehen; die Summe kommt danach vom Server."
        />
      );
    case 'invalid':
      return (
        <div className="sum">
          <p className="blocked sum__hint">{INVALID_PREVIEW_TEXT[orderType]}</p>
        </div>
      );
    case 'failed':
      return (
        <SumNote
          title={previewFailedText(preview.failure)}
          detail="Keinen Betrag nennen, bis die Summe wieder dasteht."
          onRetry={onRetry}
        />
      );
    case 'ready': {
      const { quote, manual_total: manual } = preview.preview;
      const rejection = previewRejectionOf(preview.preview);
      const named = sumReasonOf(rejection, comboAtGroups);
      // Geschlossen steht im Schritt „Kunde“ schon am Knopf.
      const closedBeside =
        (rejection === 'closed' || rejection === 'requested_time_past') && reasonNamedBeside;
      // Abgelehnte Position: Der Server hat keinen Warenwert. „Angenommen“ schließt das Antwort-Schema
      // hier aus; der Satz ist nur Absicherung, damit nie ein Stand ohne Grund dasteht. Auch wenn
      // geschlossen ist, sagt hier die Position, warum die Summe fehlt.
      if (!quote.goods.ok) {
        return (
          <div className="sum">
            <p className="blocked sum__hint">
              {rejection === null
                ? 'Keine Summe: eine Position lässt sich so nicht bestellen.'
                : rejectionText(rejection === 'closed' ? quote.goods.error : rejection)}
            </p>
          </div>
        );
      }
      // Kein Ort oder Ort abgelehnt: fett der Warenwert (Prototyp `goodsRows`), keine Endsumme.
      if (quote.charge === null) {
        const goodsClass = manualUnconfirmed ? undefined : 'total';
        return (
          <div className="sum">
            <span className={goodsClass}>Warenwert</span>
            <span className={goodsClass}>{formatCents(quote.goods.subtotal_cents)}</span>
            {closedBeside ? null : named === null ? (
              <span className="sum__hint">{FEE_FOLLOWS_TEXT}</span>
            ) : (
              <p className="blocked sum__hint">{rejectionText(named)}</p>
            )}
            {timeLine}
          </div>
        );
      }
      // Angenommen und gleich berechnet: die berechnete Summe ist der zahlbare Betrag.
      const total =
        manualUnconfirmed && rejection !== null ? (
          <>
            <span>Berechnet</span>
            <span>{formatCents(quote.charge.computed_total_cents)}</span>
          </>
        ) : (
          <>
            <TotalRow
              cents={manual?.total_cents ?? quote.charge.computed_total_cents}
              onEdit={onEditTotal}
              describedBy={manual === null ? undefined : changedId}
              label={totalLabel}
            />
            {manual === null ? null : <ChangedHint id={changedId} manual={manual} />}
          </>
        );
      if (quote.order_type === 'delivery') {
        const { terms } = quote.delivery;
        return (
          <div className="sum">
            <span>Warenwert</span>
            <span>{formatCents(quote.goods.subtotal_cents)}</span>
            <span>Liefergebühr {terms.zone_name}</span>
            <span>{formatCents(terms.delivery_fee_cents)}</span>
            {total}
            {named === null || (named === 'below_minimum_order' && reasonNamedBeside) ? null : (
              <p className="blocked sum__hint">
                {named === 'below_minimum_order'
                  ? belowMinimumText(
                      quote.charge.minimum_order_shortfall_cents,
                      terms.min_order_cents,
                    )
                  : rejectionText(named)}
              </p>
            )}
            {timeLine}
          </div>
        );
      }
      return (
        <div className="sum">
          {total}
          {named === null || closedBeside ? null : (
            <p className="blocked sum__hint">{rejectionText(named)}</p>
          )}
          {timeLine}
        </div>
      );
    }
  }
}

// Der Grund, den die Summe nennt. Den Grund einer abgelehnten Kombi nennt am Zettel ihre Gruppe (`comboAtGroups`); die
// Summe steht dann ohne Kombi da.
function sumReasonOf(
  rejection: OrderPreviewError | null,
  comboAtGroups: boolean,
): OrderPreviewError | null {
  return comboAtGroups && rejection !== null && isComboError(rejection) ? null : rejection;
}

// Beide Beträge aus der Antwort des Servers, als Text (nie nur Farbe).
function ChangedHint({ id, manual }: { readonly id: string; readonly manual: PreviewManualTotal }) {
  return (
    <span id={id} className="sum__hint sum__changed">
      Gesamtpreis von Hand {formatCents(manual.total_cents)} · berechnet{' '}
      {formatCents(manual.computed_total_cents)}
    </span>
  );
}
