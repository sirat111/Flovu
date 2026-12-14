import { useId, type ReactNode, type RefObject } from 'react';
import type { OpenOrdersResponse } from '@fluvo/schemas';
import { RELOAD_FAILED_DETAIL } from '../connectivity/outage-notice';
import { cannotShowText } from './cannot-show-text';
import { CalendarIcon, NoteIcon } from '../icons';
import { withoutReload } from '../link-click';
import {
  COMMAND_FAILURE_TEXT,
  STALE_TEXT,
  isUnclearFailure,
  type AcknowledgeFailure,
  type StaleNotice,
} from './end-actions';

// Hinweise, Fehlerfläche und Fuß der Übersicht. Sie zeigen nur Bestellnummern, keine Personendaten. Unvollständig
// gespeicherte Bestellungen nennt die Annahme nur mit ihrer Anzahl und dem Hinweis, den Inhaber zu verständigen; Nummer
// und Beenden liegen beim Inhaber (ADR 0041, Ergänzung 2026-11-10).

export type LoadFailureKind = 'network' | 'timeout' | 'error';

const FAILURE_TEXT: Record<LoadFailureKind, { readonly title: string; readonly detail: string }> = {
  network: {
    title: 'Keine Verbindung.',
    detail:
      'Die Bestellungen ließen sich nicht laden. Sobald wieder Internet da ist, erneut versuchen.',
  },
  timeout: {
    title: 'Das hat zu lange gedauert.',
    detail: 'Die Bestellungen ließen sich nicht laden. Bitte erneut versuchen.',
  },
  error: {
    title: 'Etwas ist schiefgelaufen.',
    detail: 'Die Bestellungen ließen sich nicht laden. Bitte erneut versuchen.',
  },
};

// Die Fehlerart als kurzer Titel ohne Schlusspunkt, für Hinweise an anderer Stelle (eine Quelle für den
// Wortlaut).
export function failureTitle(failure: LoadFailureKind): string {
  return FAILURE_TEXT[failure].title.replace(/\.$/, '');
}

export function LoadingState() {
  return (
    <div className="overview__state">
      <p role="status">Bestellungen werden geladen…</p>
    </div>
  );
}

// Fehlerfläche statt der Liste. Die Überschrift nimmt den Fokus (`tabIndex=-1`), damit sie angesagt wird;
// den Zeitpunkt bestimmt der Aufrufer.
export function LoadFailure({
  failure,
  headingRef,
  onRetry,
}: {
  readonly failure: LoadFailureKind;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onRetry: () => void;
}) {
  const titleId = useId();
  return (
    <section className="overview__state" aria-labelledby={titleId}>
      <h2 id={titleId} ref={headingRef} tabIndex={-1}>
        {FAILURE_TEXT[failure].title}
      </h2>
      <p>{FAILURE_TEXT[failure].detail}</p>
      <div className="empty__acts">
        <button type="button" className="btn btn--primary" onClick={onRetry}>
          Erneut versuchen
        </button>
      </div>
    </section>
  );
}

const NO_ORDERS_TITLE = 'Alles im Fluss. Noch keine Bestellung heute.';
// Solange jemand auf einen Rückruf wartet oder das nicht bekannt ist, ist nicht alles im Fluss.
const NO_ORDERS_WAITING_TITLE = 'Noch keine Bestellung heute.';

// Wartet jemand auf einen Rückruf? `unknown`, solange die Liste fehlt oder nicht aktuell ist.
export type CallersWaiting = 'yes' | 'no' | 'unknown';

function noOrdersTitle(callersWaiting: CallersWaiting): string {
  return callersWaiting === 'no' ? NO_ORDERS_TITLE : NO_ORDERS_WAITING_TITLE;
}

