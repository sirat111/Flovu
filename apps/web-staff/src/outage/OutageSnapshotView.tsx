import { Fragment, useId, useState, type ReactNode, type RefObject } from 'react';
import type { OutageOrder, OutagePosition, OutageSnapshot } from '@fluvo/schemas';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import {
  BACK_SAID,
  COMMANDS_BLOCKED_ID,
  COMMANDS_BLOCKED_REST,
  COMMANDS_BLOCKED_SHORT,
  outageNoticeOf,
  outageTitle,
  PAPER_STEP,
} from '../connectivity/outage-notice';
import { AiIcon, Brand, NoteIcon, OfflineIcon, OrderTypeIcon } from '../icons';
import { ADVANCE_ACTION } from '../orders/end-actions';
import {
  formatBusinessDay,
  formatCents,
  formatClock,
  formatListAddress,
  ORDER_TYPE_LABEL,
} from '../orders/format';
import { shownVariantName } from '../new-order/line-choices';
import { IncludedMark, withComboGroups } from '../orders/combo-lines';
import { ManualTotalMark } from '../orders/ManualTotalMark';
import { needsAcknowledgement } from '../orders/needs-ack';
import { ListNotes } from '../orders/OverviewNotes';

// Der Stand für den Internetausfall, nach einem Neustart ohne Netz (ADR 0013, Q10): die laufenden Bestellungen
// mit ihren Gerichten, nur zum Lesen. Aufbau wie die Übersicht (Prototyp annahme-uebersicht), mit drei benannten
// Abweichungen: keine Jetzt-Leiste und kein Detailblatt, denn es gibt nichts zu tun und die Gerichte stehen schon
// in der Zeile; kein Name; das Logo führt nirgends hin, denn ohne Netz gibt es keine Wahl. Hier ist niemand
// angemeldet, und so steht es auch da: keine Person, kein Personenwechsel, keine Sitzung. Die Knöpfe sind wie in
// der Übersicht bei Ausfall gesperrt und sagen beim Tipp den Grund. Beträge und Merkmale kommen wörtlich aus dem
// Stand; das Tablet rechnet nichts.

const BLOCKED_SAID = `${COMMANDS_BLOCKED_SHORT}${COMMANDS_BLOCKED_REST}`;

interface NoteText {
  readonly title: string;
  readonly tone: string;
}

function noteTextOf(connection: ConnectionStatus, checkFailed: boolean): NoteText {
  if (connection === 'offline' || connection === 'degraded') {
    return { title: outageTitle(connection), tone: 'note--error' };
  }
  if (connection === 'checking') {
    return { title: outageNoticeOf(connection)?.title ?? '', tone: 'note--info' };
  }
  return checkFailed
    ? { title: 'Anmeldung ließ sich nicht prüfen.', tone: 'note--warning' }
    : { title: `${BACK_SAID} Anmeldung wird geprüft.`, tone: 'note--info' };
}

