import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { CallbackTicketView } from '@fluvo/schemas';
import { AlertIcon, DisclosureIcon, NoteIcon, PhoneIcon } from '../icons';
import { formatClock } from '../orders/format';
import type { CallbackSaid, ResolveFailureKind } from './callback-state';
import {
  REASON_TEXT,
  ageText,
  openCountText,
  phoneText,
  resolvedText,
  ticketTitle,
} from './callback-texts';
import type { CallbackTicketsView } from './use-callback-tickets';

// Abschnitt „Zurückrufen“ der Übersicht (Prototyp annahme-uebersicht, rueckruf.js): die offenen Rückruf-Zettel, am
// längsten wartend zuerst, je Zeile ein Knopf. Ohne offenen Zettel steht der Abschnitt nicht da. Die erledigten der
// letzten Tage nennt der Fuß.

export type OpenTicketHandler = (ticket: CallbackTicketView, trigger: HTMLElement) => void;

const FAILURE_TEXT: Readonly<
  Record<
    ResolveFailureKind,
    { readonly title: string; readonly detail: string; readonly row: string }
  >
> = {
  rejected: {
    title: 'Rückruf nicht erledigt.',
    detail:
      'Er steht wieder in der Liste, mit „nicht erledigt“. Bitte noch einmal auf „Erledigt“ tippen.',
    row: 'nicht erledigt',
  },
  unclear: {
    title: 'Offen, ob der Rückruf erledigt ist.',
    detail:
      'Er steht wieder in der Liste, mit „Erledigt unklar“. Noch einmal „Erledigt“ tippen schadet nicht.',
    row: 'Erledigt unklar',
  },
};

function FailureNote({ kind }: { readonly kind: ResolveFailureKind }) {
  const { title, detail } = FAILURE_TEXT[kind];
  return (
    <div className="note note--warning calls__note">
      <AlertIcon />
      <div>
        <b>{title}</b>
        <span>{detail}</span>
      </div>
    </div>
  );
}

function TicketRow({
  ticket,
  isFresh,
  failure,
  selected,
  nowMs,
  timezone,
  onOpen,
  onGone,
}: {
  readonly ticket: CallbackTicketView;
  readonly isFresh: boolean;
  readonly failure: ResolveFailureKind | undefined;
  // Sein Blatt ist offen.
  readonly selected: boolean;
  readonly nowMs: number;
  readonly timezone: string;
  readonly onOpen: OpenTicketHandler;
  readonly onGone: (hadFocus: boolean) => void;
}) {
  const rowRef = useRef<HTMLLIElement>(null);
  const onGoneRef = useRef(onGone);
  useLayoutEffect(() => {
    onGoneRef.current = onGone;
  });
  // Im Layout-Effekt steht die Zeile beim Aufräumen noch im Baum, und ihr Fokus ist noch abzulesen.
  useLayoutEffect(() => {
    const row = rowRef.current;
    const gone = onGoneRef;
    return () => gone.current(row?.contains(document.activeElement) === true);
  }, []);
  const failed = failure === undefined ? null : FAILURE_TEXT[failure].row;
  const reason = REASON_TEXT[ticket.reason];
  const phone = phoneText(ticket.callback_phone);
  const name = ticket.draft?.contact_name;
  return (
    <li ref={rowRef} className="row row--call" data-selected={selected || undefined}>
      <span className="row__no">
        <PhoneIcon />
      </span>
      <span className="row__who">
        <span className="call__phone">{phone}</span>
        {name === undefined ? null : <span className="row__addr">{name}</span>}
      </span>
      <span className="row__sub">
        {failed === null ? null : (
          <>
            <span className="is-ack">{failed}</span>
            {' · '}
          </>
        )}
        {isFresh ? (
          <>
            <span className="is-ack">neu</span>
            {' · '}
          </>
        ) : null}
        {`${reason} · ${ageText(ticket.created_at, nowMs)}`}
        {ticket.order === null ? null : (
          <>
            {' · '}
            <span className="is-info">{`Bestellung ${ticket.order.order_number}`}</span>
          </>
        )}
        {ticket.incomplete ? (
          <>
            {' · '}
            <span className="is-ack">Angaben unvollständig</span>
          </>
        ) : null}
      </span>
      <span className="row__act">
        <button
          type="button"
          className="btn"
          aria-haspopup="dialog"
          data-callback-id={ticket.ticket_id}
          onClick={(event) => onOpen(ticket, event.currentTarget)}
        >
          Ansehen
          <span className="visually-hidden">
            {`: ${ticketTitle(ticket.created_at, nowMs, timezone)}, ${phone}, ${reason}${failed === null ? '' : `, ${failed}`}`}
          </span>
        </button>
      </span>
    </li>
  );
}

