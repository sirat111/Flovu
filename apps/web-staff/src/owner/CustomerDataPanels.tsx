import type { ReactNode } from 'react';
import type {
  CustomerDataEntry,
  CustomerDataLookupBody,
  CustomerDataOrder,
  CustomerDataReport,
} from '@fluvo/schemas';
import type { ConnectionStatus } from '../connectivity/connectivity';
import {
  AlertIcon,
  ClockIcon,
  DownloadIcon,
  InfoIcon,
  OfflineIcon,
  SearchIcon,
  TickIcon,
} from '../icons';
import { ORDER_TYPE_LABEL } from '../orders/format';
import { countText, entryAddress, formatDay, localTime, orderAddress } from './customer-data-text';
import { RESULT_KEY, TERM_KEY, type Mode, type Result } from './use-customer-search';

// Teilstücke der Seite „Kundendaten“ (Prototyp inhaber-kundendaten): Hinweise, Suche, Ergebnis und Löschen. Sie zeigen
// nur, was der Server geliefert hat, und melden jeden Tipp nach oben.

export const SEARCH_KEY = 'q-go';
export const ERASE_ALL_KEY = 'erase-all';
export const ERASE_ENTRY_KEY = 'erase-entry';
const PHONE_MAX = 30;
const ORDER_NUMBER_MAX = 10;

// Knopf, der gesperrt antippbar bleibt und den Grund sagt (nie stumm deaktiviert).
export function PageButton({
  label,
  srLabel,
  why,
  icon,
  focus,
  primary = false,
  popup = false,
  onBlocked,
  onPress,
}: {
  readonly label: string;
  readonly srLabel?: string;
  readonly why: string | null;
  readonly icon?: ReactNode;
  readonly focus?: string;
  readonly primary?: boolean;
  readonly popup?: boolean;
  readonly onBlocked: (why: string) => void;
  readonly onPress: () => void;
}) {
  return (
    <button
      type="button"
      className={primary ? 'btn btn--primary' : 'btn'}
      data-focus-key={focus}
      aria-haspopup={popup ? 'dialog' : undefined}
      aria-disabled={why === null ? undefined : true}
      onClick={() => {
        if (why !== null) {
          onBlocked(why);
          return;
        }
        onPress();
      }}
    >
      {icon}
      {label}
      {srLabel === undefined ? null : <span className="visually-hidden">: {srLabel}</span>}
      {why === null ? null : <span className="visually-hidden">. Gesperrt. {why}</span>}
    </button>
  );
}