// Leerzustand wie im Prototyp, ohne das Versprechen von Ton und Restzeit, die es noch nicht gibt. Der Kopf
// bricht unter 1100 px über die ganze Breite um, deshalb „oben“ statt „oben rechts“. Den Fokus nimmt er sich
// nicht; angesagt wird der Titel in der Status-Region der Übersicht.
export function NoOrdersToday({ callersWaiting }: { readonly callersWaiting: CallersWaiting }) {
  const titleId = useId();
  return (
    <section className="overview__state" aria-labelledby={titleId}>
      {/* Fokusziel, wenn „Übergaben nachgetragen“ verschwindet und keine Bestellung da ist. */}
      <h2 id={titleId} tabIndex={-1}>
        {noOrdersTitle(callersWaiting)}
      </h2>
      <p>Eine Bestellung von Hand beginnt oben.</p>
    </section>
  );
}

// Dieselbe Auskunft als Ansage; die Region steht immer da. Solange unbekannt ist, ob jemand auf einen Rückruf wartet,
// sagt sie nichts.
export function NoOrdersSaid({ callersWaiting }: { readonly callersWaiting: CallersWaiting }) {
  return (
    <p className="visually-hidden" role="status">
      {callersWaiting === 'unknown' ? null : noOrdersTitle(callersWaiting)}
    </p>
  );
}

// Fuß wie im Prototyp: ohne erledigte Bestellung kein Verweis. Er nennt nur die erledigten; eine
// Gesamtzahl „alle X“ stünde neben der Zählung der Seite „Heute“ (heute angelegt oder heute beendet) und
// wiche von ihr ab. Mit `onShowToday` wechselt der Verweis ohne Neuladen, die Hülle schreibt die Adresse. Darüber
// stehen die erledigten Rückrufe (`callbacks`), wenn es welche gibt.
export function DoneFoot({
  done,
  onShowToday,
  callbacks = null,
}: {
  readonly done: number | null;
  readonly onShowToday: (() => void) | undefined;
  readonly callbacks?: ReactNode;
}) {
  const noneDone = done === null || done === 0;
  if (noneDone && callbacks === null) return null;
  return (
    <footer className="foot">
      {callbacks}
      {noneDone ? null : (
        <a className="btn foot__all" href="/heute" onClick={withoutReload(onShowToday)}>
          <CalendarIcon />
          <span>{`Erledigt heute: ${done} · alle von heute ansehen`}</span>
        </a>
      )}
    </footer>
  );
}

// Ein Neuladen ist gescheitert, die zuletzt geladene Liste steht noch: ruhiger Hinweis über den Spalten,
// benannter Bereich ohne Live-Region. Angesagt wird einmal kurz: nach „Neu laden“ `RELOAD_FAILED_SAID`,
// nach einem Befehl der Titel.
export const STALE_LIST_TITLE = 'Liste nicht aktuell.';
export const RELOAD_FAILED_SAID = 'Neu laden hat nicht geklappt.';

function StaleListNote() {
  const titleId = useId();
  const detailId = useId();
  return (
    <div className="notes">
      <div
        className="note note--warning"
        role="group"
        aria-labelledby={titleId}
        aria-describedby={detailId}
      >
        <NoteIcon />
        <div>
          <b id={titleId}>{STALE_LIST_TITLE}</b>
          <span id={detailId}>{RELOAD_FAILED_DETAIL}</span>
        </div>
      </div>
    </div>
  );
}

// Hinweise über den Spalten, darunter die Live-Region für die Ansage nach einem Neuladen. Ein Fehler
// beim Quittieren, der schon im Blatt angesagt wurde, steht danach still (ohne `alert`) hier.
export function OverviewNotices({
  stale,
  ackFailure,
  list,
  incompleteCount,
  listOutdated,
  announcement,
  announceId,
  failedSaid,
}: {
  readonly stale: StaleNotice | null;
  readonly ackFailure: AcknowledgeFailure | null;
  readonly list: OpenOrdersResponse;
  // Nicht anzeigbare Bestellungen aus offener Liste und „erledigt heute“, jede einmal.
  readonly incompleteCount: number;
  // Das letzte Neuladen ist gescheitert, und der Hinweis dazu soll stehen.
  readonly listOutdated: boolean;
  readonly announcement: string | null;
  // Macht eine gleiche Ansage erneut hörbar.
  readonly announceId: number;
  // Kurzansage zu einem gescheiterten Neuladen per Hand; `id` je Tipp.
  readonly failedSaid: { readonly text: string; readonly id: number } | null;
}) {
  let said: ReactNode = null;
  if (announcement !== null) said = <span key={announceId}>{announcement}</span>;
  else if (failedSaid !== null) said = <span key={`f${failedSaid.id}`}>{failedSaid.text}</span>;
  return (
    <>
      {listOutdated ? <StaleListNote /> : null}
      {stale !== null ? <StaleNote notice={stale} /> : null}
      {ackFailure !== null ? (
        <AcknowledgeFailureNote failure={ackFailure} alert={ackFailure.sheetId === null} />
      ) : null}
      <ListNotes truncated={list.truncated} incompleteCount={incompleteCount} />
      <p className="visually-hidden" role="status">
        {said}
      </p>
    </>
  );
}

