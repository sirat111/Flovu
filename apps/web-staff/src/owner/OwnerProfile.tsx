import { useEffect, useId, useRef, useState } from 'react';
import type { ThemeChoice } from '@fluvo/schemas';
import { BackIcon, TickIcon, UserIcon } from '../icons';
import { withoutReload } from '../link-click';
import { applyThemeChoice, readThemeChoice, saveThemeChoice } from '../theme';
import { pathForOwnerView } from '../view-url';
import type { OwnerLeave } from './owner-leave';

// Profil des Inhabers (Prototyp inhaber-profil), Ziel des Personen-Symbols in der Leiste: wer angemeldet ist, das
// Thema dieses Geräts, Abmelden. Abmelden nimmt denselben Weg wie das Logo: erst wenn der Server die Sitzung
// beendet hat, geht es zur Wahl; scheitert es, sagt der Rahmen das (ADR 0050 Punkt 5).
//
// Im Betreiber-Zugriff (ADR 0075) steht statt der Person der Zugriff da, ohne Abmelden (beendet wird im Balken), und
// das Thema gilt nur bis zum Neuladen: Auf dem Rechner wird nichts gelesen oder abgelegt.

export interface OwnerProfileProps {
  readonly name: string;
  // Betreiber im Betrieb statt einer Person des Restaurants.
  readonly operator?: boolean;
  readonly restaurantName: string;
  readonly leave: OwnerLeave;
  readonly onLeave: () => void;
  readonly onShowOverview: () => void;
}

const THEMES: readonly (readonly [ThemeChoice, string])[] = [
  ['auto', 'Auto'],
  ['light', 'Hell'],
  ['dark', 'Dunkel'],
];

// Ein Wechsel ohne Übergänge (tokens.css, `.theme-switching`), damit nicht jede Fläche einzeln umblendet.
function switchTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  applyThemeChoice(choice, root);
  requestAnimationFrame(() =>
    requestAnimationFrame(() => root.classList.remove('theme-switching')),
  );
}

// Ohne gelesene Wahl gilt, was gerade an der Wurzel steht.
function shownTheme(): ThemeChoice {
  const current = document.documentElement.dataset['theme'];
  return current === 'light' || current === 'dark' ? current : 'auto';
}

export function OwnerProfile({
  name,
  operator = false,
  restaurantName,
  leave,
  onLeave,
  onShowOverview,
}: OwnerProfileProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = useId();
  const [theme, setTheme] = useState<ThemeChoice>(operator ? shownTheme : readThemeChoice);
  const [notSaved, setNotSaved] = useState(false);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const choose = (choice: ThemeChoice) => {
    setTheme(choice);
    switchTheme(choice);
    if (!operator) setNotSaved(!saveThemeChoice(choice));
  };

  const leaving = leave === 'pending';
  const role = operator ? 'Betreiber' : 'Inhaber';
  // Heißt die Person selbst „Inhaber“, stünde das Wort sonst zweimal untereinander.
  const roleShown = name !== role;
  const personId = `${ids}-person`;
  const themeId = `${ids}-theme`;
  const themeHintId = `${ids}-theme-hint`;

  return (
    <div className="owner-page">
      <main className="page">
        <div className="page__title">
          <a
            className="btn page__back"
            href={pathForOwnerView('overview')}
            onClick={withoutReload(onShowOverview)}
          >
            <BackIcon />
            Übersicht
          </a>
          <h1 ref={headingRef} tabIndex={-1}>
            Profil
          </h1>
        </div>
        <div className="page__grid">
          <section className="panel" aria-labelledby={personId}>
            <h2 id={personId}>Angemeldet</h2>
            <div className="setrow setrow--icon">
              <span className="setrow__ic">
                <UserIcon />
              </span>
              <div className="setrow__main">
                <b>{name}</b>
                <span>{roleShown ? `${role} · ${restaurantName}` : restaurantName}</span>
              </div>
            </div>
            {operator ? null : (
              <div>
                {/* Während das Abmelden läuft, zählt ein weiterer Tipp nicht; der Knopf bleibt fokussierbar. */}
                <button
                  type="button"
                  className="btn"
                  aria-busy={leaving ? true : undefined}
                  aria-disabled={leaving ? true : undefined}
                  onClick={leaving ? undefined : onLeave}
                >
                  Abmelden
                </button>
              </div>
            )}
          </section>
          <section className="panel" aria-labelledby={themeId}>
            <h2 id={themeId}>Thema</h2>
            <div
              className="seg"
              role="group"
              aria-labelledby={themeId}
              aria-describedby={themeHintId}
            >
              {THEMES.map(([choice, label]) => (
                <button
                  key={choice}
                  type="button"
                  className="btn"
                  aria-pressed={theme === choice}
                  onClick={() => choose(choice)}
                >
                  {theme === choice ? <TickIcon /> : null}
                  {label}
                </button>
              ))}
            </div>
            <p className="panel__hint" id={themeHintId}>
              {operator ? 'Gilt nur bis zum Neuladen.' : 'Gilt nur für dieses Gerät.'}
            </p>
            {/* Die Ansage-Region steht ab dem ersten Zeichnen, sonst sagt ein Vorleser die erste Meldung nicht an. */}
            <p className={notSaved ? 'panel__hint' : 'visually-hidden'} role="status">
              {notSaved ? 'Dieses Gerät merkt sich das Thema nicht. Es gilt bis zum Neuladen.' : ''}
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
