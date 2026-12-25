import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveRegions, useAnnouncer } from './announcer';
import { checkSession, type SessionCheck } from './session/api';
import { endAnnouncement, type SessionEnd } from './session/end';
import { Shell } from './Shell';
import { SignInPage } from './SignInPage';
import { StartStatusPage } from './StartStatusPage';
import { useDocumentTitle } from './title';
import {
  combined,
  useAfterSave,
  useBrowserQuestion,
  watchInput,
  type InputFate,
} from './unsaved-input';

// Betreiber-App (ADR 0071 Punkt 2): Beim Start eine Sitzungsabfrage; ohne bestätigte Sitzung die Anmeldung, sonst
// die Hülle. Sagt der Server beim Start nichts Verlässliches, steht das da, mit einem Knopf zum erneuten Fragen.
// Erneut gefragt wird sonst nur, wenn die Person zur Seite zurückkehrt — nie nach der Uhr, damit eine offene Seite
// die Sitzung nicht wach hält.

type View =
  | { readonly kind: 'checking'; readonly focusHeading: boolean }
  | { readonly kind: 'unreachable'; readonly focusHeading: boolean }
  // `ended`: wie die Sitzung davor zu Ende ging; `null`: Es gab in dieser Seite noch keine.
  | {
      readonly kind: 'sign-in';
      readonly ended: SessionEnd | null;
      readonly focusHeading: boolean;
    }
  | { readonly kind: 'shell'; readonly focusHeading: boolean };

const TOAST_MS = 4000;
const UNREACHABLE_TEXT = 'Server nicht erreichbar. Bitte später erneut versuchen.';

// Den Titel der Hülle bestimmt ihre aktuelle Seite.
const TITLES: Readonly<Record<Exclude<View['kind'], 'shell'>, string>> = {
  checking: 'flovu · Betreiber',
  unreachable: 'flovu · Betreiber · Server nicht erreichbar',
  'sign-in': 'flovu · Betreiber · Anmelden',
};

// Ein unerwarteter Fehler der Abfrage sagt so wenig wie ein Netzfehler.
const UNCLEAR: () => SessionCheck = () => 'unknown';

export function OperatorApp() {
  const [view, setView] = useState<View>({ kind: 'checking', focusHeading: false });
  // Jeder Start der Abfrage zählt hoch; „Erneut versuchen“ löst so eine neue Abfrage aus.
  const [attempt, setAttempt] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const announcer = useAnnouncer();
  const { say, shout, hush } = announcer;
  const recheckRunning = useRef(false);
  useBrowserQuestion();

  useEffect(() => {
    const controller = new AbortController();
    const retried = attempt > 0;
    void checkSession(controller.signal)
      .catch(UNCLEAR)
      .then((state) => {
        // Abgebrochen nur, weil die Seite weg ist: dann gibt es nichts mehr anzuzeigen.
        if (controller.signal.aborted) return;
        if (state === 'signed-in') setView({ kind: 'shell', focusHeading: retried });
        else if (state === 'signed-out') {
          setView({ kind: 'sign-in', ended: null, focusHeading: retried });
        } else {
          setView({ kind: 'unreachable', focusHeading: retried });
          if (retried) shout(UNREACHABLE_TEXT);
        }
      });
    return () => controller.abort();
  }, [attempt, shout]);

  const retry = useCallback(() => {
    setView({ kind: 'checking', focusHeading: true });
    say('Wird geprüft.');
    setAttempt((n) => n + 1);
  }, [say]);

  const inShell = view.kind === 'shell';
  // Zählt die Anmeldungen: Eine späte Antwort aus der Sitzung davor beendet nicht die neue.
  const [session, setSession] = useState(0);
  // Der Stand schon vor dem Zeichnen. `end` ist `null`, solange die Sitzung läuft; `read` sagt auch danach noch, was aus
  // der Eingabe wurde.
  const live = useRef<{ session: number; end: (SessionEnd & { read: () => InputFate }) | null }>({
    session,
    end: null,
  });
  const showEnd = useCallback(
    (expired: boolean, read: () => InputFate): void => {
      const again = live.current.end !== null;
      const ended: SessionEnd = { expired, input: read() };
      live.current.end = { ...ended, read };
      setView({ kind: 'sign-in', ended, focusHeading: true });
      // Danach gehört die Region der Anmelde-Seite.
      if (!again) hush();
      say(endAnnouncement(ended, again));
    },
    [say, hush],
  );
  // Mehrere Wege können das Ende zugleich melden; gewechselt und angesagt wird nur einmal.
  const running = useCallback(
    (): boolean => session === live.current.session && live.current.end === null,
    [session],
  );
  const onSessionLost = useCallback(
    (known: InputFate = 'none'): void => {
      if (!running()) return;
      const read = watchInput();
      showEnd(true, () => combined([known, read()]));
    },
    [running, showEnd],
  );
  // Beim Ende lief noch ein Speichern: Jetzt steht fest, was mit der Eingabe ist.
  useAfterSave(
    useCallback((): void => {
      const { end } = live.current;
      if (end !== null && end.read() !== end.input) showEnd(end.expired, end.read);
    }, [showEnd]),
  );

  useEffect(() => {
    if (!inShell) return undefined;
    const controller = new AbortController();
    const recheck = async (): Promise<void> => {
      if (recheckRunning.current) return;
      recheckRunning.current = true;
      try {
        // Nur ein klares 401 beendet die Hülle; schweigt das Netz oder geht etwas schief, bleibt sie stehen.
        const state = await checkSession(controller.signal).catch(UNCLEAR);
        if (state === 'signed-out' && !controller.signal.aborted) onSessionLost();
      } finally {
        recheckRunning.current = false;
      }
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') void recheck();
    };
    const onFocus = (): void => void recheck();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [inShell, onSessionLost]);

  useDocumentTitle(view.kind === 'shell' ? null : TITLES[view.kind]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const onSignedIn = useCallback(() => {
    live.current = { session: live.current.session + 1, end: null };
    setSession(live.current.session);
    setView({ kind: 'shell', focusHeading: true });
    say('Angemeldet.');
  }, [say]);

  const onSignedOut = useCallback(
    (read: () => InputFate) => {
      if (!running()) return;
      showEnd(false, read);
      setToast('Abgemeldet.');
    },
    [running, showEnd],
  );

  return (
    <>
      {view.kind === 'checking' || view.kind === 'unreachable' ? (
        <StartStatusPage
          unreachable={view.kind === 'unreachable'}
          focusHeading={view.focusHeading}
          onRetry={retry}
        />
      ) : null}
      {view.kind === 'sign-in' ? (
        <SignInPage
          ended={view.ended}
          focusHeading={view.focusHeading}
          onSignedIn={onSignedIn}
          say={say}
          shout={shout}
        />
      ) : null}
      {view.kind === 'shell' ? (
        <Shell
          focusHeading={view.focusHeading}
          onSignedOut={onSignedOut}
          onSessionLost={onSessionLost}
          say={say}
          shout={shout}
        />
      ) : null}
      <LiveRegions announcer={announcer} />
      {/* Die Meldung ist nur fürs Auge; vorgelesen wird sie über die Live-Region. */}
      {toast === null ? null : (
        <div className="toast" aria-hidden="true">
          {toast}
        </div>
      )}
    </>
  );
}
