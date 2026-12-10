import { useEffect, useRef, useState } from 'react';
import { Brand, ErrorIcon, UsersIcon } from './icons';
import { signOut, type SignOutResult } from './session/api';

const SIGN_OUT_FAILED = {
  title: 'Abmelden nicht möglich.',
  text: 'Bitte erneut versuchen.',
} as const;

// Ein unerwarteter Fehler beim Abmelden heißt: Die Sitzung gilt nicht als beendet.
const FAILED: () => SignOutResult = () => 'failed';

// Hülle nach der Anmeldung: Kopf mit Abmelden, darunter ein ehrlicher Leerzustand. Schlägt das Abmelden fehl, gilt
// die Sitzung nicht als beendet; die Hülle bleibt und sagt es.
export function Shell({
  focusHeading,
  onSignedOut,
  shout,
}: {
  readonly focusHeading: boolean;
  readonly onSignedOut: () => void;
  readonly shout: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const busyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusHeading) headingRef.current?.focus();
  }, [focusHeading]);

  const end = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let result: SignOutResult;
    try {
      result = await signOut().catch(FAILED);
    } finally {
      busyRef.current = false;
    }
    if (result === 'signed-out') {
      onSignedOut();
      return;
    }
    setBusy(false);
    setFailed(true);
    shout(`${SIGN_OUT_FAILED.title} ${SIGN_OUT_FAILED.text}`);
  };

  return (
    <>
      <header className="top">
        <Brand />
        <h1 ref={headingRef} className="top__meta" tabIndex={-1}>
          Betreiber-Bereich
        </h1>
        <div className="top__right">
          <button
            type="button"
            className="btn"
            aria-disabled={busy ? true : undefined}
            aria-busy={busy ? true : undefined}
            onClick={() => void end()}
          >
            {busy ? 'Wird abgemeldet …' : 'Abmelden'}
          </button>
        </div>
      </header>
      <main className="op-main">
        {failed ? (
          <div className="notes">
            <div className="note note--error">
              <ErrorIcon />
              <div>
                <b>{SIGN_OUT_FAILED.title}</b>
                <span>{SIGN_OUT_FAILED.text}</span>
              </div>
            </div>
          </div>
        ) : null}
        <div className="empty">
          <UsersIcon />
          <h2>Hier entsteht die Kundenübersicht.</h2>
          <p>Noch gibt es in diesem Bereich nichts zu tun.</p>
        </div>
      </main>
    </>
  );
}
