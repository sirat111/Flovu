import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch } from 'react';
import {
  OPERATOR_CUSTOMERS_PATH,
  OperatorReturnUrlSchema,
  staffAccessNameOf,
  type OperatorSessionInfo,
} from '@fluvo/schemas';
import type { AuthApi } from '../api/auth';
import type { EndAccessResult, StaffAccessApi } from '../api/staff-access';
import { nameStaffAccess, onStaffAccessRefused } from '../api/staff-access-name';
import type { Action, State } from '../app-state';
import { withholdClientErrorReports } from '../error-report/client-error-report';
import { OWNER_PATH, ownerAreaEntry, pathForView } from '../view-url';
import { clearStaffAccessMark } from './access-mark';
import { pathForAccessPage, type AccessPage } from './access-path';
import { sessionCheckOf, type SessionCheck } from './session';

// Handgriffe des Betreiber-Zugriffs (ADR 0075) für die App-Hülle: Seiten zum Zugriff, „Zugriff beenden“, Wechsel
// zwischen Annahme und Inhaber-Bereich ohne PIN, das Ergebnis der Sitzungsprüfung, das späteste Ende und die Ansage davor.

// Ruft `onEnd` nach `delayMs`, liefert ein Abbrechen. Hereingereicht, damit Tests Ansage und Ende auslösen.
export type AccessEndTimer = (delayMs: number, onEnd: () => void) => () => void;

// So lange vor dem spätesten Ende sagt die App es an: genug, um eine offene Eingabe abzuschließen.
const SOON_MS = 5 * 60_000;

// Größte Wartezeit, die `setTimeout` hält; darüber riefe es sofort.
const MAX_TIMEOUT_MS = 2_147_483_647;

export const defaultAccessEndTimer: AccessEndTimer = (delayMs, onEnd) => {
  const timer = setTimeout(onEnd, Math.min(delayMs, MAX_TIMEOUT_MS));
  return () => clearTimeout(timer);
};

// Schreibt ein Cookie wie `document.cookie = …`; hereingereicht, damit Tests das Löschen des Merkers sehen.
export type CookieWriter = (cookie: string) => void;

export const writeDocumentCookie: CookieWriter = (cookie) => {
  document.cookie = cookie;
};

// Verlässt die App zu einer anderen Adresse wie `location.assign`; hereingereicht, damit Tests den Rückweg sehen.
export type LeaveTo = (url: string) => void;

export const assignLocation: LeaveTo = (url) => {
  window.location.assign(url);
};

// Was der Zugriff von außerhalb der App braucht: Beenden, Sitzungsabfrage, Uhr zum Ende, das Cookie des Merkers und
// den Rückweg in den Betreiber-Bereich.
export interface OuterAccessPorts {
  readonly staffAccess: StaffAccessApi;
  readonly auth: Pick<AuthApi, 'getSession'>;
  readonly endTimer: AccessEndTimer;
  readonly writeCookie: CookieWriter;
  readonly leaveTo: LeaveTo;
}

export interface OperatorAccessPorts extends OuterAccessPorts {
  // Steht gerade etwas Getipptes da, das mit dem Zugriff verloren geht?
  readonly hasOpenInput: () => boolean;
}

// Rückweg zur Seite des eigenen Restaurants im Betreiber-Bereich (ADR 0075 Punkt 2), allein aus der Sitzungsabfrage.
// Vor der Nutzung noch einmal geprüft wird nur die Form: absolute http(s)-Adresse ohne Anmeldedaten, Abfrage und Anker,
// deren Pfad die Kundenseite dieses Restaurants ist. Rechnername und Port prüft die App nicht, sie kennt den des
// Betreiber-Bereichs nicht; dafür bürgt allein der Server, der die Adresse bildet. Sonst `null`, und die Seite
// „Zugriff beendet“ bleibt.
function returnUrlOf(url: string | undefined, tenantId: string | null): string | null {
  const parsed = OperatorReturnUrlSchema.safeParse(url);
  if (!parsed.success || tenantId === null) return null;
  return new URL(parsed.data).pathname === `${OPERATOR_CUSTOMERS_PATH}/${tenantId}`
    ? parsed.data
    : null;
}

