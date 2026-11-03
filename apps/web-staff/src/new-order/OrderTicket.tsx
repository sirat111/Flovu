import { useId, type MouseEvent, type ReactNode, type RefObject } from 'react';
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
  INVALID_PREVIEW_TEXT,
  minutesLabel,
  noSumText,
  previewFailedText,
  shortfallText,
} from './delivery-format';
import { opensKeyboard } from './keyboard-open';
import { UNAVAILABLE_TEXT } from './MenuPanel';
import type { OrderDraft } from './order-draft';
import type { OrderPreviewState } from './use-order-preview';

// Bestellzettel (Prototyp annahme-bestellung, Bausteine `.ticket`, `.cart`, `.qty`, `.sum`): die
// Positionen mit Mengenwahl — bei Menge 1 wird „Eins weniger“ zu „Entfernen“. Zeilensummen und
// Summe stehen nur aus der Vorschau des Servers da, nur solange sie zum aktuellen Zettel gehört und
// nur, wenn das Urteil sie annimmt; sonst steht dort kein Euro-Betrag, sondern der Stand („wird
// berechnet“, gebremst, nicht verfügbar mit „Summe erneut berechnen“, Grund der Ablehnung, Summe
// nach Ortswahl). Bei Lieferung stehen Warenwert, Liefergebühr der Zone, Summe und Lieferzeit da,
// unter dem Mindestwert statt der Summe der Fehlbetrag — alles aus der Antwort des Servers. Die
// Seite rechnet nie selbst (Regel 5). Eine Grenze (Menge, Positionen) steht sichtbar am Zettel. In
// einer änderbaren Eingabe ist jede Position ein Knopf „…: Extras und Notiz“ (Prototyp `cartLine`);
// er nennt gewählte Extras und die Notiz. Gesamtpreis von Hand (ADR 0048 §8): Steht eine angenommene
// Summe da und ist die Eingabe änderbar und online, ist die fette Summenzeile ein Knopf „…, Gesamtpreis
// ändern“ (Prototyp `sum__tap`, Stift). Nennt der Server einen gesetzten Betrag, ist die fette Summe der
// zahlbare, darunter stehen beide Beträge als Text (`sum__changed`). Ist ein Betrag gesetzt, aber keine
// Summe da, steht nur das Merkmal mit „Zurücknehmen“ — nie ein Betrag aus dem Entwurf.

const GOODS_ERROR_TEXT: Readonly<Record<OrderLinesError, string>> = {
  item_unavailable: UNAVAILABLE_TEXT,
  not_found: 'nicht mehr auf der Karte',
  price_missing: 'ohne Preis auf der Karte, oder ein Extra dieser Position',
};

// Grund, aus dem das Urteil keine Summe zulässt — vollständig je Code (der Typprüfer meldet neue).
export function rejectionText(error: OrderPreviewError): string {
  switch (error) {
    case 'item_unavailable':
      return 'Keine Summe: eine Position ist momentan aus.';
    case 'not_found':
      return 'Keine Summe: eine Position steht nicht mehr auf der Karte.';
    case 'price_missing':
      return 'Keine Summe: eine Position oder ein Extra dieser Position hat keinen Preis auf der Karte.';
    case 'invalid_input':
      return 'Keine Summe: über der Obergrenze für eine Bestellung.';
    case 'below_minimum_order':
      return 'Keine Summe: unter dem Mindestbestellwert.';
    case 'outside_delivery_area':
      return noSumText('outside_delivery_area');
    case 'delivery_unavailable':
      return noSumText('delivery_unavailable');
    case 'closed':
      return 'Keine Summe: das Restaurant hat gerade geschlossen.';
    case 'manual_total_exceeds_limit':
      return 'Gesamtpreis von Hand über der Obergrenze für eine Bestellung.';
    default: {
      const unknown: never = error;
      return unknown;
    }
  }
}

export interface TicketLine {
  readonly lineId: string;
  // „23 Pizza Funghi, groß“ aus der Karte oder der Rechnung; sonst ein Platzhalter für den Stand.
  readonly label: string;
  readonly quantity: number;
  // Gewählte Extras als „+ Name“, in der Reihenfolge der Karte.
  readonly extras: readonly string[];
  // Positionsnotiz ohne Rand-Leerraum; '' = keine.
  readonly note: string;
}

// Hinweis unter den Positionen, solange man sie antippen kann (Schritt „Artikel“).
export const EDIT_HINT = 'Position antippen für Extras und Notiz.';

