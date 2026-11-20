import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { OwnerCustomerDataApi } from '../api/owner-customer-data';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { BackIcon } from '../icons';
import { withoutReload } from '../link-click';
import { Toast } from '../orders/Toast';
import { useWorkHold } from '../pwa/work-holds';
import { pathForOwnerView } from '../view-url';
import {
  ERASE_ALL_KEY,
  ERASE_ENTRY_KEY,
  foundOf,
  PageNotes,
  ResultArea,
  SearchPanel,
} from './CustomerDataPanels';
import { EraseSheets } from './CustomerDataSheets';
import { exportFileName, exportText, saveFileInBrowser } from './customer-data-text';
import type { StaffSheetCommon } from './StaffSheets';
import { useCustomerErase } from './use-customer-erase';
import { useCustomerSearch } from './use-customer-search';
import './owner.css';
import './owner-staff.css';
import './owner-customers.css';

// Kundendaten (Prototyp inhaber-kundendaten, ADR 0066): Auskunft und Löschung per Rufnummer oder Bestellnummer, nur
// für den Inhaber. Der Suchbegriff lebt nur im Zustand dieser Seite — nicht in der Adresse, nicht im Verlauf, nicht im
// Speicher — und geht als POST-Body an den Server. Die Auskunft zeigt nur Kundendaten und lässt sich als Datei
// speichern; gelöscht wird erst nach einem Bestätigungsschritt. Die Löschfristen folgen mit ihrer Einstellung.

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const DEGRADED_WHY = 'Server gestört: Ändern geht erst wieder, wenn der Server antwortet.';
const SEARCH_OFFLINE_WHY = 'Keine Verbindung: Suchen geht erst wieder mit Verbindung.';
const SEARCH_DEGRADED_WHY = 'Server gestört: Suchen geht erst wieder, wenn der Server antwortet.';
const SEARCH_BUSY_WHY = 'Die Suche läuft noch.';
const BUSY_WHY = 'Wird gerade gelöscht.';

type Sheet = { readonly kind: 'eraseAll' | 'eraseEntry'; readonly back: string };

interface Said {
  readonly id: number;
  readonly text: string;
}

export interface OwnerCustomerDataProps {
  readonly api: OwnerCustomerDataApi;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
  // Steht in der Datei der Auskunft.
  readonly restaurantName: string;
  // Uhr für Zeitpunkt und Namen der Datei; hereingereicht, damit Tests nicht an der Uhrzeit hängen.
  readonly now?: () => Date;
  // Speichert die Datei; hereingereicht, damit Tests den Inhalt sehen.
  readonly saveFile?: (name: string, text: string) => void;
  readonly onSessionExpired: () => void;
  // Blatt offen: Kopf und Hinweise des Rahmens werden inert (Dialog-Muster).
  readonly onSheetChange: (open: boolean) => void;
  readonly onShowOverview?: () => void;
}

function whyOf(connection: ConnectionStatus, offline: string, degraded: string): string | null {
  if (connection === 'offline') return offline;
  return connection === 'degraded' ? degraded : null;
}

// Der Fokus geht nach dem nächsten Zeichnen auf das vorgemerkte Ziel; das Ziel entsteht oft erst dabei.
function usePendingFocus() {
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<string | null>(null);
  useEffect(() => {
    const key = pendingRef.current;
    if (key === null) return;
    pendingRef.current = null;
    rootRef.current?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
  });
  const focusLater = useCallback((key: string) => {
    pendingRef.current = key;
  }, []);
  return { rootRef, focusLater };
}

// Außerhalb des Dialogs sprechen sie nur, solange keiner offen ist: `aria-modal` schirmt sie sonst ab. Getrennt, damit
// das Ende eines Toasts das Ergebnis der Suche nicht noch einmal vorliest.
function LiveRegions({
  open,
  result,
  toast,
}: {
  readonly open: boolean;
  readonly result: string;
  readonly toast: string;
}) {
  return (
    <>
      <p className="visually-hidden" role="status">
        {open ? '' : result}
      </p>
      <p className="visually-hidden" role="status">
        {open ? '' : toast}
      </p>
    </>
  );
}

