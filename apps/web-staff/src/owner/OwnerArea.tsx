import { reportClientError } from '../error-report/client-error-report';
import {
  Component,
  lazy,
  useCallback,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import type { SessionResponse } from '@fluvo/schemas';
import type { OwnerClosingApi } from '../api/owner-closing';
import type { OwnerCustomerDataApi } from '../api/owner-customer-data';
import type { AiIntakeApi } from '../api/ai-intake';
import type { OwnerRetentionApi } from '../api/owner-retention';
import type { OwnerDayApi } from '../api/owner-day';
import type { OwnerHoursApi } from '../api/owner-hours';
import type { OwnerLogApi } from '../api/owner-log';
import type { OwnerMenuApi } from '../api/owner-menu';
import type { OwnerOffersApi } from '../api/owner-offers';
import type { OwnerOrderApi } from '../api/owner-order';
import type { OrdersApi } from '../api/orders';
import type { OwnerStaffApi } from '../api/owner-staff';
import type { OwnerZonesApi } from '../api/owner-zones';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { inTime } from '../late/late-module';
import { PartMissing } from '../late/PartMissing';
import { focusUnlessElsewhere } from '../late/part-focus';
import { isOwnStepBack } from '../new-order/use-sheet-history';
import { BrandButton, NoteIcon } from '../icons';
import { formatBusinessDay, formatClock } from '../orders/format';
import { displayNameOf, isOperatorSession, sessionStartOf } from '../operator/session';
import {
  closingDayFromPath,
  isOwnerAreaEntryOf,
  isOwnerPath,
  orderIdFromPath,
  ownerAreaEntry,
  ownerViewFromPath,
  pathForOwnerClosing,
  pathForOwnerOrder,
  pathForOwnerView,
  type OwnerView,
} from '../view-url';
import type { OwnerLeave } from './owner-leave';
import type { OwnerLogAreaChoice } from './OwnerLog';
import { OwnerSheetsProvider, useOwnerSheetHistory } from './owner-sheet-history';
import { OwnerNavBar } from './OwnerNavBar';
import type { OwnerPagesProps } from './OwnerPages';

// Rahmen des Inhaberbereichs (ADR 0050 Punkt 4, 5). Er liegt im Hauptpaket, damit Logo und Leiste auch dann da
// sind, wenn der nachgeladene Inhalt offline nicht kommt: Wer angemeldet ist, muss sich immer abmelden können. Das
// Logo beendet die Sitzung; scheitert das, bleibt die Fläche stehen und sagt es (nie still weiter angemeldet).
//
// Jede Seite hat ihre Adresse unter `/inhaber` (ADR 0034: kein Router, nur der Pfad). Ein Seitenwechsel ist ein
// eigener Verlaufseintrag mit der Marke dieser Sitzung; Zurück wechselt so zwischen den Seiten. Erst ein Zurück
// hinter die erste Seite wirkt wie der Tipp aufs Logo: Bis der Server die Sitzung beendet hat, gilt die Adresse der
// gezeigten Seite, damit Adresse und Ansicht nie auseinanderlaufen. Ist ein Blatt offen, gilt Zurück zuerst ihm
// (`owner-sheet-history.ts`).
//
// Im Betreiber-Zugriff (ADR 0075) steht derselbe Bereich ohne PIN da, mit Balken darüber und ohne Abmelden: Logo und
// Zurück hinter die erste Seite führen in die Annahme, beendet wird der Zugriff im Balken.

export type LoadOwnerShell = () => Promise<{ readonly default: ComponentType<OwnerPagesProps> }>;

export const loadOwnerShellChunk: LoadOwnerShell = async () => {
  const { OwnerPages } = await inTime(import('./OwnerPages'));
  return { default: OwnerPages };
};

// Ein neu eingerichtetes Restaurant legt die Person mit dem Namen „Inhaber“ an: Das Wort steht im Kopf nur einmal.
function OwnerName({ name }: { readonly name: string }) {
  return /^inhaber(in)?\b/i.test(name) ? name : `Inhaber ${name}`;
}

const PAGE_TITLE: Readonly<Record<OwnerView, string>> = {
  overview: 'Übersicht',
  closing: 'Tagesabschluss',
  menu: 'Speisekarte',
  offers: 'Angebote',
  zones: 'Lieferzonen',
  hours: 'Öffnungszeiten',
  staff: 'Mitarbeiter und Geräte',
  log: 'Protokoll',
  customers: 'Kundendaten',
  ai: 'KI und Annahmestopp',
  order: 'Bestellung',
  profile: 'Profil',
};

// Pfad einer Seite samt Tag des Tagesabschlusses oder ID der Bestellung.
function pathOf(view: OwnerView, day: string | null, orderId: string | null): string {
  if (view === 'closing') return pathForOwnerClosing(day);
  if (view === 'order' && orderId !== null) return pathForOwnerOrder(orderId);
  return pathForOwnerView(view);
}

export type { OwnerLeave };

class ChunkBoundary extends Component<
  { readonly fallback: ReactNode; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    // Nur der Fehlertyp, nie die Meldung (Regel 8).
    console.error('owner-area-load-error', error instanceof Error ? error.name : 'unknown');
    reportClientError('client.unexpected', { error, route: 'app' });
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const MISSING_TITLE = 'Der Inhaberbereich lädt gerade nicht.';

// Nach der PIN und nach „Erneut versuchen“ ist der Knopf mit dem Fokus weg; er ginge sonst ins Leere.
function Loading() {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => focusUnlessElsewhere(ref.current), []);
  return (
    <p role="status" ref={ref} tabIndex={-1}>
      Einen Moment…
    </p>
  );
}

export interface OwnerAreaProps {
  readonly session: SessionResponse;
  readonly leave: OwnerLeave;
  readonly load: LoadOwnerShell;
  readonly api: OwnerMenuApi;
  readonly dayApi: OwnerDayApi;
  readonly closingApi: OwnerClosingApi;
  readonly ordersApi: OrdersApi;
  readonly offersApi: OwnerOffersApi;
  readonly zonesApi: OwnerZonesApi;
  readonly hoursApi: OwnerHoursApi;
  readonly staffApi: OwnerStaffApi;
  readonly logApi: OwnerLogApi;
  readonly customerDataApi: OwnerCustomerDataApi;
  readonly retentionApi: OwnerRetentionApi;
  readonly aiIntakeApi: AiIntakeApi;
  readonly orderApi: OwnerOrderApi;
  readonly connection: ConnectionStatus;
  readonly onLeave: () => void;
  readonly onSessionExpired: () => void;
  // Hinweisbalken über allem, etwa im Betreiber-Zugriff; inert, solange ein Blatt offen ist.
  readonly banner?: ReactNode;
}

export function OwnerArea({
  session,
  leave,
  load,
  api,
  connection,
  onLeave,
  onSessionExpired,
  banner,
  // Die APIs der Seiten, unter ihren Namen in `OwnerPagesProps` weitergereicht.
  ...pageApis
}: OwnerAreaProps) {
  const operator = isOperatorSession(session);
  const name = displayNameOf(session);
  const signedInAt = sessionStartOf(session);
  const [view, setView] = useState<OwnerView>(() => ownerViewFromPath(window.location.pathname));
  // Der Tag des Tagesabschlusses steht mit im Pfad; `null` ist heute.
  const [closingDay, setClosingDay] = useState(() => closingDayFromPath(window.location.pathname));
  // Die Bestellung der Lese-Ansicht steht mit ihrer ID im Pfad.
  const [orderId, setOrderId] = useState(() => orderIdFromPath(window.location.pathname));
  // Woher die Bestellung geöffnet wurde; `null`: über die Adresse (Neuladen), dann führt Zurück ins Protokoll.
  const [orderFrom, setOrderFrom] = useState<'log' | 'overview' | null>(null);
  // Bereich des Protokolls und die zuletzt daraus geöffnete Bestellung, für den Weg zurück.
  const [logArea, setLogArea] = useState<OwnerLogAreaChoice>('all');
  const [returnToOrderId, setReturnToOrderId] = useState<string | null>(null);
  // Neueste Werte für den Zurück-Handler, schon vor dem nächsten Ereignis nachgezogen.
  const viewRef = useRef(view);
  const closingDayRef = useRef(closingDay);
  const orderIdRef = useRef(orderId);
  const onLeaveRef = useRef(onLeave);
  useLayoutEffect(() => {
    viewRef.current = view;
    closingDayRef.current = closingDay;
    orderIdRef.current = orderId;
    onLeaveRef.current = onLeave;
  });
  // `lazy` merkt sich ein Scheitern für immer; ein neuer Versuch braucht deshalb eine neue Hülle um den Import.
  const [content, setContent] = useState(() => ({ Shell: lazy(load), attempt: 0 }));
  const { Shell, attempt } = content;
  const retry = useCallback(
    () => setContent((last) => ({ Shell: lazy(load), attempt: last.attempt + 1 })),
    [load],
  );
  // Ein Blatt des Inhalts ist offen: Kopf, Hinweise und Leiste dahinter sind inert (Dialog-Muster).
  const [covered, setCovered] = useState(false);

  const { sheets, stepBack, showPage } = useOwnerSheetHistory(
    signedInAt,
    useCallback(() => pathOf(viewRef.current, closingDayRef.current, orderIdRef.current), []),
  );

  const go = useCallback(
    (wanted: OwnerView, day: string | null, order: string | null) => {
      // Ohne Bestellung gibt es keine Lese-Ansicht; dann die Übersicht.
      const next = wanted === 'order' && order === null ? 'overview' : wanted;
      const path = pathOf(next, day, order);
      if (window.location.pathname !== path) showPage(path);
      setCovered(false);
      setView(next);
      setClosingDay(next === 'closing' ? day : null);
      setOrderId(next === 'order' ? order : null);
    },
    [showPage],
  );
  // Ein Seitenwechsel über Leiste, Kachel oder Link beginnt das Protokoll neu: alle Bereiche, kein Rückweg.
  const navigate = useCallback(
    (next: OwnerView) => {
      setLogArea('all');
      setReturnToOrderId(null);
      go(next, null, null);
    },
    [go],
  );
  const showClosing = useCallback((day: string | null) => go('closing', day, null), [go]);
  const showOrder = useCallback(
    (order: string, from: 'log' | 'overview') => {
      setOrderFrom(from);
      setReturnToOrderId(order);
      go('order', null, order);
    },
    [go],
  );
  const clearReturn = useCallback(() => setReturnToOrderId(null), []);
  // Zurück aus der Bestellung geht im Verlauf zurück, statt einen neuen Eintrag anzulegen; nach dem Neuladen gibt es
  // keinen Eintrag davor im Bereich, dann ins Protokoll.
  const leaveOrder = useCallback(() => {
    if (orderFrom === null) navigate('log');
    else window.history.back();
  }, [navigate, orderFrom]);

  // Geprüft wird der Eintrag, zu dem es zurückgeht (`event.state`), nicht der aktuelle.
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      // Ein geschlossenes Blatt nimmt seinen Eintrag zurück: Die Seite darunter steht schon da.
      if (isOwnStepBack(event) || stepBack()) return;
      if (isOwnerPath(window.location.pathname) && isOwnerAreaEntryOf(event.state, signedInAt)) {
        setCovered(false);
        setView(ownerViewFromPath(window.location.pathname));
        setClosingDay(closingDayFromPath(window.location.pathname));
        setOrderId(orderIdFromPath(window.location.pathname));
        return;
      }
      window.history.replaceState(
        ownerAreaEntry(signedInAt),
        '',
        pathOf(viewRef.current, closingDayRef.current, orderIdRef.current),
      );
      onLeaveRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [signedInAt, stepBack]);

  useEffect(() => {
    document.title = `${PAGE_TITLE[view]} · Inhaber · flovu`;
  }, [view]);
  useEffect(
    () => () => {
      document.title = 'flovu';
    },
    [],
  );

  return (
    <div className="app-shell has-nav">
      {banner === undefined ? null : <div inert={covered}>{banner}</div>}
      <header className="top" inert={covered}>
        <BrandButton
          area="Inhaber"
          busy={leave === 'pending'}
          onClick={onLeave}
          {...(operator ? { target: 'Zur Annahme' } : {})}
        />
        <p className="top__meta">
          <b>{session.restaurant.name}</b> · {operator ? name : <OwnerName name={name} />} ·{' '}
          {formatBusinessDay(session.business_day)} ·{' '}
          {formatClock(session.server_time, session.timezone)}
        </p>
      </header>
      {leave === 'failed' ? (
        <div className="notes" inert={covered}>
          <div className="note note--error" role="alert">
            <NoteIcon />
            <div>
              <b>Abmelden hat nicht geklappt.</b>
              <span>{`${name} ist noch angemeldet.`}</span>
            </div>
            <div className="note__acts">
              <button type="button" className="btn" onClick={onLeave}>
                Erneut versuchen
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <ChunkBoundary
        key={attempt}
        fallback={
          <main className="empty">
            <PartMissing
              title={MISSING_TITLE}
              connection={connection}
              openIn="Annahme"
              onRetry={retry}
            />
          </main>
        }
      >
        <Suspense
          fallback={
            <main className="empty">
              <Loading />
            </main>
          }
        >
          <OwnerSheetsProvider value={sheets}>
            <Shell
              view={view}
              session={session}
              {...pageApis}
              menuApi={api}
              closingDay={closingDay}
              orderId={orderId}
              orderBackTo={orderFrom ?? 'log'}
              onOrderBack={leaveOrder}
              logArea={logArea}
              onLogAreaChange={setLogArea}
              returnToOrderId={returnToOrderId}
              onReturnFocusDone={clearReturn}
              connection={connection}
              leave={leave}
              onLeave={onLeave}
              onNavigate={navigate}
              onShowClosing={showClosing}
              onShowOrder={showOrder}
              onSessionExpired={onSessionExpired}
              onSheetChange={setCovered}
            />
          </OwnerSheetsProvider>
        </Suspense>
      </ChunkBoundary>
      <OwnerNavBar
        current={view}
        personName={name}
        operator={operator}
        onNavigate={navigate}
        inert={covered}
      />
    </div>
  );
}