// Wie weit das Ende des angezeigten Zugriffs ist. `ending`: „Zugriff beenden“ läuft, dessen Antwort entscheidet;
// `expired_while_ending`: währenddessen kam eine 401, scheitert das Beenden, ist der Zugriff trotzdem vorbei; `over`: die
// Seite dazu steht (beendet, abgelaufen oder in diesem Fenster nicht mehr gültig), und dabei bleibt es.
type EndPhase = 'idle' | 'ending' | 'expired_while_ending' | 'over';

// Geprüfter Rückweg in den Betreiber-Bereich. `returning`: Die App geht von selbst dorthin (nach „Zugriff beenden“), und
// die Seite sagt es; sonst steht dort nur ein Link.
interface WayBack {
  readonly returnTo: string | null;
  readonly returning: boolean;
}

const NO_WAY_BACK: WayBack = { returnTo: null, returning: false };

const returningTo = (url: string | null): WayBack => ({ returnTo: url, returning: url !== null });

export interface OperatorAccess {
  readonly showAccessPage: (page: AccessPage, wayBack?: WayBack) => void;
  // Der Zugriff ist ohne „Zugriff beenden“ vorbei: Der Server kennt ihn nicht mehr (401).
  readonly accessExpired: () => void;
  readonly endAccess: () => void;
  // „Zugriff beenden“ führte jetzt zur Seite des Restaurants im Betreiber-Bereich zurück.
  readonly returnsAfterEnd: boolean;
  // Der angezeigte Zugriff endet in höchstens fünf Minuten.
  readonly endsSoon: boolean;
  readonly toOwner: () => void;
  readonly toAnnahme: () => void;
  readonly onAccessCheck: (session: SessionCheck) => void;
}

// Bis zum spätesten Ende, gemessen an der Uhr des Servers beim Lesen der Sitzung; `null` ohne angezeigten Zugriff.
function endsInMs(state: State): number | null {
  if (state.screen !== 'operator') return null;
  const { access_ends_at: endsAt, server_time: serverTime } = state.session;
  return Math.max(0, Date.parse(endsAt) - Date.parse(serverTime));
}

// Stellt der Browser die Seite „Zugriff beendet“ bei „Zurück“ aus dem Betreiber-Bereich aus seinem Zwischenspeicher
// wieder her, folgt kein Rückweg mehr: Sie steht dann wie nach einem Neuladen, ohne „Es geht zurück“ und ohne Link.
function useNoReturnAfterRestore(state: State, dispatch: Dispatch<Action>): void {
  const linkedPage = state.screen === 'access_page' && state.returnTo !== null ? state.page : null;
  const inputDiscarded = state.screen === 'access_page' && state.inputDiscarded;
  useEffect(() => {
    if (linkedPage === null) return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) dispatch({ type: 'show_access_page', page: linkedPage, inputDiscarded });
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [linkedPage, inputDiscarded, dispatch]);
}

// Fünf Minuten vor dem spätesten Ende, je Zugriff einmal; gemessen wie das Ende, ohne den Server zu fragen: Eine Anfrage
// zählte dort als Handlung und verlängerte den Leerlauf.
function useEndsSoon(
  shownKey: string | null,
  endsIn: number | null,
  endTimer: AccessEndTimer,
): boolean {
  const [reachedBy, setReachedBy] = useState<string | null>(null);
  const waits = endsIn === null || endsIn <= SOON_MS ? null : endsIn - SOON_MS;
  useEffect(() => {
    if (waits === null) return;
    return endTimer(waits, () => setReachedBy(shownKey));
  }, [waits, shownKey, endTimer]);
  if (shownKey === null || endsIn === null) return false;
  return endsIn <= SOON_MS || reachedBy === shownKey;
}

// Hinein mit eigenem Eintrag samt Marke des Zugriffs, damit Zurück zwischen den Seiten des Bereichs wechselt; hinaus
// (Logo, Zurück hinter die erste Seite) zur Übersicht der Annahme.
function useAreaSwitch(
  accessStartedAt: string | null,
  dispatch: Dispatch<Action>,
): Pick<OperatorAccess, 'toOwner' | 'toAnnahme'> {
  const toOwner = useCallback(() => {
    if (accessStartedAt === null) return;
    window.history.pushState(ownerAreaEntry(accessStartedAt), '', OWNER_PATH);
    dispatch({ type: 'operator_area', area: 'owner' });
  }, [accessStartedAt, dispatch]);
  const toAnnahme = useCallback(() => {
    window.history.replaceState(null, '', pathForView('orders'));
    dispatch({ type: 'operator_area', area: 'annahme' });
  }, [dispatch]);
  return { toOwner, toAnnahme };
}

