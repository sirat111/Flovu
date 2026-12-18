import { Fragment, useId, useState } from 'react';
import {
  printCopiesFor,
  type OrderDetail,
  type PrintCopyLabel,
  type PrintingStatusResponse,
} from '@fluvo/schemas';
import type { OrderReprintApi } from '../api/order-reprint';
import type { OrderPrintCopiesApi } from '../api/printing';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { AlertIcon, TickIcon } from '../icons';
import type { Wait } from '../api/repeat-wait';
import { usePrintCopies } from '../printing/use-print-copies';
import { needsAcknowledgement } from '../orders/needs-ack';
import { AccessLockToast } from '../operator/AccessLockToast';
import { BlockedLine, useBlockedReasonId, useWriteLock } from '../operator/write-lock';
import { CopyStateNote } from './CopyStateNote';
import { COPY_TEXT, ONE_COPY_HINT, printBlockedReason, requestedHint } from './print-texts';
import type { ReprintKeys } from './reprint-keys';
import { useReprint, type CopyState } from './use-reprint';

// Abschnitt „Ausdrucken“ im Detailblatt der Seite „Heute“ (FA-06 4d, Prototyp annahme-heute `printHtml`): je
// Bon-Exemplar ein Knopf, Lieferung Station und Fahrer/Kunde einzeln, sonst ein Bon (ADR 0008); ein Tipp fordert sofort
// und ohne Rückfrage an. Geht es gerade nicht, bleibt der Knopf fokussierbar und antippbar (`aria-disabled`, nie
// `disabled`), der Grund steht sichtbar darüber (im Betreiber-Zugriff im Kopf des Blatts) und hängt per
// `aria-describedby` am Knopf; ein Tipp sagt ihn an, die Sperre des Zugriffs zeigt er dazu kurz als Toast. Die
// Knöpfe bleiben immer im Baum, damit der Fokus nach der Antwort dort bleibt, wo getippt wurde. Notizen stehen sichtbar
// unter den Knöpfen; angesagt wird über eine eigene Status-Region, die von Anfang an (leer) im Baum steht. Mit
// `copiesApi` steht je Exemplar sein Zustand vom Server darüber, geladen beim Öffnen, bei einem neuen Stand der Seite
// und nach einem angeforderten Nachdruck. Nach dem Nachdruck steht nur „angefordert“, bis ein danach abgefragter Stand
// vom Server da ist; der ersetzt es. Scheitert der Nachdruck, steht nur der Fehler — je Exemplar steht nur ein
// Hinweis da.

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
  readonly timezone: string;
  // Zustand je Exemplar; ohne sie nennt der Abschnitt keinen Druckstand.
  readonly copiesApi?: OrderPrintCopiesApi | undefined;
  // Druckzustand der Seite: ein neuer Stand lädt die Exemplare neu, der Drucker bestimmt den Hinweis nach dem
  // Anfordern.
  readonly printStatus?: PrintingStatusResponse | null | undefined;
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
  timezone,
  copiesApi,
  printStatus = null,
}: PrintSectionProps) {
  const titleId = useId();
  const whyId = useId();
  const copies = printCopiesFor(order.order_type);
  // Im Betreiber-Zugriff ist auch der Nachdruck gesperrt (ADR 0075); der Grund geht vor.
  const writeLock = useWriteLock();
  const blocked = writeLock ?? printBlockedReason(order, connection);
  const blockedBy = useBlockedReasonId(blocked, whyId);
  const hint = requestedHint(printStatus?.printer ?? null);
  const states = usePrintCopies(
    copiesApi,
    order.id,
    printStatus?.checked_at ?? null,
    onSessionExpired,
  );
  // Zuletzt gestartetes Laden beim Anfordern je Exemplar: erst ein danach abgefragter Stand sagt mehr als
  // „angefordert“; bis dahin steht nur „angefordert“, nicht der Stand von davor.
  const [requestedAt, setRequestedAt] = useState<Partial<Record<PrintCopyLabel, number>>>({});
  const reprint = useReprint({
    api,
    orderId: order.id,
    wait,
    onSessionExpired,
    onGone,
    onCancelled,
    keys,
    requestedHint: hint,
    onRequested: (copy) => {
      setRequestedAt((now) => ({ ...now, [copy]: states.started() }));
      states.reload();
    },
  });

  return (
    <section className="print" aria-labelledby={titleId}>
      <h3 id={titleId} className="form__title">
        Ausdrucken
      </h3>
      {blocked !== null ? (
        <BlockedLine why={blocked} id={whyId} />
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
              aria-describedby={blockedBy}
              onClick={() => reprint.tap(copy, blocked)}
            >
              {sending ? COPY_TEXT[copy].busy : COPY_TEXT[copy].action}
            </button>
          );
        })}
      </div>
      <div className="print__notes">
        {copies.map((copy) => {
          const state = states.copies?.find((c) => c.copy_label === copy)?.state;
          const since = requestedAt[copy];
          const serverNewer =
            state !== undefined &&
            state.state !== 'not_requested' &&
            since !== undefined &&
            states.version > since;
          const own = reprint.copies[copy];
          // Nach einem gescheiterten Nachdruck steht nur sein Fehler da, nicht dazu der Stand von davor.
          const outdated = (own.kind === 'requested' && !serverNewer) || own.kind === 'failed';
          return (
            <Fragment key={copy}>
              {state === undefined || outdated ? null : (
                <CopyStateNote
                  copy={copy}
                  state={state}
                  timezone={timezone}
                  waitsForAcknowledgement={needsAcknowledgement(order)}
                />
              )}
              {own.kind === 'requested' && serverNewer ? null : (
                <CopyNote copy={copy} state={own} hint={hint} />
              )}
            </Fragment>
          );
        })}
      </div>
      <div role="status" aria-atomic="true" className="visually-hidden">
        {reprint.announcement === null ? null : (
          <span key={reprint.announcement.id}>{reprint.announcement.text}</span>
        )}
      </div>
      <AccessLockToast said={reprint.announcement} />
    </section>
  );
}

// Was die letzte Antwort zu diesem Exemplar sagte; nichts, solange keine da ist oder es gerade läuft.
function CopyNote({
  copy,
  state,
  hint,
}: {
  readonly copy: PrintCopyLabel;
  readonly state: CopyState;
  readonly hint: string;
}) {
  if (state.kind === 'requested') {
    return (
      <div className="note note--info">
        <TickIcon />
        <div>
          <b>{COPY_TEXT[copy].label} angefordert</b>
          <span>{hint}</span>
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
