import { useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { AlertIcon } from '../icons';
import { opensKeyboard } from '../new-order/keyboard-open';
import { formatClock } from '../orders/format';
import { SaidRegion } from '../SaidRegion';
import type { ShellView } from '../view-url';
import type { LiveSetup } from './live-setup';
import { waitingText } from './live-signals';
import type { ShellLive } from './use-shell-live';
import { SOUND_BUTTON } from './use-sound';

// Was die Live-Meldung neben dem Ton zeigt und ansagt (ADR 0076). Die Hinweise sind keine Live-Regionen: Sie bleiben
// stehen, solange sie stimmen; gesagt wird jeder einmal, in den eigenen Regionen darunter.

const STALE_TITLE = 'Neue Bestellungen erscheinen gerade nicht von selbst.';
const SOUND_TITLE = 'Ton ist aus. Neue Bestellungen klingeln nicht.';
export const QUIET_TEXT = 'Ton ist kurz stumm.';

export function Note({
  title,
  detail,
  children,
}: {
  readonly title: string;
  readonly detail?: string | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <div className="note note--warning">
      <AlertIcon />
      <div>
        <b>{title}</b>
        {detail === undefined ? null : <span>{detail}</span>}
      </div>
      {children === undefined ? null : <div className="note__acts">{children}</div>}
    </div>
  );
}

interface NoteButtonProps {
  readonly label: string;
  readonly className: string;
  readonly onClick: () => void;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly 'data-sound-button'?: string;
}

// Der Knopf eines Hinweises. Verschwindet er mit dem Fokus, geht der auf die Hauptüberschrift statt ins Leere.
function NoteButton({ label, headingRef, ...button }: NoteButtonProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Im Layout-Effekt steht der Knopf beim Aufräumen noch im Baum, und sein Fokus ist noch abzulesen.
  useLayoutEffect(() => {
    const shown = buttonRef.current;
    const heading = headingRef;
    return () => {
      if (shown !== null && document.activeElement === shown) heading.current?.focus();
    };
  }, [headingRef]);
  return (
    <button ref={buttonRef} type="button" {...button}>
      {label}
    </button>
  );
}

// Hält das Klingeln auf diesem Gerät kurz an (WCAG 1.4.2), quittiert nichts. Derselbe Knopf schaltet wieder laut, damit
// der Fokus beim Umschalten bleibt.
export function QuietButton({
  live: { quiet, setQuiet },
  headingRef,
}: Pick<LiveNotesProps, 'headingRef'> & {
  readonly live: Pick<ShellLive, 'quiet' | 'setQuiet'>;
}) {
  return (
    <NoteButton
      label={quiet ? 'Ton wieder an' : '1 Minute stumm'}
      className="btn"
      onClick={() => setQuiet(!quiet)}
      headingRef={headingRef}
    />
  );
}

export interface LiveNotesProps {
  // Ohne Angabe gibt es hier nichts, auch keine Region.
  readonly setup: LiveSetup | undefined;
  readonly live: ShellLive;
  readonly view: ShellView;
  // Ein Blatt liegt offen.
  readonly covered: boolean;
  readonly keyboardOpen: boolean;
  readonly timezone: string;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onShowOrders: () => void;
}

export function LiveNotes({ setup, ...props }: LiveNotesProps) {
  return setup === undefined ? null : <Notes tone={setup.tone} {...props} />;
}

function Notes({
  tone,
  live,
  view,
  covered,
  keyboardOpen,
  timezone,
  headingRef,
  onShowOrders,
}: Omit<LiveNotesProps, 'setup'> & Pick<LiveSetup, 'tone'>) {
  const { unknownSince, ringingCount, sound, quiet } = live;
  const stale = unknownSince !== null;
  const noSound = sound === 'locked' || sound === 'broken';
  // In der Übersicht steht die Bestellung schon in der Jetzt-Leiste.
  const waiting = view !== 'orders' && ringingCount > 0;
  const quietButton =
    ringingCount > 0 && sound === 'ready' ? (
      <QuietButton live={live} headingRef={headingRef} />
    ) : null;
  const quietText = quietButton !== null && quiet ? QUIET_TEXT : undefined;
  const staleSaid = useMemo(() => (stale ? { text: STALE_TITLE } : null), [stale]);
  const soundSaid = useMemo(() => (noSound ? { text: SOUND_TITLE } : null), [noSound]);

  // Bei offener Tastatur nimmt der Hinweis der Seite unten Platz; das Feld, in dem jemand tippt, bleibt im Bild.
  const shown = [stale, waiting, noSound].join();
  useLayoutEffect(() => {
    const field = document.activeElement;
    if (!keyboardOpen || field === null || !opensKeyboard(field)) return;
    // Fehlt in manchen Umgebungen (jsdom).
    if (typeof field.scrollIntoView === 'function') field.scrollIntoView({ block: 'nearest' });
  }, [shown, keyboardOpen]);

  return (
    <>
      <div className="shell__live" inert={covered}>
        {stale ? (
          <Note
            title={STALE_TITLE}
            detail={`Stand von ${formatClock(unknownSince, timezone)}. In der Übersicht „Neu laden“ tippen.`}
          />
        ) : null}
        {waiting ? (
          <Note title={waitingText(ringingCount)} detail={quietText}>
            {quietButton}
            <NoteButton
              label="Zur Übersicht"
              className="btn btn--attention"
              onClick={onShowOrders}
              headingRef={headingRef}
            />
          </Note>
        ) : null}
        {sound === 'locked' ? (
          <Note title={SOUND_TITLE}>
            <NoteButton
              label="Ton einschalten"
              className="btn"
              onClick={tone.enable}
              headingRef={headingRef}
              {...SOUND_BUTTON}
            />
          </Note>
        ) : null}
        {sound === 'broken' ? (
          <Note title={SOUND_TITLE} detail="Dieses Gerät kann gerade keinen Ton abspielen." />
        ) : null}
      </div>
      {/* In der Übersicht steht kein Hinweis; der Knopf schwebt dort neben der Leiste und verschiebt nichts. */}
      {view === 'orders' && quietButton !== null ? (
        <div className="quiet" inert={covered}>
          {quietText === undefined ? null : <span className="quiet__text">{quietText}</span>}
          {quietButton}
        </div>
      ) : null}
      <SaidRegion said={live.ordersSaid} silent={covered} />
      <SaidRegion said={live.callbackSaid} silent={covered} />
      <SaidRegion said={staleSaid} silent={covered} />
      <SaidRegion said={soundSaid} silent={covered} />
      <SaidRegion said={live.quietSaid} silent={covered} />
    </>
  );
}
