import type { OrderHistoryResponse } from '@fluvo/schemas';
import { historyLine } from './history-labels';

// Verlauf als Liste in der Reihenfolge des Servers (Reihenfolge im Log): Uhrzeit als <time> mit dem
// Zeitpunkt, Text, Akteur-Art. Fehlen Einträge, steht das vor der Liste, damit der Verlauf nicht als
// vollständig gelesen wird. Ein ganz leerer Verlauf kommt nicht vor (jede Bestellung hat ihre Anlage)
// und wird als Fehler benannt. Für den Inhaber steht statt der Akteur-Art, wer es war (`actors`, ADR 0052).
export function HistoryList({
  history,
  timezone,
  actors,
}: {
  readonly history: OrderHistoryResponse;
  readonly timezone: string;
  // Je Eintrag, wer ihn getan hat, in derselben Reihenfolge; ohne Angabe die Art des Akteurs.
  readonly actors?: readonly string[];
}) {
  const { entries, omitted } = history;
  if (entries.length === 0 && omitted === 0) {
    return <p className="sheet__hint">Kein Verlauf gefunden — bitte melden.</p>;
  }
  return (
    <>
      {omitted > 0 ? (
        <p className="sheet__hint">
          {omitted === 1
            ? 'Verlauf unvollständig: 1 Eintrag kann nicht angezeigt werden.'
            : `Verlauf unvollständig: ${omitted} Einträge können nicht angezeigt werden.`}
        </p>
      ) : null}
      {entries.length > 0 ? (
        // `role="list"`: mit `list-style: none` behalten manche Vorleser die Liste sonst nicht.
        // eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe oben
        <ol className="history" role="list">
          {entries.map((entry, index) => {
            const line = historyLine(entry, timezone);
            return (
              // Die Liste ändert sich nur als Ganzes (neu geladen), nie einzeln umsortiert; Index
              // plus Art und Zeit ist darum ein stabiler Schlüssel, auch bei zwei gleichen Ereignissen.
              <li key={`${index}:${entry.type}:${entry.occurred_at}`}>
                <time dateTime={entry.occurred_at}>{line.time}</time>
                <span>{line.text}</span>
                <span className="history__actor">
                  <span className="visually-hidden">, durch </span>
                  {actors?.[index] ?? line.actor}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
    </>
  );
}
