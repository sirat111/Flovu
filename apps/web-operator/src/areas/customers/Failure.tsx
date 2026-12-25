import type { ReactNode } from 'react';
import { ErrorIcon, WarningIcon } from '../../icons';

// Sichtbare Meldungen mit „Erneut versuchen“. Vorgelesen werden sie über die dauerhafte Live-Region der App; hier steht
// deshalb keine Live-Rolle.

export const RETRY_HINT = 'Bitte erneut versuchen.';
export const STALE = {
  title: 'Der Stand hier ist vielleicht veraltet.',
  text: 'Er ließ sich nach dem Speichern nicht neu laden.',
  recovered: 'Der Stand ist jetzt aktuell.',
} as const;
// `loading`: Er ist noch alt, wird aber gerade neu geladen.
export type Stale = 'no' | 'yes' | 'loading';

function RetryNote({
  className,
  icon,
  title,
  text,
  busy = false,
  onRetry,
}: {
  readonly className: string;
  readonly icon: ReactNode;
  readonly title: string;
  readonly text: string;
  readonly busy?: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <div className="notes op-failure">
      <div className={`note ${className}`}>
        {icon}
        <div>
          <b>{title}</b>
          <span>{text}</span>
        </div>
      </div>
      <button
        type="button"
        className="btn"
        aria-disabled={busy ? true : undefined}
        aria-busy={busy ? true : undefined}
        onClick={() => {
          if (!busy) onRetry();
        }}
      >
        {busy ? 'Wird geladen …' : 'Erneut versuchen'}
      </button>
    </div>
  );
}

// Steht anstelle dessen, was sich nicht laden ließ.
export function Failure({
  title,
  onRetry,
}: {
  readonly title: string;
  readonly onRetry: () => void;
}) {
  return (
    <RetryNote
      className="note--error"
      icon={<ErrorIcon />}
      title={title}
      text={RETRY_HINT}
      onRetry={onRetry}
    />
  );
}

// Steht über einem alten Stand, der sich nach einem Speichern nicht neu laden ließ.
export function StaleNote({
  stale,
  onRetry,
}: {
  readonly stale: Stale;
  readonly onRetry: () => void;
}) {
  if (stale === 'no') return null;
  return (
    <RetryNote
      className="note--warning"
      icon={<WarningIcon />}
      title={STALE.title}
      text={STALE.text}
      busy={stale === 'loading'}
      onRetry={onRetry}
    />
  );
}
