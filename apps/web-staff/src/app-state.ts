import type {
  OperatorSessionInfo,
  OutageSnapshot,
  PersonForDevice,
  SessionInfo,
} from '@fluvo/schemas';
import type { LoginResult } from './api/auth';
import type { DeniedNote } from './area/AreaChoice';
import type { AccessEnding } from './operator/AccessBanner';
import type { AccessPage } from './operator/access-path';
import type { OwnerLeave } from './owner/OwnerArea';

// Zustand und Aktionen der App-Hülle. Eigene Datei, damit die Hülle und die Übergänge der Anmeldung
// beide darauf bauen können, ohne einander zu importieren.

export type PinError =
  'invalid' | 'locked' | 'throttled' | 'network' | 'timeout' | 'bad_request' | 'error';
export type LoadError = 'throttled' | 'bad_request' | 'network' | 'timeout' | 'error';
export type ConnectVariant = 'network' | 'timeout' | 'error';

// Fehler, die von einer Störung kommen können (kein Netz, Zeitlimit, 5xx); bei offline/gestört oder
// während der Prüfung ersetzt sie der Störungshinweis. Antworten des Servers (401, 423, 429, 400) bleiben.
type OutageLikeError = 'network' | 'timeout' | 'error';
export function isOutageLike(error: LoadError | PinError | null): error is OutageLikeError {
  return error === 'network' || error === 'timeout' || error === 'error';
}

type PeopleState = 'loading' | readonly PersonForDevice[];

// Bestehende Sitzung, von der aus der Personenwechsel geöffnet wurde. Zurück zur Übersicht braucht
// keinen Serveraufruf; meldet sich jemand an, ersetzt der Server die Sitzung des Geräts.
export interface ActiveSession {
  readonly session: SessionInfo;
  readonly loggingOut: boolean;
  readonly logoutError: boolean;
}

// In welchen Bereich eine Anmeldung führt. Das ist Führung, kein Recht: Die Rolle kommt aus der Sitzung.
export type SignInArea = 'annahme' | 'owner';

// Bereich des Betreiber-Zugriffs (ADR 0075). Ohne PIN: Die Rolle ist laut Server `owner`.
export type AccessArea = SignInArea;

// Kurze Bestätigung in der dauerhaften Live-Region; der Schlüssel macht eine Wiederholung zu einer neuen Ansage.
export interface ScreenToast {
  readonly text: string;
  readonly key: number;
}

export type State =
  | { readonly screen: 'loading' }
  | { readonly screen: 'start_error'; readonly variant: ConnectVariant }
  | { readonly screen: 'setup' }
  | { readonly screen: 'storage_unavailable' }
  | { readonly screen: 'confirm_code'; readonly incoming: string }
  | { readonly screen: 'device_unknown' }
  | { readonly screen: 'activation'; readonly token: string | null }
  | {
      readonly screen: 'choice';
      // Sitzung, die beim Weg über die Wahl weiterläuft; „Annahme“ führt dann ohne PIN zurück.
      readonly active: SessionInfo | null;
      readonly denied: DeniedNote | null;
      readonly toast: ScreenToast | null;
      // Eben eingerichtet, aber der Server hat den Geräte-Code nicht geprüft.
      readonly codeUnchecked?: boolean;
    }
  | { readonly screen: 'owner'; readonly session: SessionInfo; readonly leave: OwnerLeave }
  // Angemeldet, aber nicht Inhaber: die Sitzung wird beendet, bevor die Wahl es sagt.
  | { readonly screen: 'denying'; readonly session: SessionInfo }
  | {
      readonly screen: 'signin';
      readonly area: SignInArea;
      readonly toast: ScreenToast | null;
      // Die Sperre ist eben abgelaufen; die höfliche Region sagt es, bis wieder getippt wird.
      readonly lockOverSaid: boolean;
      readonly people: PeopleState;
      readonly peopleError: LoadError | null;
      readonly selectedId: string | null;
      readonly pin: string;
      readonly error: PinError | null;
      readonly expired: boolean;
      readonly submitting: boolean;
      // Zählt jede Auswahländerung; ein Login-Ergebnis zählt nur, wenn der Zähler noch stimmt — so
      // gewinnt kein Ergebnis eines abgebrochenen Versuchs (ADR 0037, Review).
      readonly generation: number;
      // Der letzte Login lief in das Zeitlimit: vielleicht kam er an, nur die Antwort nicht. Der nächste
      // Versuch prüft deshalb zuerst die Sitzung. Getrennt vom angezeigten Fehler, weil die Rückkehr nach
      // einer Störung den Fehler ausblendet, das Wissen um den verlorenen Login aber bleiben muss.
      readonly loginTimedOut: boolean;
      // Grund, den ein Tipp auf das gesperrte „Anmelden“ ansagte; weg mit jeder Eingabe, Personenwahl und
      // jedem Login-Ergebnis. Der Zähler macht jede Ansage zu einem neuen Textknoten.
      // `silent`: die Verbindung wechselte nach der Ansage — die Region bleibt bis zur nächsten Eingabe
      // leer, statt den Grund oder sachfremd die Ziffernzahl erneut vorzulesen.
      readonly blockedSaid: { readonly text: string; readonly key: number } | 'silent' | null;
      readonly blockedSeq: number;
      readonly active: ActiveSession | null;
    }
  | {
      readonly screen: 'entering';
      readonly area: SignInArea;
      readonly error: ConnectVariant | null;
    }
  | { readonly screen: 'shell'; readonly session: SessionInfo }
  // Start ohne Netz mit gültigem Stand: nur lesen, niemand ist angemeldet. `check` zählt die Anlässe, die Sitzung
  // zu prüfen, sobald die Verbindung steht; `checkFailed`: die letzte Prüfung brachte keine Antwort.
  | {
      readonly screen: 'outage_snapshot';
      readonly snapshot: OutageSnapshot;
      readonly check: number;
      readonly checkFailed: boolean;
    }
  // Der Betreiber im Betrieb, mit den Befugnissen seiner Sitzung (ADR 0075); `ending`: Stand von „Zugriff beenden“.
  | {
      readonly screen: 'operator';
      readonly session: OperatorSessionInfo;
      readonly area: AccessArea;
      readonly ending: AccessEnding;
    }
  // Zugriff beendet oder Einlösen gescheitert; ohne Sitzung.
  | {
      readonly screen: 'access_page';
      readonly page: AccessPage;
      // Geprüfter Rückweg in den Betreiber-Bereich, nur im Arbeitsspeicher; sonst `null`.
      readonly returnTo: string | null;
      // Nach „Zugriff beenden“ geht es von selbst dorthin; nach einem Ablauf ist es nur ein Link.
      readonly returning: boolean;
      // Mit dem Zugriff ging etwas Getipptes verloren.
      readonly inputDiscarded: boolean;
    };

