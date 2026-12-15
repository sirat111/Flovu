import { ErrorIcon } from '../../icons';

// Sichtbare Fehlermeldung mit „Erneut versuchen“. Vorgelesen wird sie über die dauerhafte Live-Region der App; hier
// steht deshalb keine Live-Rolle.
export function Failure({
  title,
  onRetry,
}: {
  readonly title: string;
  readonly onRetry: () => void;
}) {
  return (
    <div className="notes op-failure">
      <div className="note note--error">
        <ErrorIcon />
        <div>
          <b>{title}</b>
          <span>{RETRY_HINT}</span>
        </div>
      </div>
      <button type="button" className="btn" onClick={onRetry}>
        Erneut versuchen
      </button>
    </div>
  );
}

export const RETRY_HINT = 'Bitte erneut versuchen.';
