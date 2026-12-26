import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { guardLeaving } from './router';
import { hasUnsavedInput } from './unsaved-input';

// Rückfrage der Hülle. Vor allem, bevor Getipptes verschwindet: Jeder Seitenwechsel, die Zurück-Taste, „Abmelden“ und
// „Abbrechen“ in einem Formular kommen hier vorbei; dann ist „Weiter bearbeiten“ die Haupthandlung. Eine Seite kann auch
// selbst fragen (`ask`), bevor sie etwas sendet. Escape, ein Klick daneben und ein zweites Zurück heißen immer: nichts
// tun. Die Seite bleibt darunter stehen, wie sie ist, und ist so lange `inert`.

export interface Question {
  readonly title: string;
  readonly text: string;
  // Führt aus, wonach gefragt wird.
  readonly go: string;
  readonly back: string;
  readonly primary: 'go' | 'back';
}

// Abmelden ist mehr als ein Seitenwechsel: Wer nach dem Klick weggeht, muss lesen, dass er noch angemeldet ist.
type Goal = 'page' | 'sign-out';
const DISCARD = {
  title: 'Eingabe verwerfen?',
  back: 'Weiter bearbeiten',
  primary: 'back',
} as const;
const QUESTIONS: Readonly<Record<Goal, Question>> = {
  page: { ...DISCARD, text: 'Was du hier eingetragen hast, geht verloren.', go: 'Verwerfen' },
  'sign-out': {
    ...DISCARD,
    text: 'Du bist noch angemeldet. Beim Abmelden geht verloren, was du hier eingetragen hast.',
    go: 'Verwerfen und abmelden',
  },
};

interface Pending {
  readonly run: () => void;
  readonly question: Question;
  // Wo der Fokus stand; dorthin kehrt er zurück.
  readonly focused: HTMLElement | null;
}

export interface LeaveQuestion {
  // Führt aus, was Getipptes verwirft; ist etwas geändert, erst nach „Verwerfen“.
  readonly leave: (changed: boolean, run: () => void, goal?: Goal) => void;
  // Führt aus, wonach gefragt wird, sobald es bestätigt ist.
  readonly ask: (question: Question, run: () => void) => void;
  readonly asking: boolean;
  // Neben der gesperrten Seite gezeichnet, nicht darin.
  readonly question: ReactNode;
}

function focusedElement(): HTMLElement | null {
  const { activeElement } = document;
  return activeElement instanceof HTMLElement && activeElement !== document.body
    ? activeElement
    : null;
}

// `focusHeading`: Ziel für den Fokus, wenn vorher nichts fokussiert war.
export function useLeaveQuestion(focusHeading: () => void): LeaveQuestion {
  const [pending, setPending] = useState<Pending | null>(null);
  const latest = useRef(pending);
  useLayoutEffect(() => {
    latest.current = pending;
  });

  const close = useCallback((): void => {
    const focused = latest.current?.focused;
    // Sofort gezeichnet: Vorher ist die Seite noch `inert` und nimmt keinen Fokus an.
    flushSync(() => setPending(null));
    if (focused?.isConnected === true) focused.focus();
    else focusHeading();
  }, [focusHeading]);

  const ask = useCallback((question: Question, run: () => void): void => {
    setPending({ run, question, focused: focusedElement() });
  }, []);
  const leave = useCallback(
    (changed: boolean, run: () => void, goal: Goal = 'page'): void => {
      if (changed) ask(QUESTIONS[goal], run);
      else run();
    },
    [ask],
  );

  useLayoutEffect(
    () =>
      guardLeaving({
        blocks: () => latest.current !== null || hasUnsavedInput(),
        ask: (later) => {
          if (latest.current === null) leave(true, later);
          else close();
        },
      }),
    [close, leave],
  );

  const confirm = (): void => {
    close();
    pending?.run();
  };

  return {
    leave,
    ask,
    asking: pending !== null,
    question:
      pending === null ? null : (
        <QuestionSheet question={pending.question} onGo={confirm} onBack={close} />
      ),
  };
}

function QuestionSheet({
  question: { title, text, go, back, primary },
  onGo,
  onBack,
}: {
  readonly question: Question;
  readonly onGo: () => void;
  readonly onBack: () => void;
}) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const secondRef = useRef<HTMLButtonElement>(null);
  const goes = { label: go, run: onGo };
  const stays = { label: back, run: onBack };
  const [first, second] = primary === 'go' ? [goes, stays] : [stays, goes];

  // Auf der Überschrift: Der Vorleser sagt die Frage an, und ein wiederholtes Enter löst nichts aus.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') onBack();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onBack]);

  // Tab kreist zwischen den beiden Knöpfen, sonst fiele der Fokus aus der Seite.
  const keepFocusInside = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab') return;
    const onLast = document.activeElement === secondRef.current;
    if (event.shiftKey === onLast) return;
    event.preventDefault();
    (event.shiftKey ? secondRef : firstRef).current?.focus();
  };

  // Der zweite Klick eines Doppelklicks trifft die Frage, bevor jemand sie gelesen hat.
  const once =
    (run: () => void) =>
    (event: MouseEvent): void => {
      if (event.detail <= 1) run();
    };

  return (
    <>
      <div className="scrim" aria-hidden="true" onClick={once(onBack)} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs, keine eigene Bedienung */}
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        onKeyDown={keepFocusInside}
      >
        <div className="sheet__head">
          <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1}>
            {title}
          </h2>
        </div>
        <p className="op-quiet" id={`${id}-text`}>
          {text}
        </p>
        <div className="sheet__actions">
          <button
            type="button"
            ref={firstRef}
            className="btn btn--primary btn--big"
            onClick={once(first.run)}
          >
            {first.label}
          </button>
          <div className="secondary">
            <button type="button" ref={secondRef} className="btn" onClick={once(second.run)}>
              {second.label}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