// Was der angezeigte Zugriff an jeder Anfrage dieses Fensters ändert.
function useAccessOfThisWindow(state: State): void {
  const session = state.screen === 'operator' ? state.session : null;
  // Jede nennt den Zugriff. Vor den übrigen Wirkungen, damit schon das erste Laden der Ansichten ihn nennt. Steht nach dem
  // Ende dessen Seite da, gilt der letzte weiter: Ein Speichern in mehreren Anfragen kann noch laufen, und ohne Angabe
  // gölte sein nächster Schritt dem, was jetzt im Browser läuft.
  const accessName = session === null ? null : staffAccessNameOf(session);
  const over = state.screen === 'access_page';
  useLayoutEffect(() => {
    if (!over) nameStaffAccess(accessName);
  }, [accessName, over]);
  useLayoutEffect(() => () => nameStaffAccess(null), []);
  // Der Fehler-Meldeweg ruht, solange der Zugriff angezeigt wird: Der Server wiese jede Meldung ab (403), auch wenn der
  // Merker beim Start fehlte und der Meldeweg deshalb eingerichtet ist.
  const operatorShown = session !== null;
  useEffect(() => {
    if (!operatorShown) return;
    withholdClientErrorReports(true);
    return () => withholdClientErrorReports(false);
  }, [operatorShown]);
}

