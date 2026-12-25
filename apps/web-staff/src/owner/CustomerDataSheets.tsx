import { useId, useState } from 'react';
import type { CustomerDataCallbackTicket, CustomerDataReport } from '@fluvo/schemas';
import type { EraseOutcome } from '../api/owner-customer-data';
import { AlertIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import type { Found } from './CustomerDataPanels';
import { CALLBACKS_KEPT_TEXT, countText, ordersWithData, ticketsOf } from './customer-data-text';
import { SheetButton, SheetFrame, type StaffSheetCommon } from './StaffSheets';
import { useUnsavedGuard } from './use-unsaved-guard';

// Bestätigungsblätter der Seite „Kundendaten“ (Prototyp inhaber-kundendaten): Erst wird gegengelesen, was gelöscht
// wird (Rufnummer bzw. Bestellnummer und die Zahl der Treffer), dann gelöscht. Ob es geklappt hat, sagt der Server; das
// Blatt nennt eine Ablehnung, schließt die Seite es nach einem Erfolg. Kein Wert aus der Eingabe in einer Meldung.

const CLOSE_KEY = 'sheet-close';

// Sicherungen laufen nur ab (ADR 0062); nach einem Rückspielen holt das Löschregister die Löschung nach (ADR 0066
// Abschnitt 7). Ohne Zahl: Die Aufbewahrung ist eine Einstellung des Servers.
const BACKUPS_KEPT_TEXT =
  'Kopien in älteren Sicherungen, bis diese ablaufen. Wird eine zurückgespielt, wird erneut gelöscht.';

// Gegenlesen vor dem Löschen: wonach gesucht wurde und was gefunden ist.
export interface EraseCheck {
  readonly label: string;
  readonly value: string;
  readonly found: string;
}

function failureText(outcome: Exclude<EraseOutcome, { status: 'ok' }>): string {
  switch (outcome.status) {
    case 'order_open':
      return 'Eine Bestellung ist noch offen. Gelöscht wird erst, wenn sie abgeschlossen ist. Es wurde nichts gelöscht.';
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'invalid':
      return 'So lässt sich das nicht löschen.';
    case 'rate_limited':
      return `Gerade zu viele Anfragen. In ${outcome.retryAfterSeconds} Sekunden noch einmal.`;
    case 'not_found':
      return 'Dazu ist nichts mehr gespeichert.';
    case 'busy':
      return 'Gerade hat sich dazu etwas geändert. Es wurde nichts gelöscht. Bitte neu suchen und noch einmal löschen.';
    case 'session_expired':
    case 'unclear':
      return 'Keine sichere Antwort vom Server. Bitte neu suchen und prüfen, ob noch etwas gespeichert ist. Noch einmal löschen schadet nicht.';
  }
}

function EraseSheet({
  title,
  check,
  erased,
  stays,
  confirmLabel,
  common,
  onConfirm,
}: {
  readonly title: string;
  readonly check: EraseCheck;
  readonly erased: readonly string[];
  readonly stays: readonly string[];
  readonly confirmLabel: string;
  readonly common: StaffSheetCommon;
  readonly onConfirm: () => Promise<EraseOutcome | null>;
}) {
  const guard = useSheetTapGuard();
  const checkId = useId();
  const erasedId = useId();
  const staysId = useId();
  const finalId = useId();
  const [error, setError] = useState<string | null>(null);
  const unsaved = useUnsavedGuard({ dirty: false, onClose: common.onClose });

  const confirm = async () => {
    setError(null);
    const outcome = await onConfirm();
    if (outcome === null || outcome.status === 'ok' || outcome.status === 'session_expired') return;
    setError(failureText(outcome));
  };

  return (
    <SheetFrame
      title={title}
      initialFocus={CLOSE_KEY}
      common={common}
      guard={guard}
      unsaved={unsaved}
      error={error}
      // Nummer, Folgen und Warnung werden beim Öffnen zusammen vorgelesen.
      describedBy={`${checkId} ${erasedId} ${staysId} ${finalId}`}
      actions={
        <SheetButton
          label={confirmLabel}
          primary
          why={common.why}
          focusKey="confirm"
          guard={guard}
          onBlocked={common.onBlocked}
          onPress={() => void confirm()}
        />
      }
    >
      <div className="erase-check" id={checkId}>
        <span>{check.label}</span>
        <b>{check.value}</b>
        <span>{check.found}</span>
      </div>
      <div className="sheet__group" id={erasedId}>
        <h3>Wird gelöscht</h3>
        <ul className="consequences">
          {erased.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div className="sheet__group" id={staysId}>
        <h3>Bleibt</h3>
        <ul className="consequences">
          {stays.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div className="note note--warning" id={finalId}>
        <AlertIcon />
        <div>
          <b>Lässt sich nicht rückgängig machen.</b>
        </div>
      </div>
    </SheetFrame>
  );
}

// Ein offener Rückruf ist danach auch für die Annahme weg: Niemand ruft mehr zurück.
function ticketsErased(tickets: readonly CustomerDataCallbackTicket[]): string {
  const open = tickets.filter((ticket) => ticket.resolved_at === null).length;
  const line = `${countText(tickets.length, 'Rückruf', 'Rückrufe')} mit allen Angaben.`;
  if (open === 0) return line;
  return `${line} Noch offen: ${open}. Danach ${open === 1 ? 'steht er' : 'stehen sie'} nicht mehr unter „Zurückrufen“.`;
}

// „Alles löschen“ je Rufnummer oder die Kundendaten einer Bestellung.
export function EraseAllSheet({
  byPhone,
  report,
  check,
  common,
  onConfirm,
}: {
  readonly byPhone: boolean;
  readonly report: CustomerDataReport;
  readonly check: EraseCheck;
  readonly common: StaffSheetCommon;
  readonly onConfirm: () => Promise<EraseOutcome | null>;
}) {
  const orders = ordersWithData(report);
  const tickets = ticketsOf(report);
  const inOrders = byPhone
    ? `In ${countText(orders, 'Bestellung', 'Bestellungen')}`
    : 'In dieser Bestellung';
  return (
    <EraseSheet
      title={
        byPhone ? 'Alles zu dieser Rufnummer löschen?' : 'Kundendaten dieser Bestellung löschen?'
      }
      check={check}
      erased={[
        ...(byPhone && report.customer !== null
          ? [
              'Der Kundeneintrag: Name, Rufnummer, Adresse. Bei Anrufen wird nichts mehr vorgeschlagen.',
            ]
          : []),
        ...(orders === 0 ? [] : [`${inOrders}: Name, Rufnummer, Adresse und Notizen.`]),
        ...(tickets.length === 0 ? [] : [ticketsErased(tickets)]),
      ]}
      stays={[
        ...(orders === 0
          ? []
          : [
              byPhone
                ? 'Die Belege: Datum, Gerichte, Beträge. Sie bleiben 10 Jahre und zeigen „Kundendaten gelöscht“.'
                : 'Der Beleg: Datum, Gerichte, Beträge. Er bleibt 10 Jahre und zeigt „Kundendaten gelöscht“.',
            ]),
        BACKUPS_KEPT_TEXT,
      ]}
      confirmLabel="Endgültig löschen"
      common={common}
      onConfirm={onConfirm}
    />
  );
}

// „Nur den Kundeneintrag löschen“: der Widerruf „bitte nicht mehr merken“.
export function EraseEntrySheet({
  report,
  check,
  common,
  onConfirm,
}: {
  readonly report: CustomerDataReport;
  readonly check: EraseCheck;
  readonly common: StaffSheetCommon;
  readonly onConfirm: () => Promise<EraseOutcome | null>;
}) {
  const orders = ordersWithData(report);
  const tickets = ticketsOf(report).length;
  const kept = [
    ...(orders === 0
      ? []
      : [
          `Die Kundendaten in ${countText(orders, 'Bestellung', 'Bestellungen')}, bis ihre Löschfrist abläuft.`,
        ]),
    ...(tickets === 0
      ? []
      : [
          `Die Angaben in ${countText(tickets, 'Rückruf', 'Rückrufen')}, bis ${CALLBACKS_KEPT_TEXT}.`,
        ]),
  ];
  return (
    <EraseSheet
      title="Nur den Kundeneintrag löschen?"
      check={check}
      erased={[
        'Der Kundeneintrag: Name, Rufnummer, Adresse. Bei Anrufen wird nichts mehr vorgeschlagen, „Adresse merken?“ fragt wieder neu.',
        'flovu hält den Widerruf fest, ohne Personendaten.',
      ]}
      stays={[
        ...kept.map((line, index) =>
          index === kept.length - 1 ? `${line} Soll alles weg: „Alles löschen“.` : line,
        ),
        'Die Belege.',
        BACKUPS_KEPT_TEXT,
      ]}
      confirmLabel="Eintrag löschen"
      common={common}
      onConfirm={onConfirm}
    />
  );
}

// Das offene Blatt zur gefundenen Rufnummer oder Bestellung.
export function EraseSheets({
  kind,
  found,
  common,
  onEraseAll,
  onEraseEntry,
}: {
  readonly kind: 'eraseAll' | 'eraseEntry';
  readonly found: Found;
  readonly common: StaffSheetCommon;
  readonly onEraseAll: () => Promise<EraseOutcome | null>;
  readonly onEraseEntry: () => Promise<EraseOutcome | null>;
}) {
  const check: EraseCheck = {
    label: found.byPhone ? 'Rufnummer' : 'Bestellnummer',
    value: found.byPhone ? found.label : (found.firstOrder?.order_number ?? ''),
    found: found.summary,
  };
  return kind === 'eraseAll' ? (
    <EraseAllSheet
      byPhone={found.byPhone}
      report={found.report}
      check={check}
      common={common}
      onConfirm={onEraseAll}
    />
  ) : (
    <EraseEntrySheet report={found.report} check={check} common={common} onConfirm={onEraseEntry} />
  );
}
