import { useEffect, type Ref } from 'react';
import type { SessionInfo } from '@fluvo/schemas';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { OutageNote } from '../connectivity/OutageNote';
import { Brand, DocumentIcon, HomeIcon, ListIcon, NoteIcon } from '../icons';

// Bereichswahl (ADR 0050 Punkt 4, Prototyp bereichswahl): fester Einstieg jedes Geräts, der Tipp aufs Logo führt
// hierher. Die Wahl gibt keine Rechte und fragt keinen Server: Danach kommen Person und PIN, nur die Annahme
// mit einer noch aktiven Sitzung führt ohne PIN zurück. Gesperrte Kacheln bleiben antippbar und nennen den Grund.

export interface DeniedNote {
  readonly name: string;
  // Das Abmelden scheiterte: Die Person ist weiter in der Annahme angemeldet, und das steht hier.
  readonly stillSignedIn: boolean;
}

function offlineWhy(connection: ConnectionStatus): string {
  return connection === 'degraded'
    ? 'Erst wieder, wenn der Server antwortet'
    : 'Erst wieder mit Internet';
}

function Tile({
  title,
  detail,
  why,
  icon,
  onChoose,
  onBlocked,
}: {
  readonly title: string;
  readonly detail: string;
  readonly why: string | null;
  readonly icon: React.ReactNode;
  readonly onChoose: () => void;
  readonly onBlocked: () => void;
}) {
  return (
    <button
      type="button"
      className="choice"
      aria-disabled={why === null ? undefined : true}
      onClick={why === null ? onChoose : onBlocked}
    >
      <span className="choice__ic">{icon}</span>
      <span className="choice__text">
        <b>{title}</b>
        <span>{why ?? detail}</span>
      </span>
      {why === null ? null : <span className="visually-hidden">. Gesperrt.</span>}
    </button>
  );
}

export function AreaChoice({
  active,
  denied,
  connection,
  openInputs,
  headingRef,
  deniedRef,
  onAnnahme,
  onOwner,
  onBlocked,
}: {
  readonly active: SessionInfo | null;
  readonly denied: DeniedNote | null;
  readonly connection: ConnectionStatus;
  readonly openInputs: number;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly deniedRef: Ref<HTMLDivElement>;
  readonly onAnnahme: () => void;
  readonly onOwner: () => void;
  readonly onBlocked: () => void;
}) {
  const offline = isOffline(connection);
  const showNotes = connection !== 'online' || openInputs > 0 || denied !== null;

  useEffect(() => {
    document.title = 'Bereich wählen · fluvo';
    return () => {
      document.title = 'fluvo';
    };
  }, []);

  return (
    <main className="area-choice">
      <header className="area-choice__head">
        <Brand area={null} />
        {active === null ? null : <p className="area-choice__place">{active.restaurant.name}</p>}
        <h1 ref={headingRef} tabIndex={-1}>
          Wähle deinen Bereich
        </h1>
      </header>
      {showNotes ? (
        <div className="notes">
          {denied === null ? null : (
            // Fokusziel, keine Live-Region: beides zusammen würde den Hinweis doppelt ansagen.
            <div
              className="note note--error"
              role="group"
              aria-labelledby="denied-note-title"
              ref={deniedRef}
              tabIndex={-1}
            >
              <NoteIcon />
              <div>
                <b id="denied-note-title">Zugang verweigert.</b>
                <span>
                  {denied.stillSignedIn
                    ? `Der Inhaberbereich ist nur für den Inhaber. ${denied.name} ist weiter in der Annahme angemeldet.`
                    : `Der Inhaberbereich ist nur für den Inhaber. ${denied.name} ist abgemeldet.`}
                </span>
              </div>
            </div>
          )}
          <OutageNote connection={connection} />
          {openInputs > 0 ? (
            <div className="note note--info">
              <DocumentIcon />
              <div>
                <b>
                  {openInputs === 1
                    ? '1 offene Eingabe bleibt erhalten.'
                    : `${openInputs} offene Eingaben bleiben erhalten.`}
                </b>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <nav className="choices choices--2" aria-label="Bereich">
        <Tile
          title="Annahme"
          detail={
            active === null ? 'Bestellungen annehmen' : `${active.user.display_name} ist angemeldet`
          }
          why={offline && active === null ? offlineWhy(connection) : null}
          icon={<ListIcon />}
          onChoose={onAnnahme}
          onBlocked={onBlocked}
        />
        <Tile
          title="Inhaber"
          detail="Karte, Zeiten, Tagesabschluss"
          why={offline ? offlineWhy(connection) : null}
          icon={<HomeIcon />}
          onChoose={onOwner}
          onBlocked={onBlocked}
        />
      </nav>
      {offline ? null : (
        <p className="area-choice__hint">
          {active === null
            ? 'Danach tippst du deinen Namen und deine PIN.'
            : 'Für den Inhaber-Bereich tippst du danach Namen und PIN.'}
        </p>
      )}
    </main>
  );
}