export function useOperatorAccess(
  ports: OperatorAccessPorts,
  state: State,
  dispatch: Dispatch<Action>,
): OperatorAccess {
  const { staffAccess, auth, endTimer, writeCookie, leaveTo, hasOpenInput } = ports;
  // Beginn und Restaurant des laufenden Zugriffs; `null`, solange keiner angezeigt wird.
  const accessStartedAt = state.screen === 'operator' ? state.session.access_started_at : null;
  const accessTenant = state.screen === 'operator' ? state.session.tenant_id : null;
  // Rückweg, wie ihn die Sitzungsabfrage des angezeigten Zugriffs nennt, schon geprüft; `null` ohne gültigen.
  const returnUrl = returnUrlOf(
    state.screen === 'operator' ? state.session.operator_return_url : undefined,
    accessTenant,
  );
  // Derselbe Zugriff wie der angezeigte: dasselbe Restaurant, derselbe Beginn.
  const isShown = useCallback(
    (session: OperatorSessionInfo) =>
      session.tenant_id === accessTenant && session.access_started_at === accessStartedAt,
    [accessTenant, accessStartedAt],
  );
  // Der angezeigte Zugriff, für Antworten, die erst nach einem Wechsel ankommen. Steht ein anderer Zugriff da, gilt
  // für ihn kein Ende des vorigen; sonst bliebe sein „Zugriff beenden“ stumm, bis die Antwort des alten kommt.
  const shownKey = accessStartedAt === null ? null : `${accessTenant}:${accessStartedAt}`;
  const shownRef = useRef(shownKey);
  const endPhaseRef = useRef<EndPhase>('idle');
  // Für ein Ende, das eine späte Antwort meldet, ohne dass die Sitzungsprüfung mit jeder neuen Adresse neu entsteht.
  const returnUrlRef = useRef(returnUrl);
  useLayoutEffect(() => {
    if (shownKey !== null && shownKey !== shownRef.current) endPhaseRef.current = 'idle';
    shownRef.current = shownKey;
    returnUrlRef.current = returnUrl;
  });
  useAccessOfThisWindow(state);
  // Endet der Zugriff, steht seine eigene Seite da, nie die Anmeldung des Restaurants; gelöscht wird nichts, denn der
  // Zugriff hat nichts abgelegt. Die Adresse trägt die Seite, damit ein Neuladen sie wieder zeigt; den Rückweg trägt sie
  // nicht, der bleibt im Arbeitsspeicher. Was dabei offen war, ist mit der Seite weg; sie sagt es. Im Fenster einer Person
  // nicht: Dort bleiben die Eingaben stehen, bis sie die Seite verlässt.
  const showAccessPage = useCallback(
    (page: AccessPage, wayBack: WayBack = NO_WAY_BACK) => {
      const inputDiscarded = shownRef.current !== null && hasOpenInput();
      window.history.replaceState(null, '', pathForAccessPage(page));
      dispatch({ type: 'show_access_page', page, ...wayBack, inputDiscarded });
    },
    [dispatch, hasOpenInput],
  );
  // Der Zugriff ist abgelaufen: Seite zeigen und einmal aufräumen lassen (siehe unten). Von selbst zurück geht es nur
  // nach eigenem „Zugriff beenden“ (`destination`); sonst steht der Rückweg als Link da. Das Aufräumen geht mit
  // `keepalive` hinaus, damit weder der Wechsel noch ein Tipp auf den Link es abbricht. Geht es von selbst zurück, wartet
  // die App nicht darauf, denn es kann bis zum Zeitlimit hängen: Sie löscht den Merker selbst (er ist kein Geheimnis) und
  // geht sofort. Dessen Ergebnis zählt dann nicht: Der Server kennt den Zugriff schon nicht mehr (401), ein liegengebliebenes Zugriffs-Cookie öffnet nichts.
  const expire = useCallback(
    (destination: string | null) => {
      endPhaseRef.current = 'over';
      if (destination === null)
        showAccessPage('expired', { returnTo: returnUrlRef.current, returning: false });
      else {
        showAccessPage('expired', returningTo(destination));
        clearStaffAccessMark(writeCookie);
        // Die API wirft vertragsgemäß nicht; tut sie es doch, bleibt es beim Rückweg.
        void staffAccess.endAccess({ keepalive: true }).catch(() => undefined);
        leaveTo(destination);
        return;
      }
      // Läuft im Browser schon ein anderer Zugriff, gehört der Merker ihm.
      const settle = (result?: EndAccessResult) => {
        if (result?.status !== 'other_access') clearStaffAccessMark(writeCookie);
      };
      void staffAccess.endAccess({ keepalive: true }).then(settle, () => settle());
    },
    [staffAccess, writeCookie, showAccessPage, leaveTo],
  );
  // Endet der Zugriff ohne „Zugriff beenden“ (der Server kennt ihn nicht mehr), räumt die App einmal auf: Der Server
  // löscht Zugriffs-Cookie und Merker auch dann, wenn er keinen Zugriff mehr kennt. Erreicht ihn das nicht (Netz,
  // abgeschaltet), löscht die App den Merker danach selbst; ein Neuladen auf `/` führt so zur Anmeldung des Restaurants.
  // Das Ergebnis zählt nicht, wiederholt wird nie. Läuft gerade „Zugriff beenden“, ist eine 401 dessen Folge: Dann
  // entscheidet dessen Antwort, und es gibt kein zweites Beenden. Steht die Seite schon, bleibt sie.
  const accessExpired = useCallback(() => {
    const phase = endPhaseRef.current;
    if (phase === 'ending' || phase === 'expired_while_ending') {
      endPhaseRef.current = 'expired_while_ending';
      return;
    }
    if (phase === 'over') return;
    expire(null);
  }, [expire]);

  // Im Browser läuft ein anderer Zugriff als der angezeigte, oder eine Person hat sich angemeldet: Der Server hat die
  // Anfrage abgelehnt, bevor etwas geschah. Dieses Fenster sagt es und bleibt stehen, statt still das andere Restaurant zu
  // zeigen. Aufgeräumt wird nichts, Cookies und Merker gehören dem, was jetzt läuft. Das gilt auch im Fenster einer Person,
  // in deren Browser der Betreiber inzwischen in einen Betrieb gegangen ist.
  const showOtherAccess = useCallback(() => {
    if (endPhaseRef.current === 'over') return;
    endPhaseRef.current = 'over';
    showAccessPage('other_access');
  }, [showAccessPage]);
  useEffect(() => onStaffAccessRefused(showOtherAccess), [showOtherAccess]);

  // Sitzungsprüfung bei der Rückkehr: 401 beendet den Zugriff, sonst gelten Zeiten und Geschäftstag des Servers. Ohne
  // Antwort bleibt alles stehen. Einen anderen Zugriff meldet der Server als Ablehnung (`showOtherAccess`); ein Server von
  // vor dieser Gegenprobe nennt ihn in der Antwort, dann beginnt die App neu und der Start entscheidet. Sonst stünden
  // Balken und Daten verschiedener Zugriffe da.
  const onAccessCheck = useCallback(
    (session: SessionCheck) => {
      if (session.status === 'unauthenticated') accessExpired();
      else if (session.status === 'operator') {
        dispatch(
          isShown(session.session)
            ? { type: 'operator_refreshed', session: session.session }
            : { type: 'restart' },
        );
      } else if (session.status === 'ok') dispatch({ type: 'restart' });
    },
    [accessExpired, dispatch, isShown],
  );

  // Zum spätesten Ende fragt die App einmal die Sitzung, statt selbst aufzuräumen: Cookies gelten im ganzen Browser, und
  // in einem anderen Tab kann längst ein neuer Zugriff laufen. Erst eine 401 ist das Ende. Der Server setzt das späteste
  // Ende fest auf Beginn + 60 Minuten und kennt den Zugriff danach nicht mehr; kennt er denselben doch noch, steht der
  // Zeitgeber nur zur Absicherung neu, auch bei gleicher Restzeit, statt zu verstummen. Sonst fragt der Zugriff im
  // Leerlauf nichts.
  const [endRound, setEndRound] = useState(0);
  const checkAtEnd = useCallback(() => {
    const shown = shownRef.current;
    void (async () => {
      let session: SessionCheck;
      try {
        session = sessionCheckOf(await auth.getSession());
      } catch {
        // Die API wirft vertragsgemäß nicht; tut sie es doch, wie ohne Antwort.
        return;
      }
      if (shownRef.current !== shown) return;
      onAccessCheck(session);
      if (session.status === 'operator' && isShown(session.session)) setEndRound((n) => n + 1);
    })();
  }, [auth, onAccessCheck, isShown]);
  useNoReturnAfterRestore(state, dispatch);

  const endsIn = endsInMs(state);
  const endsSoon = useEndsSoon(shownKey, endsIn, endTimer);
  useEffect(() => {
    if (endsIn === null) return;
    return endTimer(endsIn, checkAtEnd);
  }, [endsIn, endTimer, checkAtEnd, endRound]);

  // Erst wenn der Server den Zugriff beendet hat oder keinen mehr kennt, steht die Seite da. Scheitert es, bleibt der
  // Balken und sagt es; niemand soll glauben, der Zugriff sei vorbei. Der Ref fängt einen Doppeltipp im selben Takt.
  // Steht inzwischen ein anderer Zugriff da (aus einem anderen Tab), sagt die Antwort über ihn nichts und zählt nicht.
  // Ist im Browser inzwischen eine Person angemeldet (403) oder läuft ein anderer Zugriff (412), sagt es dieses Fenster.
  // Ist der Zugriff vorbei, führt die App zur Seite des Restaurants im Betreiber-Bereich zurück, auch wenn er schon
  // abgelaufen war (401) oder währenddessen ablief und das Beenden danach scheiterte: Der Nutzer hat selbst beendet.
  // Die Seite „Zugriff beendet“ steht vorher in Adresse und Verlauf: Sie bleibt, wenn es keinen gültigen Rückweg gibt,
  // und „Zurück“ aus dem Betreiber-Bereich führt auf sie statt in den beendeten Zugriff.
  const endAccess = useCallback(() => {
    if (endPhaseRef.current !== 'idle') return;
    endPhaseRef.current = 'ending';
    dispatch({ type: 'end_access_pending' });
    const shown = shownRef.current;
    const destination = returnUrl;
    void (async () => {
      let result: EndAccessResult;
      try {
        result = await staffAccess.endAccess();
      } catch {
        result = { status: 'error' };
      }
      if (shownRef.current !== shown) return;
      if (result.status === 'person_session' || result.status === 'other_access') {
        showOtherAccess();
        return;
      }
      // Beendet oder schon vorbei: Der Server hat dabei aufgeräumt.
      if (result.status === 'ended' || result.status === 'not_active') {
        endPhaseRef.current = 'over';
        showAccessPage(result.status === 'ended' ? 'ended' : 'expired', returningTo(destination));
        if (destination !== null) leaveTo(destination);
        return;
      }
      if (endPhaseRef.current === 'expired_while_ending') {
        expire(destination);
        return;
      }
      endPhaseRef.current = 'idle';
      dispatch({ type: 'end_access_failed' });
    })();
  }, [staffAccess, showAccessPage, showOtherAccess, expire, dispatch, returnUrl, leaveTo]);

  const { toOwner, toAnnahme } = useAreaSwitch(accessStartedAt, dispatch);

  return {
    showAccessPage,
    accessExpired,
    endAccess,
    returnsAfterEnd: returnUrl !== null,
    endsSoon,
    toOwner,
    toAnnahme,
    onAccessCheck,
  };
}
