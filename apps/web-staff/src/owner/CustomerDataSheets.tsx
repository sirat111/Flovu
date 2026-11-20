import { useId, useState } from 'react';
import type { EraseOutcome } from '../api/owner-customer-data';
import { AlertIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import type { Found } from './CustomerDataPanels';
import { SheetButton, SheetFrame, type StaffSheetCommon } from './StaffSheets';

// Bestätigungsblätter der Seite „Kundendaten“ (Prototyp inhaber-kundendaten): Erst wird gegengelesen, was gelöscht
// wird (Rufnummer bzw. Bestellnummer und die Zahl der Treffer), dann gelöscht. Ob es geklappt hat, sagt der Server; das
// Blatt nennt eine Ablehnung, schließt die Seite es nach einem Erfolg. Kein Wert aus der Eingabe in einer Meldung.

const CLOSE_KEY = 'sheet-close';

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
  const [error, setError] = useState<string | null>(null);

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
      error={error}
      describedBy={checkId}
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
      <div className="sheet__group">
        <h3>Wird gelöscht</h3>
        <ul className="consequences">
          {erased.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div className="sheet__group">
        <h3>Bleibt</h3>
        <ul className="consequences">
          {stays.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div className="note note--warning">
        <AlertIcon />
        <div>
          <b>Lässt sich nicht rückgängig machen.</b>
        </div>
      </div>
    </SheetFrame>
  );
}

// „Alles löschen“ je Rufnummer oder die Kundendaten einer Bestellung.
export function EraseAllSheet({
  byPhone,
  withEntry,
  orders,
  check,
  common,
  onConfirm,
}: {
  readonly byPhone: boolean;
  readonly withEntry: boolean;
  readonly orders: number;
  readonly check: EraseCheck;
  readonly common: StaffSheetCommon;
  readonly onConfirm: () => Promise<EraseOutcome | null>;
}) {
  const inOrders = byPhone
    ? `In ${orders} ${orders === 1 ? 'Bestellung' : 'Bestellungen'}`
    : 'In dieser Bestellung';
  return (
    <EraseSheet
      title={
        byPhone ? 'Alles zu dieser Rufnummer löschen?' : 'Kundendaten dieser Bestellung löschen?'
      }
      check={check}
      erased={[
        ...(byPhone && withEntry
          ? [
              'Der Kundeneintrag: Name, Rufnummer, Adresse. Bei Anrufen wird nichts mehr vorgeschlagen.',
            ]
          : []),
        `${inOrders}: Name, Rufnummer, Adresse und Notizen.`,
        'Auch aus den Sicherungen: Wird eine ältere zurückgespielt, wird erneut gelöscht.',
      ]}
      stays={[
        byPhone
          ? 'Die Belege: Datum, Gerichte, Beträge. Sie bleiben 10 Jahre und zeigen „Kundendaten gelöscht“.'
          : 'Der Beleg: Datum, Gerichte, Beträge. Er bleibt 10 Jahre und zeigt „Kundendaten gelöscht“.',
      ]}
      confirmLabel="Endgültig löschen"
      common={common}
      onConfirm={onConfirm}
    />
  );
}

// „Nur den Kundeneintrag löschen“: der Widerruf „bitte nicht mehr merken“.
export function EraseEntrySheet({
  orders,
  check,
  common,
  onConfirm,
}: {
  readonly orders: number;
  readonly check: EraseCheck;
  readonly common: StaffSheetCommon;
  readonly onConfirm: () => Promise<EraseOutcome | null>;
}) {
  return (
    <EraseSheet
      title="Nur den Kundeneintrag löschen?"
      check={check}
      erased={[
        'Der Kundeneintrag: Name, Rufnummer, Adresse. Bei Anrufen wird nichts mehr vorgeschlagen, „Adresse merken?“ fragt wieder neu.',
        'Im Protokoll steht der Widerruf, ohne Personendaten.',
      ]}
      stays={[
        `Die Kundendaten in ${orders} ${orders === 1 ? 'Bestellung' : 'Bestellungen'}, bis ihre Löschfrist abläuft. Soll alles weg: „Alles löschen“.`,
        'Die Belege.',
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
  const orders = found.report.orders.length;
  return kind === 'eraseAll' ? (
    <EraseAllSheet
      byPhone={found.byPhone}
      withEntry={found.report.customer !== null}
      orders={orders}
      check={check}
      common={common}
      onConfirm={onEraseAll}
    />
  ) : (
    <EraseEntrySheet orders={orders} check={check} common={common} onConfirm={onEraseEntry} />
  );
}
