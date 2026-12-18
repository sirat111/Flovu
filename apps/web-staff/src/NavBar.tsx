import { openCountText } from './callbacks/callback-texts';
import { CalendarIcon, ListIcon, UserIcon } from './icons';
import { withoutReload } from './link-click';
import { AppVersionNote } from './pwa/AppVersionNote';

// Navigationsleiste unten (Baustein NavBar aus bausteine.css, wie prototyp/shared/nav.js): mittig in
// Umschalter-Form, nur Symbole; der Name steht für Vorleser im Element und als Tooltip. Erst die
// Ansichten „Bestellungen“ (`/`) und „Heute“ (`/heute`) als echte Links, daneben die angemeldete Person.
// Die Person führt zum Personenwechsel (dort auch Abmelden) — wie im Prototyp, der im Kopf keinen
// Abmelden-Knopf hat. Auf dem Personenwechsel ist die Person die aktuelle Seite. Im Betreiber-Zugriff (ADR 0075)
// steht dort „Betreiber“ als Text, ohne Handlung und ohne Aussehen eines Knopfs: Es gibt keine Person, zu der
// gewechselt würde.

export interface NavPerson {
  readonly name: string;
  readonly sinceLabel: string;
}

export interface NavBarProps {
  // `null`: die aktuelle Seite hat keinen eigenen Eintrag in der Leiste (etwa „Neue Bestellung“).
  readonly current: 'orders' | 'today' | 'person' | null;
  readonly person: NavPerson | 'operator';
  readonly onSwitchPerson: () => void;
  // Offene Rückrufe der Telefon-KI, gezählt am Eintrag „Bestellungen“ (dort stehen sie); 0 zeigt nichts.
  readonly openCallbacks?: number;
  // Ist ein Rückruf gesetzt, wechselt der Link ohne Neuladen (die Sitzung bleibt im Speicher, die Hülle
  // schreibt die Adresse selbst, ADR 0034); sonst lädt er die Seite wie ein gewöhnlicher Link.
  readonly onShowOrders?: () => void;
  readonly onShowToday?: () => void;
  readonly inert?: boolean;
}

const MAX_COUNT = 99;

export function NavBar({
  current,
  person,
  onSwitchPerson,
  openCallbacks = 0,
  onShowOrders,
  onShowToday,
  inert = false,
}: NavBarProps) {
  return (
    <nav className="nav" aria-label="Ansichten" inert={inert}>
      <div className="seg">
        <a
          className="btn nav__btn"
          href="/"
          title="Bestellungen"
          aria-current={current === 'orders' ? 'page' : undefined}
          onClick={withoutReload(onShowOrders)}
        >
          <ListIcon />
          {openCallbacks === 0 ? null : (
            <span className="nav__count" aria-hidden="true">
              {openCallbacks > MAX_COUNT ? `${MAX_COUNT}+` : openCallbacks}
            </span>
          )}
          <span className="visually-hidden">
            {openCallbacks === 0 ? 'Bestellungen' : `Bestellungen, ${openCountText(openCallbacks)}`}
          </span>
        </a>
        <a
          className="btn nav__btn"
          href="/heute"
          title="Heute"
          aria-current={current === 'today' ? 'page' : undefined}
          onClick={withoutReload(onShowToday)}
        >
          <CalendarIcon />
          <span className="visually-hidden">Heute</span>
        </a>
        {person === 'operator' ? (
          <span className="nav__who">
            <UserIcon />
            <span>Betreiber</span>
          </span>
        ) : (
          <button
            type="button"
            className="btn nav__btn"
            title={`${person.name} · seit ${person.sinceLabel}`}
            aria-current={current === 'person' ? 'page' : undefined}
            onClick={current === 'person' ? undefined : onSwitchPerson}
          >
            <UserIcon />
            <span className="visually-hidden">
              {`${person.name}, angemeldet seit ${person.sinceLabel}. Person wechseln oder abmelden`}
            </span>
          </button>
        )}
      </div>
      <AppVersionNote />
    </nav>
  );
}
