import { useId } from 'react';
import type { ArchivedMenuItem } from '@fluvo/schemas';
import { ActButton } from './ActButton';
import { pricesText } from './menu-text';

// Abschnitt „Von der Karte genommen“ (Prototyp inhaber-speisekarte): zugeklappt nur mit der Anzahl, aufgeklappt je
// Gericht Nummer, Name, Preise, Tag und „Wiederherstellen“; ein Gericht ohne Preis (seine Größen wurden entfernt, ADR
// 0054) bekommt erst einen („Preis eintragen“) und kommt dann zurück. Der Kopf mit dem Knopf bleibt immer stehen, damit
// der Fokus nach dem Wiederherstellen einen Platz hat.

export const ARCHIVE_TOGGLE_KEY = 'archtoggle';

export type ArchivedState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly items: readonly ArchivedMenuItem[] };

function dayOf(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('de-DE', {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
    timeZone: timezone,
  }).format(new Date(iso));
}

export function ArchivedPanel({
  state,
  shown,
  timezone,
  why,
  onToggle,
  onRestore,
  onPrice,
  onBlocked,
}: {
  readonly state: ArchivedState;
  readonly shown: boolean;
  readonly timezone: string;
  readonly why: string | null;
  readonly onToggle: () => void;
  readonly onRestore: (item: ArchivedMenuItem) => void;
  readonly onPrice: (item: ArchivedMenuItem) => void;
  readonly onBlocked: (why: string) => void;
}) {
  const headingId = useId();
  const items = state.kind === 'ready' ? state.items : [];
  return (
    <section className="panel" aria-labelledby={headingId}>
      <div className="panel__head">
        <h2 id={headingId}>Von der Karte genommen</h2>
        {state.kind === 'ready' ? (
          <button
            type="button"
            className="btn"
            data-focus-key={ARCHIVE_TOGGLE_KEY}
            aria-expanded={shown}
            onClick={onToggle}
          >
            {shown ? 'Zuklappen' : `Ansehen (${items.length})`}
          </button>
        ) : null}
      </div>
      {state.kind === 'failed' ? (
        <p className="panel__hint" role="status">
          Die Liste lädt gerade nicht. Sie kommt mit dem nächsten Laden der Karte.
        </p>
      ) : null}
      {state.kind === 'ready' && shown ? (
        items.length === 0 ? (
          <p className="panel__hint">Nichts von der Karte genommen.</p>
        ) : (
          <>
            <ul className="setrows">
              {items.map((item) => (
                <li className="setrow" key={item.id}>
                  <div className="setrow__main">
                    <b>
                      {item.item_number === null ? item.name : `${item.item_number} · ${item.name}`}
                    </b>
                    <span>
                      {item.variants.length === 0
                        ? 'Ohne Preis: Erst einen eintragen, dann kommt es zurück.'
                        : pricesText(item.variants)}
                    </span>
                    <span>{`Von der Karte genommen am ${dayOf(item.archived_at, timezone)}`}</span>
                  </div>
                  <div className="setrow__acts">
                    {item.variants.length === 0 ? (
                      <ActButton
                        label="Preis eintragen"
                        srLabel={item.name}
                        popup
                        why={why}
                        focusKey={`price-${item.id}`}
                        counts={() => true}
                        onBlocked={onBlocked}
                        onPress={() => onPrice(item)}
                      />
                    ) : (
                      <ActButton
                        label="Wiederherstellen"
                        srLabel={item.name}
                        why={why}
                        focusKey={`restore-${item.id}`}
                        counts={() => true}
                        onBlocked={onBlocked}
                        onPress={() => onRestore(item)}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <p className="panel__hint">Preise und Größen bleiben gespeichert.</p>
          </>
        )
      ) : null}
    </section>
  );
}