export function CallbackSection({
  view,
  openId,
  timezone,
  onOpen,
  onRowGone,
}: {
  readonly view: CallbackTicketsView;
  readonly openId: string | null;
  readonly timezone: string;
  readonly onOpen: OpenTicketHandler;
  // Eine Zeile geht; `true`, wenn der Fokus in ihr stand und einen neuen Platz braucht.
  readonly onRowGone: (hadFocus: boolean) => void;
}) {
  const headingId = useId();
  const { nowMs } = view;
  if (nowMs === null || view.openCount === 0) return null;
  return (
    <section className="lane lane--calls" aria-labelledby={headingId}>
      <div className="lane__head">
        <PhoneIcon />
        <h2 id={headingId} tabIndex={-1}>
          Zurückrufen
        </h2>
        <span className="lane__count" aria-hidden="true">
          {view.openCount}
        </span>
        <span className="visually-hidden">{openCountText(view.openCount)}</span>
      </div>
      {[...new Set(view.failures.values())].map((kind) => (
        <FailureNote key={kind} kind={kind} />
      ))}
      {view.openMore > 0 ? (
        <p className="calls__more">
          {`Dazu ${view.openMore} ${view.openMore === 1 ? 'älterer offener Rückruf' : 'ältere offene Rückrufe'}, hier nicht gezeigt.`}
        </p>
      ) : null}
      {/* `role="list"`: Safari mit VoiceOver lässt eine Liste mit `list-style: none` sonst als Liste fallen. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe Kommentar oben (Safari/VoiceOver) */}
      <ul className="rows rows--calls" role="list">
        {view.open.map((ticket) => (
          <TicketRow
            key={ticket.ticket_id}
            ticket={ticket}
            selected={ticket.ticket_id === openId}
            failure={view.failures.get(ticket.ticket_id)}
            isFresh={view.fresh.has(ticket.ticket_id)}
            nowMs={nowMs}
            timezone={timezone}
            onOpen={onOpen}
            onGone={onRowGone}
          />
        ))}
      </ul>
    </section>
  );
}

// Die Liste lässt sich zu lange nicht abrufen: lieber das sagen als einen alten Stand für vollständig halten, auch wenn
// gerade kein Zettel offen ist.
export function CallbacksOutdatedNote({
  since,
  timezone,
}: {
  readonly since: string;
  readonly timezone: string;
}) {
  return (
    <div className="notes">
      <div className="note note--warning">
        <NoteIcon />
        <div>
          <b>Rückrufe nicht aktuell.</b>
          <span>
            {`Seit ${formatClock(since, timezone)} nicht abrufbar. Neue Rückrufe können fehlen.`}
          </span>
        </div>
      </div>
    </div>
  );
}

export const CALLBACKS_OUTDATED_SAID = 'Die Rückrufe lassen sich gerade nicht abrufen.';

// So viele nennt der Server höchstens, die jüngsten zuerst; ältere zählt er nicht.
const RESOLVED_LISTED = 20;

export function ResolvedCallbacks({
  resolved,
  nowMs,
  timezone,
}: {
  readonly resolved: readonly CallbackTicketView[];
  readonly nowMs: number;
  readonly timezone: string;
}) {
  return (
    <details className="calls__done">
      <summary>
        <DisclosureIcon />
        {`Erledigte Rückrufe der letzten 7 Tage: ${resolved.length}${resolved.length < RESOLVED_LISTED ? '' : ' oder mehr'}`}
      </summary>
      <ul>
        {resolved.map((ticket) => (
          <li key={ticket.ticket_id}>
            {[
              phoneText(ticket.callback_phone),
              REASON_TEXT[ticket.reason],
              ticket.resolved_at === null
                ? 'erledigt'
                : resolvedText(ticket.resolved_at, nowMs, timezone),
            ].join(' · ')}
          </li>
        ))}
      </ul>
    </details>
  );
}

// Ansage-Region der Hülle für Rückrufe: steht immer im Baum. Liegt ein Blatt offen oder ist eine andere Ansicht zu
// sehen (`silent`), hörte sie niemand; die jüngste Ansage wartet dann und kommt danach einmal.
export function CallbackSaidRegion({
  said,
  silent,
}: {
  readonly said: CallbackSaid | null;
  readonly silent: boolean;
}) {
  const [heard, setHeard] = useState<CallbackSaid | null>(null);
  if (!silent && said !== heard) setHeard(said);
  return (
    <p className="visually-hidden" role="status">
      {heard === null ? null : <span key={heard.id}>{heard.text}</span>}
    </p>
  );
}