// Die Zeilen einer angenommenen Rechnung, aber nur, wenn sie genau zum Zettel passen (Anzahl und Menge
// je Position); sonst stünden Betrag oder Name an der falschen Position. `null`: keine passenden Zeilen
// (die Summe gilt trotzdem). Eine Stelle für Zeilenbeträge und Positionsnamen.
export function matchingServerLines(
  preview: OrderPreviewState,
  draft: OrderDraft,
): readonly QuoteLine[] | null {
  if (preview.kind !== 'ready' || !preview.preview.verdict.ok) return null;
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
}) {
  const titleId = useId();
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const goods = preview.kind === 'ready' ? preview.preview.quote.goods : null;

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
      <div className="ticket__rest">
        {lines.length === 0 ? (
          <p className="ticket__empty">
            {emptyText ?? 'Noch leer. Artikel per Nummer oder Name suchen und die Größe antippen.'}
          </p>
        ) : (
          <ul className="cart" aria-label="Positionen">
            {lines.map((line, index) => {
              const serverLine = pricedLines?.[index];
              const rejected =
                goods?.ok === false && goods.item_index === index
                  ? GOODS_ERROR_TEXT[goods.error]
                  : null;
              return (
                <li key={line.lineId} className="cart__line">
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
                      <LineWhat line={line} rejected={rejected} />
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="cart__what"
                      data-edit-line-id={line.lineId}
                      onClick={() => onEditLine(line.lineId)}
                    >
                      <LineWhat line={line} rejected={rejected} />
                      <span className="visually-hidden">: Extras und Notiz</span>
                    </button>
                  )}
                  <span className="cart__sum">
                    {serverLine === undefined ? null : formatCents(serverLine.line_total_cents)}
                  </span>
                </li>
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
        <TicketSum
          preview={preview}
          orderType={draft.orderType}
          onRetry={onRetryPreview}
          onEditTotal={manualTotal.onEdit}
        />
        {manualTotal.setWithoutSum ? <ManualTotalMark onRevert={manualTotal.onRevert} /> : null}
        {actions}
      </div>
    </aside>
  );
}

function LineWhat({
  line,
  rejected,
}: {
  readonly line: TicketLine;
  readonly rejected: string | null;
}) {
  return (
    <>
      <span className="cart__name">{line.label}</span>
      {rejected === null ? null : <small className="cart__off">{rejected}</small>}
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

// Zuletzt angesagter Stand der Summe; `problem`: es stand gerade keine Summe da (Fehler, Bremse,
// Ablehnung).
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
    case 'needs_place':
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
      if (!verdict.ok) next = { text: rejectionText(verdict.error), problem: true };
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
}: {
  readonly cents: Cents;
  readonly onEdit: (() => void) | undefined;
  readonly describedBy: string | undefined;
}) {
  if (onEdit === undefined) {
    return (
      <>
        <span className="total">Summe</span>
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
      <span className="total">Summe</span>{' '}
      <span className="total sum__amount">
        {formatCents(cents)}
        <PenIcon />
      </span>
      <span className="visually-hidden">, Gesamtpreis ändern</span>
    </button>
  );
}

function TicketSum({
  preview,
  orderType,
  onRetry,
  onEditTotal,
}: {
  readonly preview: OrderPreviewState;
  readonly orderType: OrderType;
  readonly onRetry: () => void;
  readonly onEditTotal: (() => void) | undefined;
}) {
  const changedId = useId();
  switch (preview.kind) {
    case 'empty':
    case 'expired':
      return null;
    case 'needs_place':
      return (
        <div className="sum">
          <span className="sum__hint">
            Summe nach Ortswahl: Liefergebühr und Mindestbestellwert hängen vom Ort ab.
          </span>
        </div>
      );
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
      const { quote, verdict, manual_total: manual } = preview.preview;
      // `verdict.ok` ohne Summe schließt das Antwort-Schema aus (`OrderPreviewResponseSchema`); der
      // Zweig ist nur Absicherung, damit nie ein Betrag ohne Rechnung dasteht.
      if (
        !verdict.ok &&
        verdict.error === 'below_minimum_order' &&
        quote.order_type === 'delivery' &&
        quote.delivery.ok &&
        quote.charge !== null
      ) {
        return (
          <div className="sum">
            <p className="blocked sum__hint">{rejectionText(verdict.error)}</p>
            <span className="sum__hint">
              {shortfallText(
                quote.charge.minimum_order_shortfall_cents,
                quote.delivery.terms.min_order_cents,
              )}
            </span>
          </div>
        );
      }
      if (!verdict.ok || quote.charge === null) {
        return (
          <div className="sum">
            <p className="blocked sum__hint">
              {verdict.ok
                ? 'Keine Summe: eine Position lässt sich so nicht bestellen.'
                : rejectionText(verdict.error)}
            </p>
          </div>
        );
      }
      if (quote.order_type === 'delivery' && quote.delivery.ok && quote.goods.ok) {
        const { terms } = quote.delivery;
        return (
          <div className="sum">
            <span>Warenwert</span>
            <span>{formatCents(quote.goods.subtotal_cents)}</span>
            <span>Liefergebühr {terms.zone_name}</span>
            <span>{formatCents(terms.delivery_fee_cents)}</span>
            <TotalRow
              cents={manual?.total_cents ?? quote.charge.computed_total_cents}
              onEdit={onEditTotal}
              describedBy={manual === null ? undefined : changedId}
            />
            {manual === null ? null : <ChangedHint id={changedId} manual={manual} />}
            {terms.delivery_time_minutes === null ? null : (
              <span className="sum__hint">
                Lieferzeit {minutesLabel(terms.delivery_time_minutes)}
              </span>
            )}
          </div>
        );
      }
      return (
        <div className="sum">
          <TotalRow
            cents={manual?.total_cents ?? quote.charge.computed_total_cents}
            onEdit={onEditTotal}
            describedBy={manual === null ? undefined : changedId}
          />
          {manual === null ? null : <ChangedHint id={changedId} manual={manual} />}
        </div>
      );
    }
  }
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