function OutageNotice({
  connection,
  checkFailed,
  shownAt,
  onRetry,
}: {
  readonly connection: ConnectionStatus;
  readonly checkFailed: boolean;
  readonly shownAt: string;
  readonly onRetry: () => void;
}) {
  const titleId = useId();
  const textId = useId();
  const stepsId = useId();
  const { title, tone } = noteTextOf(connection, checkFailed);
  return (
    <div className="notes">
      <div
        className={`note ${tone}`}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={`${textId} ${stepsId}`}
      >
        <OfflineIcon />
        <div>
          <b id={titleId}>{title}</b>
          <span id={textId}>
            {`Nur zum Lesen: Stand von ${shownAt}. Was seitdem passiert ist, fehlt hier.`}
          </span>
          <ol id={stepsId} className="offline__steps">
            <li>{PAPER_STEP}</li>
            <li>
              {/* Grund der gesperrten Knöpfe in den Zeilen: sie zeigen hierher. */}
              <span id={COMMANDS_BLOCKED_ID}>{COMMANDS_BLOCKED_SHORT}</span>
              {COMMANDS_BLOCKED_REST}
            </li>
          </ol>
        </div>
        {connection === 'online' && checkFailed ? (
          <div className="note__acts">
            <button type="button" className="btn" onClick={onRetry}>
              Erneut versuchen
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// Beläge als Namen; ein inklusiver Belag einer Kombi mit Kennzeichen. Jeder inklusive Name gilt für genau ein Extra,
// falls derselbe Belag auch bezahlt dabei ist.
function ExtrasText({ position }: { readonly position: OutagePosition }) {
  const included = [...position.included_extras];
  return (
    <small>
      {position.extras.map((name, index) => {
        const at = included.indexOf(name);
        if (at >= 0) included.splice(at, 1);
        return (
          <Fragment key={index}>
            {index > 0 ? ', ' : null}
            {name}
            {at >= 0 ? <IncludedMark /> : null}
          </Fragment>
        );
      })}
    </small>
  );
}

function Dish({ position }: { readonly position: OutagePosition }) {
  return (
    <>
      <span>{`${position.quantity}×`}</span>
      <span>
        {[
          position.item_number === null
            ? position.item_name
            : `${position.item_number} ${position.item_name}`,
          shownVariantName(position.variant_name),
          // Die Pflicht-Auswahl nur mit ihrem Namen (ADR 0055).
          ...position.choices,
        ]
          .filter((part) => part !== null)
          .join(', ')}
        {/* Nur der Name, wie im Stand: Beträge je Position trägt er nicht (ADR 0051). */}
        {position.offer_name !== null ? <small>{`Angebot ${position.offer_name}`}</small> : null}
        {position.removals.length > 0 ? (
          <small>{position.removals.map((name) => `− ${name}`).join(', ')}</small>
        ) : null}
        {position.extras.length > 0 ? <ExtrasText position={position} /> : null}
        {position.note !== null ? <small className="itemnote">Notiz: {position.note}</small> : null}
      </span>
    </>
  );
}

// Gerichte und Notizen wie im Detailblatt: die Positionsnotiz unter dem Gericht, die Bestellnotiz darunter. Eine Kombi
// nur mit ihrem Namen, ihre Teile darunter (ADR 0065, Nachtrag 2026-11-19); den Kombipreis trägt der Stand nicht.
function Dishes({ order }: { readonly order: OutageOrder }) {
  const entries = withComboGroups(
    order.positions,
    order.combo_groups,
    (group) => group.position_nos,
  );
  return (
    <div className="row__dishes">
      {/* `role="list"`: Safari mit VoiceOver lässt eine Liste mit `list-style: none` sonst als Liste
          fallen; das Tablet der Annahme kann ein iPad sein. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe Kommentar oben (Safari/VoiceOver) */}
      <ul role="list" aria-label="Gerichte">
        {entries.map((entry) =>
          entry.kind === 'combo' ? (
            <li key={`combo-${entry.group.group_no}`} className="dishes__combo">
              <b>
                <span className="lines__comboword">Kombi</span> {entry.group.name}
              </b>
              {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari mit VoiceOver lässt Listen mit list-style: none sonst fallen */}
              <ul role="list" aria-label={`Teile der Kombi ${entry.group.name}`}>
                {entry.parts.map((position) => (
                  <li key={position.position_no}>
                    <Dish position={position} />
                  </li>
                ))}
              </ul>
            </li>
          ) : (
            <li key={entry.position.position_no}>
              <Dish position={entry.position} />
            </li>
          ),
        )}
      </ul>
      {order.note !== null ? <p className="ordernote">Notiz: {order.note}</p> : null}
    </div>
  );
}

function ReadOnlyRow({
  order,
  timezone,
  businessDate,
  onBlockedTap,
}: {
  readonly order: OutageOrder;
  readonly timezone: string;
  readonly businessDate: string;
  readonly onBlockedTap: () => void;
}) {
  const unacknowledged = needsAcknowledgement(order);
  const typeWord = ORDER_TYPE_LABEL[order.order_type];
  // ISO-Daten lassen sich als Zeichenkette vergleichen.
  const fromEarlierDay = order.business_date < businessDate;
  return (
    <li className={unacknowledged ? 'row row--ack row--stand' : 'row row--stand'}>
      <span className="row__no">{order.order_number}</span>
      <span className="row__who">
        {order.delivery_address === null ? typeWord : formatListAddress(order.delivery_address)}
      </span>
      <span className="row__sum">
        {formatCents(order.total_cents)}
        {order.manual_total ? <ManualTotalMark /> : null}
      </span>
      <span className="row__sub">
        {`Eingang ${formatClock(order.received_at, timezone)}`}
        {fromEarlierDay ? <span className="is-info"> · Vortag</span> : null}
        {order.delivery_address_pending ? (
          <>
            {' · '}
            <span className="warn-note">Adresse nachtragen</span>
          </>
        ) : null}
      </span>
      <span className="row__act">
        <button
          type="button"
          className={unacknowledged ? 'btn btn--attention' : 'btn btn--primary'}
          aria-disabled="true"
          aria-describedby={COMMANDS_BLOCKED_ID}
          onClick={onBlockedTap}
        >
          {unacknowledged ? 'Quittieren' : ADVANCE_ACTION[order.order_type].label}
          <span className="visually-hidden">, Bestellung {order.order_number}</span>
        </button>
      </span>
      <Dishes order={order} />
    </li>
  );
}

function ReadOnlyLane({
  className,
  icon,
  title,
  emptyText,
  orders,
  timezone,
  businessDate,
  onBlockedTap,
}: {
  readonly className: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly emptyText: string;
  readonly orders: readonly OutageOrder[];
  readonly timezone: string;
  readonly businessDate: string;
  readonly onBlockedTap: () => void;
}) {
  const headingId = useId();
  return (
    <section className={`lane ${className}`} aria-labelledby={headingId}>
      <div className="lane__head">
        {icon}
        <h2 id={headingId}>{title}</h2>
        <span className="lane__count">
          {orders.length}
          <span className="visually-hidden">
            {orders.length === 1 ? ' Bestellung' : ' Bestellungen'}
          </span>
        </span>
      </div>
      {orders.length > 0 ? (
        <ul className="rows">
          {orders.map((order) => (
            <ReadOnlyRow
              key={order.id}
              order={order}
              timezone={timezone}
              businessDate={businessDate}
              onBlockedTap={onBlockedTap}
            />
          ))}
        </ul>
      ) : (
        <p className="lane__empty">{emptyText}</p>
      )}
    </section>
  );
}

export function OutageSnapshotView({
  snapshot,
  connection,
  checkFailed,
  headingRef,
  onRetry,
}: {
  readonly snapshot: OutageSnapshot;
  readonly connection: ConnectionStatus;
  // Die Verbindung steht, aber die Sitzungsprüfung ist gescheitert.
  readonly checkFailed: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onRetry: () => void;
}) {
  // Jeder Tipp ein neuer Textknoten, damit auch eine Wiederholung angesagt wird.
  const [blockedTaps, setBlockedTaps] = useState(0);
  const sayBlocked = () => setBlockedTaps((taps) => taps + 1);
  const { orders, timezone, business_date: businessDate } = snapshot;
  const shownAt = formatClock(snapshot.capturedAt, timezone);
  const toAcknowledge = orders.filter(needsAcknowledgement);
  const acknowledged = orders.filter((order) => !needsAcknowledgement(order));
  const lanes = { timezone, businessDate, onBlockedTap: sayBlocked };
  return (
    <div className="app-shell">
      <header className="top">
        <Brand />
        <p className="top__meta">
          <b>{`Stand von ${shownAt}`}</b> · {formatBusinessDay(businessDate)}
        </p>
        {isOffline(connection) ? (
          <div className="top__right">
            <span className="top__status">
              <OfflineIcon />
              {connection === 'degraded' ? 'Störung' : 'Offline'}
            </span>
          </div>
        ) : null}
      </header>
      <main className="overview">
        <h1 ref={headingRef} tabIndex={-1} className="visually-hidden">
          Offene Bestellungen, nur zum Lesen
        </h1>
        <OutageNotice
          connection={connection}
          checkFailed={checkFailed}
          shownAt={shownAt}
          onRetry={onRetry}
        />
        <ListNotes truncated={snapshot.truncated} incompleteCount={snapshot.incomplete.length} />
        {/* Nur nicht anzeigbare Bestellungen: Dann war doch eine offen; statt „keine offen“ stehen die Spalten leer
            unter dem Hinweis oben. */}
        {orders.length === 0 && snapshot.incomplete.length === 0 ? (
          <section className="overview__state" aria-labelledby="outage-empty-title">
            <NoteIcon />
            <h2 id="outage-empty-title">Beim letzten Stand war keine Bestellung offen.</h2>
          </section>
        ) : (
          <div className="lanes">
            <ReadOnlyLane
              {...lanes}
              className="lane--ack"
              icon={<AiIcon />}
              title="Quittieren"
              emptyText="Nichts zu quittieren."
              orders={toAcknowledge}
            />
            <ReadOnlyLane
              {...lanes}
              className="lane--counter"
              icon={<OrderTypeIcon type="pickup" />}
              title="Abholung und Mitnehmen"
              emptyText="Niemand wartet am Tresen."
              orders={acknowledged.filter((order) => order.order_type !== 'delivery')}
            />
            <ReadOnlyLane
              {...lanes}
              className="lane--deliver"
              icon={<OrderTypeIcon type="delivery" />}
              title="Lieferungen"
              emptyText="Keine Lieferung offen."
              orders={acknowledged.filter((order) => order.order_type === 'delivery')}
            />
          </div>
        )}
        <p className="visually-hidden" role="status" aria-label="Grund">
          {blockedTaps === 0 ? null : <span key={blockedTaps}>{BLOCKED_SAID}</span>}
        </p>
      </main>
    </div>
  );
}
