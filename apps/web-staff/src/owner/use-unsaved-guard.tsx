import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import { ConfirmSheet } from '../new-order/ConfirmSheet';
import { useInputHold, useWorkHold } from '../pwa/work-holds';
import { useOwnerSheetEntry } from './owner-sheet-history';

// Getipptes geht nicht verloren: der eine Weg, auf dem ein Blatt im Inhaber-Bereich schließt. Jedes Blatt sagt, ob in ihm
// etwas geändert ist (`dirty`); dann fragt jedes Verlassen erst nach (Tipp daneben, Escape, „Zurück“, Zurück-Taste, ein
// Knopf, der woanders hinführt). „Weiter bearbeiten“ ist die Haupthandlung, der Fokus geht dorthin zurück, wo er war.
// Ohne Änderung schließt das Blatt sofort. Auch Blätter ohne Eingabe benutzen ihn (`dirty: false`): Escape und
// Zurück-Taste verhalten sich dann überall gleich. `owner-sheets-guarded.test.ts` prüft, dass keins fehlt.
//
// - Während gespeichert wird (`saving`), fragt nichts nach: Dann gilt das bisherige Verhalten des Blatts. Ungespeichert
//   ist die Eingabe trotzdem; endet der Betreiber-Zugriff dabei, sagt es seine Endseite.
// - Escape und Zurück-Taste sind ein Schritt zurück: zuerst ein offenes inneres Formular (`step`, `useInnerForm`), dann
//   das Blatt. Schleier und „Zurück“ schließen das ganze Blatt samt innerem Formular.
// - Die Rückfrage liegt als eigene Ebene über dem Blatt. Das Blatt bleibt stehen, wird aber `inert` (`asking`), und seine
//   Eingabe bleibt damit, wie sie ist.

// Ein inneres Formular: ob es offen ist, womit es schließt und ob dabei Getipptes verloren ginge.
export interface InnerStep {
  readonly open: boolean;
  readonly dirty: boolean;
  readonly saving?: boolean;
  readonly cancel: () => void;
}

interface InnerForms {
  // Führt `run` aus; ist etwas geändert, erst nach „Verwerfen“.
  readonly leave: (changed: boolean, run: () => void) => void;
  readonly add: (step: () => InnerStep) => () => void;
}

const InnerFormsContext = createContext<InnerForms | null>(null);

export interface UnsavedGuard {
  // Schleier und „Zurück“.
  readonly close: () => void;
  readonly leave: (changed: boolean, run: () => void) => void;
  // Die Rückfrage ist offen: Das Blatt darunter ist `inert`.
  readonly asking: boolean;
  // Neben dem Blatt gezeichnet, nicht darin.
  readonly question: ReactNode;
  readonly inner: InnerForms;
}

interface UnsavedGuardOptions {
  // Steht das Blatt gerade da; nur nötig, wo die Seite ihr Blatt selbst zeichnet.
  readonly open?: boolean;
  // Etwas im Blatt ist geändert und noch nicht gespeichert.
  readonly dirty: boolean;
  readonly saving?: boolean;
  readonly onClose: () => void;
  // Inneres Formular derselben Komponente.
  readonly step?: InnerStep;
}

const NO_STEP: InnerStep = { open: false, dirty: false, cancel: () => undefined };