function Fact({ label, value }: { readonly label: string; readonly value: string | null }) {
  if (value === null || value === '') return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

function ResultHeading({ id, text }: { readonly id: string; readonly text: string }) {
  return (
    <h2 id={id} className="result__title" tabIndex={-1} data-focus-key={RESULT_KEY}>
      {text}
    </h2>
  );
}

// Was gefunden ist, fertig für Anzeige und Gegenlesen.
export interface Found {
  readonly lookup: CustomerDataLookupBody;
  readonly report: CustomerDataReport;
  readonly byPhone: boolean;
  // Wonach gefunden: die gespeicherte Rufnummer bzw. „Bestellung 415“.
  readonly label: string;
  readonly firstOrder: CustomerDataOrder | undefined;
  // „1 Kundeneintrag · 2 Bestellungen“ bzw. „Lieferung vom Fr 16.10.2026“.
  readonly summary: string;
}

export function foundOf(
  lookup: CustomerDataLookupBody,
  report: CustomerDataReport,
  timezone: string,
): Found {
  const firstOrder = report.orders[0];
  if (lookup.by === 'order_number') {
    return {
      lookup,
      report,
      byPhone: false,
      label: `Bestellung ${firstOrder?.order_number ?? lookup.order_number}`,
      firstOrder,
      summary:
        firstOrder === undefined
          ? ''
          : `${ORDER_TYPE_LABEL[firstOrder.order_type]} vom ${formatDay(firstOrder.created_at, timezone)}`,
    };
  }
  return {
    lookup,
    report,
    byPhone: true,
    label: report.customer?.phone_display ?? firstOrder?.contact_phone ?? lookup.phone,
    firstOrder,
    summary: `${report.customer === null ? 'Kein Kundeneintrag' : '1 Kundeneintrag'} · ${countText(report.orders.length, 'Bestellung', 'Bestellungen')}`,
  };
}

export function PageNotes({
  connection,
  result,
  searchWhy,
  onRetry,
  onBlocked,
}: {
  readonly connection: ConnectionStatus;
  readonly result: Result;
  readonly searchWhy: string | null;
  readonly onRetry: (lookup: CustomerDataLookupBody) => void;
  readonly onBlocked: (why: string) => void;
}) {
  return (
    <>
      {connection === 'offline' || connection === 'degraded' ? (
        <div className="note note--error" role="status">
          <OfflineIcon />
          <div>
            <b>{connection === 'offline' ? 'Keine Verbindung' : 'Server gestört'}</b>
            <span>Suchen und Löschen gehen erst wieder mit Verbindung.</span>
          </div>
        </div>
      ) : null}
      {result.kind === 'throttled' ? (
        <div className="note note--warning" role="status">
          <ClockIcon />
          <div>
            <b>Zu viele Suchen, kurz warten</b>
            <span>
              In {result.seconds} Sekunden geht es wieder. So lässt sich der Kundenbestand nicht
              Nummer für Nummer abfragen.
            </span>
          </div>
        </div>
      ) : null}
      {result.kind === 'failed' ? (
        <div className="note note--error" role="alert">
          <AlertIcon />
          <div>
            <b>Suche hat nicht geklappt</b>
            <span>Es wurde nichts angezeigt und nichts gelöscht. Bitte noch einmal suchen.</span>
          </div>
          <div className="note__acts">
            <PageButton
              label="Erneut suchen"
              why={searchWhy}
              onBlocked={onBlocked}
              onPress={() => onRetry(result.lookup)}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}

export function SearchPanel({
  headingId,
  termId,
  mode,
  term,
  termProblem,
  loading,
  searchWhy,
  onMode,
  onTerm,
  onSearch,
  onBlocked,
}: {
  readonly headingId: string;
  readonly termId: string;
  readonly mode: Mode;
  readonly term: string;
  readonly termProblem: string | null;
  readonly loading: boolean;
  readonly searchWhy: string | null;
  readonly onMode: (mode: Mode) => void;
  readonly onTerm: (value: string) => void;
  readonly onSearch: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const phone = mode === 'phone';
  const modes = [
    ['phone', 'Rufnummer'],
    ['order_number', 'Bestellnummer'],
  ] as const;
  return (
    <section className="panel" aria-labelledby={headingId}>
      <div className="panel__head">
        <h2 id={headingId}>Suchen</h2>
      </div>
      <p className="panel__hint">
        Wenn ein Kunde fragt, was gespeichert ist, oder um Löschung bittet. Gesucht wird in allen
        Bestellungen, nicht nur heute.
      </p>
      <div className="chips" role="group" aria-label="Suchen nach">
        {modes.map(([id, text]) => (
          <button
            key={id}
            type="button"
            className="btn"
            aria-pressed={mode === id}
            onClick={() => onMode(id)}
          >
            {mode === id ? <TickIcon /> : null}
            {text}
          </button>
        ))}
      </div>
      <div className="search">
        <div className="field">
          <label className="field__label" htmlFor={termId}>
            {phone ? 'Rufnummer' : 'Bestellnummer'}
          </label>
          <input
            className="field__input"
            id={termId}
            data-focus-key={TERM_KEY}
            type={phone ? 'tel' : 'text'}
            inputMode={phone ? 'tel' : 'numeric'}
            autoComplete="off"
            enterKeyHint="search"
            maxLength={phone ? PHONE_MAX : ORDER_NUMBER_MAX}
            value={term}
            aria-invalid={termProblem === null ? undefined : true}
            aria-describedby={`${termId}-hint${termProblem === null ? '' : ` ${termId}-err`}`}
            onChange={(event) => onTerm(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              onSearch();
            }}
          />
          <p className="field__hint" id={`${termId}-hint`}>
            {phone
              ? 'Die ganze Nummer, mit oder ohne Vorwahl.'
              : 'Steht auf dem Bon, zum Beispiel 0405. Für Bestellungen ohne Rufnummer.'}
          </p>
          {termProblem === null ? null : (
            <p className="field__error" id={`${termId}-err`}>
              {termProblem}
            </p>
          )}
        </div>
        <PageButton
          label={loading ? 'Sucht …' : 'Suchen'}
          icon={<SearchIcon />}
          primary
          why={searchWhy}
          focus={SEARCH_KEY}
          onBlocked={onBlocked}
          onPress={onSearch}
        />
      </div>
      <p className="panel__hint">
        Die Suche steht nicht in der Adresszeile und wird nirgends gespeichert.
      </p>
    </section>
  );
}

export function LoadingPanel({ headingId }: { readonly headingId: string }) {
  return (
    <section className="panel" aria-labelledby={headingId} aria-busy="true">
      <ResultHeading id={headingId} text="Sucht in allen Bestellungen …" />
      <p className="panel__hint">Das dauert einen Moment.</p>
    </section>
  );
}

export function ErasedPanel({
  headingId,
  result,
  onNewSearch,
  onBlocked,
}: {
  readonly headingId: string;
  readonly result: Extract<Result, { kind: 'erased' }>;
  readonly onNewSearch: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  return (
    <section className="panel" aria-labelledby={headingId}>
      <ResultHeading
        id={headingId}
        text={result.byPhone ? 'Kundendaten gelöscht' : 'Kundendaten der Bestellung gelöscht'}
      />
      <ul className="consequences">
        {result.customerEntries > 0 ? (
          <li>Der Kundeneintrag ist gelöscht. Bei Anrufen wird nichts mehr vorgeschlagen.</li>
        ) : null}
        {result.orders > 0 ? (
          <li>
            In {countText(result.orders, 'Bestellung', 'Bestellungen')} sind Name, Rufnummer,
            Adresse und Notizen gelöscht.
          </li>
        ) : null}
        <li>Die Belege bleiben und zeigen „Kundendaten gelöscht“.</li>
        <li>
          Im Protokoll steht die Löschung ohne Personendaten. Wird eine ältere Sicherung
          zurückgespielt, wird erneut gelöscht.
        </li>
      </ul>
      <div>
        <PageButton
          label="Neue Suche"
          icon={<SearchIcon />}
          why={null}
          onBlocked={onBlocked}
          onPress={onNewSearch}
        />
      </div>
    </section>
  );
}

export function NothingPanel({
  headingId,
  byPhone,
  onToOrderNumber,
  onBlocked,
}: {
  readonly headingId: string;
  readonly byPhone: boolean;
  readonly onToOrderNumber: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  return (
    <section className="panel" aria-labelledby={headingId}>
      <ResultHeading id={headingId} text="Nichts gespeichert" />
      <p>
        {byPhone
          ? 'Zu dieser Rufnummer gibt es keinen Kundeneintrag und keine Bestellung mit Kundendaten.'
          : 'Zu dieser Bestellnummer sind keine Kundendaten gespeichert.'}
      </p>
      {byPhone ? (
        <>
          <p className="panel__hint">
            Hat der Kunde ohne Rufnummer bestellt, über die Bestellnummer suchen.
          </p>
          <div>
            <PageButton
              label="Nach Bestellnummer suchen"
              why={null}
              onBlocked={onBlocked}
              onPress={onToOrderNumber}
            />
          </div>
        </>
      ) : null}
    </section>
  );
}

function CustomerRecord({
  entry,
  timezone,
}: {
  readonly entry: CustomerDataEntry | null;
  readonly timezone: string;
}) {
  return (
    <div className="record">
      <h3>Kundeneintrag</h3>
      {entry === null ? (
        <p className="record__meta">
          Kein Kundeneintrag gespeichert. „Adresse merken?“ wurde nicht mit Ja beantwortet, oder der
          Eintrag ist gelöscht.
        </p>
      ) : (
        <dl className="facts">
          <Fact label="Name" value={entry.name} />
          <Fact label="Rufnummer" value={entry.phone_display} />
          <Fact label="Adresse" value={entryAddress(entry)} />
          <Fact
            label="Gemerkt seit"
            value={`${formatDay(entry.created_at, timezone)} · „Adresse merken?“ mit Ja`}
          />
          <Fact
            label="Letzte Bestellung"
            value={entry.last_order_at === null ? null : formatDay(entry.last_order_at, timezone)}
          />
        </dl>
      )}
    </div>
  );
}

function OrderRecord({
  order,
  timezone,
}: {
  readonly order: CustomerDataOrder;
  readonly timezone: string;
}) {
  return (
    <li className="record">
      <h4>
        Bestellung {order.order_number}{' '}
        <span className="record__meta">
          · {formatDay(order.created_at, timezone)}, {localTime(order.created_at, timezone)} ·{' '}
          {ORDER_TYPE_LABEL[order.order_type]}
        </span>
      </h4>
      <dl className="facts">
        <Fact label="Name" value={order.contact_name} />
        <Fact label="Rufnummer" value={order.contact_phone} />
        <Fact label="Adresse" value={orderAddress(order)} />
        <Fact label="Notiz" value={order.note} />
        <Fact label="Grund des Abbruchs" value={order.end_reason_note} />
        <Fact label="Notizen zu Positionen" value={order.position_notes.join(' · ')} />
      </dl>
    </li>
  );
}

export function ReportPanel({
  headingId,
  found,
  timezone,
  searchWhy,
  onDownload,
  onShowPhone,
  onBlocked,
}: {
  readonly headingId: string;
  readonly found: Found;
  readonly timezone: string;
  readonly searchWhy: string | null;
  readonly onDownload: () => void;
  readonly onShowPhone: (phone: string) => void;
  readonly onBlocked: (why: string) => void;
}) {
  const { report, byPhone, firstOrder } = found;
  const phoneOfOrder = byPhone ? null : (firstOrder?.contact_phone ?? null);
  return (
    <section className="panel" aria-labelledby={headingId}>
      <div className="panel__head">
        <ResultHeading id={headingId} text={`Gespeichert zu ${found.label}`} />
        <PageButton
          label="Als Datei herunterladen"
          srLabel="Auskunft als JSON-Datei"
          icon={<DownloadIcon />}
          why={null}
          focus="download"
          onBlocked={onBlocked}
          onPress={onDownload}
        />
      </div>
      <p className="panel__hint">{byPhone ? `${found.summary} mit Kundendaten` : found.summary}</p>
      {byPhone ? <CustomerRecord entry={report.customer} timezone={timezone} /> : null}
      <h3 className="form__title">
        {byPhone ? 'Bestellungen mit Kundendaten' : 'Kundendaten der Bestellung'}
      </h3>
      {report.orders.length === 0 ? (
        <p className="panel__hint">Keine Bestellung mit Kundendaten.</p>
      ) : (
        <ul className="records">
          {report.orders.map((order) => (
            <OrderRecord key={order.order_id} order={order} timezone={timezone} />
          ))}
        </ul>
      )}
      {phoneOfOrder === null ? null : (
        <div>
          <PageButton
            label="Alles zu dieser Rufnummer zeigen"
            why={searchWhy}
            onBlocked={onBlocked}
            onPress={() => onShowPhone(phoneOfOrder)}
          />
        </div>
      )}
      <div className="note note--info">
        <InfoIcon />
        <div>
          <b>Belege bleiben 10 Jahre</b>
          <span>
            Datum, Gerichte und Beträge jeder Bestellung sind Buchungsbelege und müssen aufbewahrt
            werden. Sie sind nicht Teil der Löschung und tragen danach keinen Namen, keine Rufnummer
            und keine Adresse mehr.
          </span>
        </div>
      </div>
    </section>
  );
}

// Zwei Wege je Rufnummer (Widerruf und Löschung auf Anfrage), einer je Bestellung (Entscheidung vom 2026-11-19).
export function ErasePanel({
  headingId,
  found,
  why,
  onEraseEntry,
  onEraseAll,
  onBlocked,
}: {
  readonly headingId: string;
  readonly found: Found;
  readonly why: string | null;
  readonly onEraseEntry: () => void;
  readonly onEraseAll: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const { report, byPhone, firstOrder } = found;
  const entry = report.customer;
  return (
    <section className="panel erase" aria-labelledby={headingId}>
      <div className="panel__head">
        <h2 id={headingId}>Löschen</h2>
      </div>
      <ul className="setrows">
        {byPhone && entry !== null ? (
          <li className="setrow">
            <div className="setrow__main">
              <b>Nur den Kundeneintrag löschen</b>
              <span>
                Wenn der Kunde sagt: „Bitte nicht mehr merken“. Name und Adresse werden bei Anrufen
                nicht mehr vorgeschlagen. Die Bestellungen behalten ihre Kundendaten bis zu ihrer
                Frist.
              </span>
            </div>
            <div className="setrow__acts">
              <PageButton
                label="Eintrag löschen"
                why={why}
                focus={ERASE_ENTRY_KEY}
                popup
                onBlocked={onBlocked}
                onPress={onEraseEntry}
              />
            </div>
          </li>
        ) : null}
        <li className="setrow">
          <div className="setrow__main">
            {byPhone ? (
              <>
                <b>Alles zu dieser Rufnummer löschen</b>
                <span>
                  Wenn der Kunde um Löschung bittet.{' '}
                  {entry === null ? 'Die' : 'Kundeneintrag und die'} Kundendaten in{' '}
                  {countText(report.orders.length, 'Bestellung', 'Bestellungen')}.
                </span>
              </>
            ) : (
              <>
                <b>Kundendaten dieser Bestellung löschen</b>
                <span>
                  Name, Rufnummer, Adresse und Notizen nur dieser Bestellung. Ein Kundeneintrag
                  bleibt; dafür nach Rufnummer suchen.
                </span>
              </>
            )}
          </div>
          <div className="setrow__acts">
            <PageButton
              label={byPhone ? 'Alles löschen' : 'Löschen'}
              {...(byPhone || firstOrder === undefined
                ? {}
                : { srLabel: `Kundendaten der Bestellung ${firstOrder.order_number}` })}
              why={why}
              focus={ERASE_ALL_KEY}
              popup
              onBlocked={onBlocked}
              onPress={onEraseAll}
            />
          </div>
        </li>
      </ul>
    </section>
  );
}

// Was unter der Suche steht: Laden, Ergebnis mit Löschen, „nichts gespeichert“ oder die erfolgte Löschung.
export function ResultArea({
  ids,
  result,
  found,
  timezone,
  searchWhy,
  eraseWhy,
  onDownload,
  onShowPhone,
  onToOrderNumber,
  onNewSearch,
  onEraseEntry,
  onEraseAll,
  onBlocked,
}: {
  readonly ids: string;
  readonly result: Result;
  readonly found: Found | null;
  readonly timezone: string;
  readonly searchWhy: string | null;
  readonly eraseWhy: string | null;
  readonly onDownload: () => void;
  readonly onShowPhone: (phone: string) => void;
  readonly onToOrderNumber: () => void;
  readonly onNewSearch: () => void;
  readonly onEraseEntry: () => void;
  readonly onEraseAll: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const headingId = `${ids}-result`;
  if (result.kind === 'loading') return <LoadingPanel headingId={headingId} />;
  if (result.kind === 'erased') {
    return (
      <ErasedPanel
        headingId={headingId}
        result={result}
        onNewSearch={onNewSearch}
        onBlocked={onBlocked}
      />
    );
  }
  if (found === null) return null;
  if (found.report.customer === null && found.report.orders.length === 0) {
    return (
      <NothingPanel
        headingId={headingId}
        byPhone={found.byPhone}
        onToOrderNumber={onToOrderNumber}
        onBlocked={onBlocked}
      />
    );
  }
  return (
    <>
      <ReportPanel
        headingId={headingId}
        found={found}
        timezone={timezone}
        searchWhy={searchWhy}
        onDownload={onDownload}
        onShowPhone={onShowPhone}
        onBlocked={onBlocked}
      />
      <ErasePanel
        headingId={`${ids}-erase`}
        found={found}
        why={eraseWhy}
        onEraseEntry={onEraseEntry}
        onEraseAll={onEraseAll}
        onBlocked={onBlocked}
      />
    </>
  );
}
