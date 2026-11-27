import { useId } from 'react';
import { printCopiesFor, type OrderDetail, type PrintCopyLabel } from '@fluvo/schemas';
import type { OrderReprintApi } from '../api/order-reprint';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { AlertIcon, TickIcon } from '../icons';
import type { Wait } from '../api/repeat-wait';
import { COPY_TEXT, ONE_COPY_HINT, REQUESTED_HINT, printBlockedReason } from './print-texts';
import type { ReprintKeys } from './reprint-keys';
import { useReprint, type CopyState } from './use-reprint';

// Abschnitt „Ausdrucken“ im Detailblatt der Seite „Heute“ (FA-06 4d, Prototyp annahme-heute `printHtml`): je
// Bon-Exemplar ein Knopf, Lieferung Station und Fahrer/Kunde einzeln, sonst ein Bon (ADR 0008); ein Tipp fordert sofort
// und ohne Rückfrage an. Geht es gerade nicht, bleibt der Knopf fokussierbar und antippbar (`aria-disabled`, nie
// `disabled`), der Grund steht sichtbar darüber und hängt per `aria-describedby` am Knopf; ein Tipp sagt ihn an. Die
// Knöpfe bleiben immer im Baum, damit der Fokus nach der Antwort dort bleibt, wo getippt wurde. Notizen stehen sichtbar
// unter den Knöpfen; angesagt wird über eine eigene Status-Region, die von Anfang an (leer) im Baum steht.

export interface PrintSectionProps {
  readonly order: OrderDetail;
  readonly connection: ConnectionStatus;
  readonly api: OrderReprintApi;
  readonly wait?: Wait | undefined;
  readonly onSessionExpired: () => void;
  readonly onGone: () => void;
  readonly onCancelled: () => void;
  // Behaltene Schlüssel über dem Blatt; ohne Angabe nur, solange der Abschnitt steht.
  readonly keys?: ReprintKeys | undefined;
}

export function PrintSection({
  order,
  connection,
  api,
  wait,
  onSessionExpired,
  onGone,
  onCancelled,
  keys,
}: PrintSectionProps) {
  const titleId = useId();
  const whyId = useId();
  const copies = printCopiesFor(order.order_type);
  const blocked = printBlockedReason(order, connection);
  const reprint = useReprint({
    api,
    orderId: order.id,
    wait,
    onSessionExpired,
    onGone,
    onCancelled,
    keys,
  });

  return (
    <section className="print" aria-labelledby={titleId}>
      <h3 id={titleId} className="form__title">
        Ausdrucken
      </h3>
      {blocked !== null ? (
        <p className="blocked" id={whyId}>
          {blocked}
        </p>
      ) : copies.length > 1 ? (
        <p className="sheet__hint">{ONE_COPY_HINT}</p>
      ) : null}
      <div className="print__copies">
        {copies.map((copy) => {
          const sending = reprint.copies[copy].kind === 'sending';
          return (
            <button
              key={copy}
              type="button"
              className="btn"
              aria-disabled={blocked !== null || sending || undefined}
              aria-busy={sending || undefined}
              aria-describedby={blocked === null ? undefined : whyId}
              onClick={() => reprint.tap(copy, blocked)}
            >
              {sending ? COPY_TEXT[copy].busy : COPY_TEXT[copy].action}
            </button>
          );
        })}
      </div>
      <div className="print__notes">
        {copies.map((copy) => (
          <CopyNote key={copy} copy={copy} state={reprint.copies[copy]} />
        ))}
      </div>
      <div role="status" aria-atomic="true" className="visually-hidden">
        {reprint.announcement === null ? null : (
          <span key={reprint.announcement.id}>{reprint.announcement.text}</span>
        )}
      </div>
    </section>
  );
}

// Was die letzte Antwort zu diesem Exemplar sagte; nichts, solange keine da ist oder es gerade läuft.
function CopyNote({ copy, state }: { readonly copy: PrintCopyLabel; readonly state: CopyState }) {
  if (state.kind === 'requested') {
    return (
      <div className="note note--info">
        <TickIcon />
        <div>
          <b>{COPY_TEXT[copy].label} angefordert</b>
          <span>{REQUESTED_HINT}</span>
        </div>
      </div>
    );
  }
  if (state.kind === 'failed') {
    return (
      <div className="note note--error">
        <AlertIcon />
        <div>
          <b>{state.text}</b>
        </div>
      </div>
    );
  }
  return null;
}