export function useUnsavedGuard({
  open = true,
  dirty: typed,
  saving = false,
  onClose,
  step = NO_STEP,
}: UnsavedGuardOptions): UnsavedGuard {
  const dirty = typed && !saving;
  const stepDirty = step.dirty && step.saving !== true;
  // Was nach „Verwerfen“ passiert; `null`: keine Rückfrage offen.
  const [pending, setPending] = useState<{ readonly run: () => void } | null>(null);
  // Schließt die Seite ihr Blatt, während gefragt wird, ist auch die Frage erledigt.
  if (!open && pending !== null) setPending(null);
  const asking = open && pending !== null;
  const innerRef = useRef<(() => InnerStep)[]>([]);
  // Zuletzt bedientes Element und sein Blatt; ein Tipp daneben nimmt den Fokus vorher weg.
  const lastFocusRef = useRef<{ readonly target: HTMLElement; readonly sheet: Element | null }>(
    null,
  );
  const latest = useRef({ asking, dirty, onClose, step: { ...step, dirty: stepDirty } });
  useLayoutEffect(() => {
    latest.current = { asking, dirty, onClose, step: { ...step, dirty: stepDirty } };
  });

  useWorkHold(open && dirty);
  useInputHold(open && (typed || step.dirty));

  const leave = useCallback((changed: boolean, run: () => void) => {
    if (latest.current.asking) return;
    if (changed) setPending({ run });
    else run();
  }, []);

  const innerStep = useCallback(
    () =>
      [latest.current.step, ...innerRef.current.map((read) => read())].find((found) => found.open),
    [],
  );

  const close = useCallback(() => {
    const now = latest.current;
    leave(now.dirty || innerStep()?.dirty === true, now.onClose);
  }, [innerStep, leave]);

  const resume = useCallback(() => {
    // Sofort gezeichnet: Vorher ist das Blatt noch `inert` und nimmt keinen Fokus an.
    flushSync(() => setPending(null));
    const last = lastFocusRef.current;
    // Ist das Element inzwischen weg (die Liste lud neu), steht der Fokus wenigstens im Blatt.
    if (last?.target.isConnected === true) last.target.focus();
    else last?.sheet?.querySelector<HTMLElement>('.sheet__close')?.focus();
  }, []);

  const discard = () => {
    const run = pending?.run;
    flushSync(() => setPending(null));
    run?.();
  };

  const stepBack = useCallback(() => {
    if (latest.current.asking) {
      resume();
      return;
    }
    const inner = innerStep();
    if (inner === undefined) close();
    else leave(inner.dirty, inner.cancel);
  }, [close, innerStep, leave, resume]);

  useOwnerSheetEntry(open, stepBack);

  // Der Hörer hängt vor dem der Rückfrage: Ist sie offen, gehört Escape ihr.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !latest.current.asking) stepBack();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, stepBack]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const onFocusIn = (event: FocusEvent) => {
      if (!latest.current.asking && event.target instanceof HTMLElement) {
        const { target } = event;
        lastFocusRef.current = { target, sheet: target.closest('[role="dialog"]') };
      }
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [open]);

  const inner = useMemo<InnerForms>(
    () => ({
      leave,
      add: (read) => {
        innerRef.current.push(read);
        return () => {
          innerRef.current = innerRef.current.filter((entry) => entry !== read);
        };
      },
    }),
    [leave],
  );

  return {
    close,
    leave,
    asking,
    question: asking ? (
      <div className="over-sheet">
        <ConfirmSheet
          title="Eingabe verwerfen?"
          confirmLabel="Verwerfen"
          backLabel="Weiter bearbeiten"
          primary="back"
          onConfirm={discard}
          onBack={resume}
        >
          <p className="sheet__hint">Was du hier eingetragen hast, geht verloren.</p>
        </ConfirmSheet>
      </div>
    ) : null,
    inner,
  };
}

// Um den Inhalt eines Blatts, in dem Abschnitte eigene Formulare öffnen (`useInnerForm`).
export function InnerFormsProvider({
  guard,
  children,
}: {
  readonly guard: UnsavedGuard;
  readonly children: ReactNode;
}) {
  return <InnerFormsContext.Provider value={guard.inner}>{children}</InnerFormsContext.Provider>;
}

// Formular in einem Abschnitt des Blatts. Die Rückgabe ist sein „Abbrechen“: Es fragt nach wie das Blatt.
export function useInnerForm({ dirty: typed, saving = false, ...form }: InnerStep): () => void {
  const inner = useContext(InnerFormsContext);
  const step: InnerStep = { ...form, dirty: typed && !saving };
  useInputHold(step.open && typed);
  const stepRef = useRef(step);
  useLayoutEffect(() => {
    stepRef.current = step;
  });
  useLayoutEffect(() => inner?.add(() => stepRef.current), [inner]);
  return () => {
    if (!step.open) return;
    if (inner === null) step.cancel();
    else inner.leave(step.dirty, step.cancel);
  };
}
