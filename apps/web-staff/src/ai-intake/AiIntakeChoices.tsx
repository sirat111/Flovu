import { useId, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { AiIcon, PhoneIcon, TickIcon } from '../icons';
import { AccessLockToast } from '../operator/AccessLockToast';
import { LockedHere, useBlockedReasonId, useWriteLock } from '../operator/write-lock';
import type { AiIntake } from './use-ai-intake';
import './ai-intake.css';

// Wahl „An“/„Aus“ der KI-Annahme (Prototyp inhaber-ki, Muster `choice`), auf der Inhaber-Seite und in der Annahme
// gleich. Gewählt ist nur, was der Server zuletzt gesagt hat; ohne Stand ist nichts gewählt. Gewählt zeigt ein Häkchen
// statt des Symbols, nie nur eine Farbe. Gesperrt bleibt ein Knopf antippbar und sagt, warum; „Aus“ ist auch ohne Stand frei. Was ein Tipp bewirkt hat,
// steht sichtbar unter der Wahl und wird angesagt; solange umgeschaltet wird, sagt es der gewählte Knopf sichtbar.
// Im Betreiber-Zugriff (ADR 0075) bleibt die Wahl gesperrt; beide Knöpfe verweisen auf den Grund, in der Annahme direkt
// darüber, auf der Inhaber-Seite unter deren Titel. Ein Tipp sagt ihn nur Vorlesern an.

export const AI_INTAKE_TITLE = 'KI-Annahme';
export const SWITCHING_TEXT = 'Wird umgeschaltet …';
export const AI_INTAKE_RULE = 'Nur während der Öffnungszeit. Sonst gehen Anrufe ans Personal.';

function Choice({
  title,
  sub,
  icon,
  on,
  why,
  lockedBy,
  busy,
  target,
  onPress,
}: {
  readonly title: string;
  readonly sub: string;
  readonly icon: ReactNode;
  readonly on: boolean;
  readonly why: string | null;
  // Element mit dem Grund, wenn der Betreiber-Zugriff sperrt.
  readonly lockedBy: string | undefined;
  readonly busy: boolean;
  // Auf diese Wahl wird gerade umgeschaltet.
  readonly target: boolean;
  readonly onPress: () => void;
}) {
  return (
    <button
      type="button"
      className="choice"
      aria-pressed={on}
      aria-disabled={why === null ? undefined : true}
      aria-describedby={lockedBy}
      aria-busy={busy ? true : undefined}
      onClick={onPress}
    >
      <span className="choice__ic">{on ? <TickIcon /> : icon}</span>
      <span className="choice__text">
        <b>{title}</b> <span>{target ? SWITCHING_TEXT : sub}</span>
      </span>
      {why === null || lockedBy !== undefined ? null : (
        <span className="visually-hidden">. Gesperrt. {why}</span>
      )}
    </button>
  );
}

export function AiIntakeChoices({
  intake,
  id,
  head,
  children,
  onKeyDown,
  nameRef,
}: {
  readonly intake: AiIntake;
  readonly id?: string;
  // Gegeben: Der Titel benennt die Fläche nur, ohne Überschrift zu sein (in der Annahme kommt die h1 erst darunter),
  // und ist per Programm fokussierbar.
  readonly nameRef?: Ref<HTMLParagraphElement>;
  // Neben der Überschrift, etwa „Schließen“.
  readonly head?: ReactNode;
  // Über der Wahl, etwa der Zustand als Satz.
  readonly children?: ReactNode;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const headingId = useId();
  const lockId = useId();
  const lock = useWriteLock();
  const lockedBy = useBlockedReasonId(lock, lockId);
  const { load, busy, switching, why, said, switchTo } = intake;
  const on = load.kind === 'ready' ? load.state.switched_on : null;
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur Escape zum Zuklappen der aufgeklappten Fläche, keine eigene Bedienung
    <section className="panel ai-intake" id={id} aria-labelledby={headingId} onKeyDown={onKeyDown}>
      <div className="ai-intake__head">
        {nameRef === undefined ? (
          <h2 id={headingId}>{AI_INTAKE_TITLE}</h2>
        ) : (
          <p id={headingId} ref={nameRef} tabIndex={-1} className="ai-intake__title">
            {AI_INTAKE_TITLE}
          </p>
        )}
        {head}
      </div>
      {children}
      <LockedHere why={lock} id={lockId}>
        <div className="choices choices--2" role="group" aria-labelledby={headingId}>
          <Choice
            title="An"
            sub="KI nimmt Anrufe an"
            icon={<AiIcon />}
            on={on === true}
            why={why.on}
            lockedBy={lockedBy}
            busy={busy}
            target={switching === true}
            onPress={() => switchTo(true)}
          />
          <Choice
            title="Aus"
            sub="nur das Personal"
            icon={<PhoneIcon />}
            on={on === false}
            why={why.off}
            lockedBy={lockedBy}
            busy={busy}
            target={switching === false}
            onPress={() => switchTo(false)}
          />
        </div>
      </LockedHere>
      <p className="panel__hint">{AI_INTAKE_RULE}</p>
      {/* Ab dem ersten Zeichnen da, damit auch die erste Meldung angesagt wird. */}
      <p role="status" className={said?.problem === true ? 'blocked' : 'panel__hint'}>
        {said === null ? null : (
          <span key={said.id} className={said.text === lock ? 'visually-hidden' : undefined}>
            {said.text}
          </span>
        )}
      </p>
      <AccessLockToast said={said} />
    </section>
  );
}