// Hinweis im offenen Blatt: ein Fehler beim Quittieren einer anderen Bestellung, der beim Fehler in
// diesem Blatt angesagt wurde, bleibt dort stehen; sonst kein Hinweis.
export function sheetAckNotice(failure: AcknowledgeFailure | null, sheetId: string): ReactNode {
  if (failure === null || failure.sheetId !== sheetId || failure.orderId === sheetId) return null;
  return <AcknowledgeFailureNote failure={failure} alert />;
}

// Der Server kannte die Bestellung anders (schon beendet, geändert oder weg): kein Fehler der Annahme,
// deshalb ein Hinweis statt einer Fehlerfläche. Nur die Nummer, keine Personendaten.
function StaleNote({ notice }: { readonly notice: StaleNotice }) {
  const text = STALE_TEXT[notice.command];
  return (
    <div className="notes">
      <div className="note note--warning" role="alert">
        <NoteIcon />
        <div>
          <b>
            Bestellung {notice.orderNumber} {text.title}
          </b>
          <span>{text.detail}</span>
        </div>
      </div>
    </div>
  );
}

// Quittieren ohne Ebene: der Fehler steht als Hinweis über den Spalten; die Bestellung bleibt in
// „Quittieren", ein neuer Tipp ist der neue Versuch (außer bei `forbidden`). Ist offen, ob der Befehl
// ankam, behauptet die Überschrift nicht, die Bestellung sei nicht quittiert.
function AcknowledgeFailureNote({
  failure,
  alert,
}: {
  readonly failure: AcknowledgeFailure;
  readonly alert: boolean;
}) {
  return (
    <div className="notes">
      <div className="note note--error" role={alert ? 'alert' : undefined}>
        <NoteIcon />
        <div>
          <b>
            {isUnclearFailure(failure.failure)
              ? `Bestellung ${failure.orderNumber}: Quittieren unklar.`
              : `Bestellung ${failure.orderNumber} ist nicht quittiert.`}
          </b>
          <span>{COMMAND_FAILURE_TEXT[failure.failure]}</span>
        </div>
      </div>
    </div>
  );
}

export function ListNotes({
  truncated,
  incompleteCount,
}: {
  readonly truncated: boolean;
  readonly incompleteCount: number;
}) {
  if (!truncated && incompleteCount === 0) return null;
  return (
    <div className="notes">
      {truncated ? (
        <div className="note note--warning">
          <NoteIcon />
          <div>
            <b>Liste gekürzt.</b>
            <span>Ältere offene Bestellungen sind ausgeblendet.</span>
          </div>
        </div>
      ) : null}
      {incompleteCount > 0 ? <CannotShowNote count={incompleteCount} /> : null}
    </div>
  );
}

// Nur die Anzahl: Nummer und Daten hat der Server dafür ohnehin nicht geschickt, und die Aushilfe kann nur den
// Inhaber verständigen. Auch für „Heute“.
export function CannotShowNote({ count }: { readonly count: number }) {
  return (
    <div className="note note--warning">
      <NoteIcon />
      <div>
        <b>{cannotShowText(count)}</b>
      </div>
    </div>
  );
}
