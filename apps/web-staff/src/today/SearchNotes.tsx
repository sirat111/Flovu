import type { IncompleteOrderListItem } from '@fluvo/schemas';
import { NoteIcon } from '../icons';
import { failureTitle } from '../orders/OverviewNotes';
import type { DaySearchStatus } from './use-day-search';

// Hinweise zur Suche: eine Rufnummer, die der Server nicht durchsuchen konnte (die lokale Suche gilt
// weiter) oder die er noch sucht; eine Suche über eine gekürzte Liste; Treffer, die nur unter „Bitte
// ansehen“ stehen; Treffer, die neuer sind als die geladene Liste. Nur Nummern, nie der Suchbegriff
// oder andere Personendaten. Angesagt werden sie über die Live-Region der Seite, nicht hier.

function Note({ title, detail }: { readonly title: string; readonly detail: string }) {
  return (
    <div className="note note--warning">
      <NoteIcon />
      <div>
        <b>{title}</b>
        <span>{detail}</span>
      </div>
    </div>
  );
}

export function SearchNotes({
  incompleteHits,
  unknownServerHits,
  truncated,
  status,
  hasHits,
}: {
  readonly incompleteHits: readonly IncompleteOrderListItem[];
  readonly unknownServerHits: number;
  // Liste oder Server-Suche waren gekürzt: ein Treffer kann fehlen.
  readonly truncated: boolean;
  readonly status: DaySearchStatus;
  // Es gibt schon Treffer in der Liste (sonst sagt der Leertext, dass gesucht wird).
  readonly hasHits: boolean;
}) {
  const offline = status.kind === 'offline' ? status.failure : null;
  const waitSeconds = status.kind === 'rate_limited' ? status.retryAfterSeconds : null;
  // Erst wenn die Anfrage unterwegs ist (nach dem Entprellen), damit der Hinweis beim Tippen nicht
  // flackert.
  const stillSearching = status.kind === 'searching' && status.sent && hasHits;
  if (
    incompleteHits.length === 0 &&
    unknownServerHits === 0 &&
    !truncated &&
    offline === null &&
    waitSeconds === null &&
    !stillSearching
  ) {
    return null;
  }
  const numbers = incompleteHits.map((item) => item.order_number).join(', ');
  return (
    <div className="notes">
      {offline !== null ? (
        <Note
          title={`Rufnummer nicht durchsucht — ${failureTitle(offline)}`}
          detail="Nummer, Name und Straße sind durchsucht."
        />
      ) : null}
      {waitSeconds !== null ? (
        <Note
          title={`Suche nach Rufnummer kurz gebremst — in ${waitSeconds} Sekunden erneut`}
          detail="Nummer, Name und Straße sind durchsucht."
        />
      ) : null}
      {stillSearching ? (
        <div className="note note--info">
          <NoteIcon />
          <div>
            <b>Rufnummer wird noch gesucht …</b>
            <span>Treffer zu Nummer, Name und Straße stehen schon da.</span>
          </div>
        </div>
      ) : null}
      {truncated ? (
        <Note
          title="Liste gekürzt — Suche unvollständig"
          detail="Ältere Bestellungen von heute sind ausgeblendet und nicht durchsucht."
        />
      ) : null}
      {unknownServerHits > 0 ? (
        <Note
          title="Treffer ist neuer als die Liste — Neu laden"
          detail="Zur Rufnummer gibt es eine Bestellung, die nach dem letzten Laden dazukam."
        />
      ) : null}
      {incompleteHits.length > 0 ? (
        <Note
          title={`Treffer unter „Bitte ansehen“: Bestellung ${numbers}`}
          detail={
            incompleteHits.length === 1
              ? 'Sie ist unvollständig gespeichert und steht deshalb nicht in der Liste.'
              : 'Sie sind unvollständig gespeichert und stehen deshalb nicht in der Liste.'
          }
        />
      ) : null}
    </div>
  );
}
