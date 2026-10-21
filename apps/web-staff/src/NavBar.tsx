import type { MouseEvent } from 'react';
import { ComingSoon } from './ComingSoon';
import { CalendarIcon, ListIcon, UserIcon } from './icons';

// Navigationsleiste unten (Baustein NavBar aus bausteine.css, wie prototyp/shared/nav.js): mittig in
// Umschalter-Form, nur Symbole; der Name steht für Vorleser im Element und als Tooltip. Erst die
// Ansichten, daneben die angemeldete Person. „Heute“ ist noch nicht gebaut und steht deshalb als
// „kommt bald“ da. Die Person führt zum Personenwechsel (dort auch Abmelden) — wie im Prototyp, der
// im Kopf keinen Abmelden-Knopf hat. Auf dem Personenwechsel ist die Person die aktuelle Seite.

export interface NavPerson {
  readonly name: string;
  readonly sinceLabel: string;
}

export interface NavBarProps {
  readonly current: 'orders' | 'person';
  readonly person: NavPerson;
  readonly onSwitchPerson: () => void;
  // Ist es gesetzt, führt „Bestellungen“ ohne Neuladen zurück (die Sitzung bleibt im Speicher).
  readonly onShowOrders?: () => void;
  readonly inert?: boolean;
}

export function NavBar({
  current,
  person,
  onSwitchPerson,
  onShowOrders,
  inert = false,
}: NavBarProps) {
  const showOrders =
    onShowOrders === undefined
      ? undefined
      : (event: MouseEvent<HTMLAnchorElement>) => {
          event.preventDefault();
          onShowOrders();
        };
  return (
    <nav className="nav" aria-label="Ansichten" inert={inert}>
      <div className="seg">
        <a
          className="btn nav__btn"
          href="/"
          title="Bestellungen"
          aria-current={current === 'orders' ? 'page' : undefined}
          onClick={showOrders}
        >
          <ListIcon />
          <span className="visually-hidden">Bestellungen</span>
        </a>
        <ComingSoon
          label="Heute"
          labelHidden
          title="Heute"
          className="nav__btn"
          icon={<CalendarIcon />}
        />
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
      </div>
    </nav>
  );
}