export type SigninState = Extract<State, { readonly screen: 'signin' }>;

export type Action =
  | { readonly type: 'restart' }
  | { readonly type: 'start_ok'; readonly session: SessionInfo; readonly area: SignInArea }
  | { readonly type: 'start_error'; readonly variant: ConnectVariant }
  | { readonly type: 'show_snapshot'; readonly snapshot: OutageSnapshot }
  | { readonly type: 'snapshot_check_failed'; readonly check: number }
  | { readonly type: 'retry_snapshot_check' }
  | { readonly type: 'need_setup' }
  | { readonly type: 'storage_unavailable' }
  | { readonly type: 'confirm_code'; readonly incoming: string }
  | { readonly type: 'to_device_unknown' }
  | { readonly type: 'to_activation'; readonly token: string | null }
  // Neu auf die Wahl, ohne Sitzung (Start, Einrichten, Aktivierung).
  | { readonly type: 'to_choice'; readonly toast?: string; readonly codeUnchecked?: boolean }
  // Tipp aufs Logo in der Annahme: die Sitzung läuft weiter.
  | { readonly type: 'open_choice' }
  | { readonly type: 'choose_annahme' }
  | { readonly type: 'choose_owner' }
  | { readonly type: 'toast'; readonly text: string }
  | { readonly type: 'dismiss_toast' }
  | { readonly type: 'denied'; readonly stillSignedIn: boolean }
  | { readonly type: 'leave_owner_pending' }
  | { readonly type: 'leave_owner_failed' }
  | { readonly type: 'left_owner' }
  | { readonly type: 'lock_over' }
  | {
      readonly type: 'to_signin';
      readonly expired: boolean;
      readonly area?: SignInArea;
      readonly signedOut?: string;
    }
  | { readonly type: 'people_loaded'; readonly people: readonly PersonForDevice[] }
  | { readonly type: 'people_failed'; readonly error: LoadError }
  | { readonly type: 'retry_people' }
  | { readonly type: 'select'; readonly id: string }
  | { readonly type: 'unpick' }
  | { readonly type: 'digit'; readonly d: string }
  | { readonly type: 'del' }
  | { readonly type: 'submitting' }
  | { readonly type: 'login_result'; readonly generation: number; readonly result: LoginResult }
  | { readonly type: 'blocked_tap'; readonly reason: string }
  | { readonly type: 'entering_failed'; readonly variant: ConnectVariant }
  | { readonly type: 'retry_entering' }
  | { readonly type: 'entered'; readonly session: SessionInfo }
  // Erneute Prüfung der Sitzung, solange Hülle oder Inhaberbereich stehen.
  | { readonly type: 'session_refreshed'; readonly session: SessionInfo }
  | { readonly type: 'switch_person' }
  | { readonly type: 'back_to_shell' }
  | { readonly type: 'logout_pending' }
  | { readonly type: 'logout_failed' }
  // Nach offline oder gestört wieder online: was an der Störung scheiterte, ohne Tipp erneut laden.
  | { readonly type: 'connection_back' }
  // Jeder Wechsel der Verbindung (idempotent).
  | { readonly type: 'connection_changed' }
  // Nach einem Zeitlimit fand die Sitzungsprüfung die Sitzung der gewählten Person.
  | { readonly type: 'session_found'; readonly generation: number; readonly session: SessionInfo }
  // Betreiber-Zugriff: Start, erneute Prüfung, Bereichswechsel und „Zugriff beenden“.
  | {
      readonly type: 'operator_start';
      readonly session: OperatorSessionInfo;
      readonly area: AccessArea;
    }
  | { readonly type: 'operator_refreshed'; readonly session: OperatorSessionInfo }
  | { readonly type: 'operator_area'; readonly area: AccessArea }
  | { readonly type: 'end_access_pending' }
  | { readonly type: 'end_access_failed' }
  | {
      readonly type: 'show_access_page';
      readonly page: AccessPage;
      readonly returnTo?: string | null;
      readonly returning?: boolean;
      readonly inputDiscarded?: boolean;
    };
