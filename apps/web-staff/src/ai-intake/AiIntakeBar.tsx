import { useEffect, useRef, type KeyboardEvent, type Ref } from 'react';
import { AiIcon, NoteIcon, PhoneIcon } from '../icons';
import { AI_INTAKE_TITLE, AiIntakeChoices } from './AiIntakeChoices';
import { aiIntakeText } from './ai-intake-text';
import { useRetry, type AiIntake, type AiIntakeLoad } from './use-ai-intake';

// Schalter der KI-Annahme in der Annahme (FA-13: Annahme darf schalten). Der Prototyp der Übersicht hat dafür keinen
// Platz; der Kopf trägt schon den kleinen Status „Offline“. Daneben steht deshalb ein ruhiger Status mit Wort und
// Symbol, der eine Fläche mit „An“/„Aus“ unter dem Kopf auf- und zuklappt (kein Blatt: nichts wird verdeckt, die
// Bestellungen bleiben bedienbar). Ein- und Ausschalten gehen ohne Rückfrage. Die Fläche liegt über der h1 der
// Ansicht und ist deshalb nur benannt, keine Überschrift; beim Aufklappen kommt der Fokus auf ihren Namen. „Heute“ für
// die Wiederöffnung ist der Tag laut Server zur Zeit des gelesenen Stands.

export function aiIntakeShort(load: AiIntakeLoad, timezone: string): string {
  if (load.kind === 'loading') return 'KI: lädt';
  if (load.kind === 'failed') return 'KI: Stand unklar';
  return aiIntakeText(load.state, timezone, load.loadedAt.getTime()).short;
}

function ChipIcon({ load }: { readonly load: AiIntakeLoad }) {
  if (load.kind !== 'ready') return <NoteIcon />;
  return load.state.decision === 'active' ? <AiIcon /> : <PhoneIcon />;
}

export function AiIntakeChip({
  intake,
  timezone,
  open,
  panelId,
  chipRef,
  onToggle,
}: {
  readonly intake: AiIntake;
  readonly timezone: string;
  readonly open: boolean;
  readonly panelId: string;
  readonly chipRef: Ref<HTMLButtonElement>;
  readonly onToggle: () => void;
}) {
  return (
    <button
      ref={chipRef}
      type="button"
      className="btn top__ai"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={onToggle}
    >
      <ChipIcon load={intake.load} />
      {/* Der Leerschritt steht außerhalb: in den Namen kommt er so verlässlich. */}
      <span className="visually-hidden">{AI_INTAKE_TITLE}:</span>{' '}
      {aiIntakeShort(intake.load, timezone)}
    </button>
  );
}

export function AiIntakeBar({
  intake,
  timezone,
  panelId,
  inert,
  onClose,
}: {
  readonly intake: AiIntake;
  readonly timezone: string;
  readonly panelId: string;
  readonly inert: boolean;
  readonly onClose: () => void;
}) {
  const { load } = intake;
  const titleRef = useRef<HTMLParagraphElement>(null);
  const retry = useRetry(intake, titleRef);
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  const text =
    load.kind === 'ready' ? aiIntakeText(load.state, timezone, load.loadedAt.getTime()) : null;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    onClose();
  };
  return (
    <div className="ai-intake--bar" inert={inert}>
      <AiIntakeChoices
        intake={intake}
        id={panelId}
        nameRef={titleRef}
        onKeyDown={onKeyDown}
        head={
          <button type="button" className="btn" onClick={onClose}>
            Schließen
          </button>
        }
      >
        {text === null ? (
          <div className="ai-intake__now">
            {load.kind === 'loading' ? (
              <span className="panel__hint">Einen Moment…</span>
            ) : (
              <>
                <b>Der Stand der KI lädt gerade nicht.</b>
                {intake.why.off === null ? (
                  <span className="panel__hint">Ausschalten geht trotzdem.</span>
                ) : null}
                <div>
                  <button type="button" className="btn" onClick={retry}>
                    Erneut versuchen
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="ai-intake__now">
            <b>{text.title}</b>
            <span className="panel__hint">{text.detail}</span>
            {load.kind === 'ready' && load.reloadFailed ? (
              <span className="blocked">
                Neu laden hat nicht geklappt. Der Stand kann veraltet sein.
              </span>
            ) : null}
          </div>
        )}
      </AiIntakeChoices>
    </div>
  );
}