export function OwnerCustomerData({
  api,
  connection,
  timezone,
  restaurantName,
  now = () => new Date(),
  saveFile = saveFileInBrowser,
  onSessionExpired,
  onSheetChange,
  onShowOverview,
}: OwnerCustomerDataProps) {
  const ids = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [toast, setToast] = useState<Said | null>(null);
  const { rootRef, focusLater } = usePendingFocus();
  const search = useCustomerSearch(api, onSessionExpired, focusLater);
  const { result } = search;
  const found = result.kind === 'done' ? foundOf(result.lookup, result.report, timezone) : null;

  const say = useCallback((text: string) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, text }));
  }, []);

  const closeSheet = (focus?: string) => {
    if (sheet === null) return;
    focusLater(focus ?? sheet.back);
    setSheet(null);
  };
  const erase = useCustomerErase({
    api,
    search,
    found,
    onSessionExpired,
    onSheetDone: closeSheet,
    say,
  });

  const blockedReason = whyOf(connection, OFFLINE_WHY, DEGRADED_WHY);
  const searchWhy =
    whyOf(connection, SEARCH_OFFLINE_WHY, SEARCH_DEGRADED_WHY) ??
    (result.kind === 'loading' ? SEARCH_BUSY_WHY : null);

  useWorkHold(sheet !== null || erase.busy);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const sheetOpen = sheet !== null;
  useEffect(() => {
    onSheetChange(sheetOpen);
  }, [sheetOpen, onSheetChange]);

  const download = () => {
    if (result.kind !== 'done') return;
    const at = now();
    const name = exportFileName(at, timezone);
    const text = exportText({
      report: result.report,
      by: result.lookup.by,
      restaurantName,
      now: at,
      timezone,
    });
    saveFile(name, text);
    say(`Datei ${name} gespeichert.`);
  };

  const common: StaffSheetCommon = {
    why: blockedReason ?? (erase.busy ? BUSY_WHY : null),
    busy: erase.busy,
    said: toast,
    onBlocked: say,
    onClose: () => {
      if (erase.busy) say(BUSY_WHY);
      else closeSheet();
    },
  };

  return (
    <div className="owner-page owner-staff owner-customers" ref={rootRef}>
      <main className="page" inert={sheetOpen}>
        <div className="page__title">
          {onShowOverview === undefined ? null : (
            <a
              className="btn page__back"
              href={pathForOwnerView('overview')}
              onClick={withoutReload(onShowOverview)}
            >
              <BackIcon />
              Übersicht
            </a>
          )}
          <h1 ref={headingRef} tabIndex={-1}>
            Kundendaten
          </h1>
          <p className="page__sub">Auskunft und Löschung · nur Inhaber</p>
        </div>
        <PageNotes
          connection={connection}
          result={result}
          searchWhy={searchWhy}
          onRetry={(lookup) => void search.runSearch(lookup)}
          onBlocked={say}
        />
        <SearchPanel
          headingId={`${ids}-search`}
          termId={`${ids}-term`}
          mode={search.mode}
          term={search.term}
          termProblem={search.termProblem}
          loading={result.kind === 'loading'}
          searchWhy={searchWhy}
          onMode={search.chooseMode}
          onTerm={search.changeTerm}
          onSearch={() => (searchWhy === null ? search.submit() : say(searchWhy))}
          onBlocked={say}
        />
        <ResultArea
          ids={ids}
          result={result}
          found={found}
          timezone={timezone}
          searchWhy={searchWhy}
          eraseWhy={blockedReason}
          onDownload={download}
          onShowPhone={search.showPhone}
          onToOrderNumber={() => search.chooseMode('order_number')}
          onNewSearch={search.reset}
          onEraseEntry={() => setSheet({ kind: 'eraseEntry', back: ERASE_ENTRY_KEY })}
          onEraseAll={() => setSheet({ kind: 'eraseAll', back: ERASE_ALL_KEY })}
          onBlocked={say}
        />
      </main>
      {sheet === null || found === null ? null : (
        <EraseSheets
          kind={sheet.kind}
          found={found}
          common={common}
          onEraseAll={erase.eraseAll}
          onEraseEntry={erase.eraseEntry}
        />
      )}
      <LiveRegions open={sheet !== null} result={search.live} toast={toast?.text ?? ''} />
      {toast === null ? null : (
        <div aria-hidden="true">
          <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />
        </div>
      )}
    </div>
  );
}
