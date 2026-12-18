import type { ReactNode } from 'react';
import { BookIcon, CalendarIcon, HomeIcon, PhoneIcon, UserIcon } from '../icons';
import { withoutReload } from '../link-click';
import { pathForOwnerView, type OwnerView } from '../view-url';

// Leiste unten im Inhaberbereich (Baustein NavBar, Prototyp shared/inhaber.js): die vier meistgenutzten Ansichten
// plus Person, nur Symbole; der Name steht für Vorleser im Element und als Tooltip. Lieferzonen, Öffnungszeiten,
// Mitarbeiter und Protokoll erreicht man über die Übersicht: Mehr als fünf Symbole passen bei 360 px nicht
// nebeneinander. Jedes Symbol ist ein Link mit echter Adresse. Sie liegt im Hauptpaket, damit sie auch steht, wenn
// der nachgeladene Inhalt fehlt. Im Betreiber-Zugriff (ADR 0075) gibt es im Profil kein Abmelden; beendet wird der
// Zugriff im Balken.

export interface OwnerNavBarProps {
  readonly current: OwnerView;
  readonly personName: string;
  // Betreiber im Betrieb statt einer Person des Restaurants.
  readonly operator?: boolean;
  readonly onNavigate: (view: OwnerView) => void;
  readonly inert?: boolean;
}

export function OwnerNavBar({
  current,
  personName,
  operator = false,
  onNavigate,
  inert = false,
}: OwnerNavBarProps) {
  const link = (view: OwnerView, title: string, icon: ReactNode, spoken: string = title) => (
    <a
      className="btn nav__btn"
      href={pathForOwnerView(view)}
      title={title}
      aria-current={current === view ? 'page' : undefined}
      onClick={withoutReload(() => onNavigate(view))}
    >
      {icon}
      <span className="visually-hidden">{spoken}</span>
    </a>
  );
  return (
    <nav className="nav" aria-label="Ansichten" inert={inert}>
      <div className="seg">
        {link('overview', 'Übersicht', <HomeIcon />)}
        {link('closing', 'Tagesabschluss', <CalendarIcon />)}
        {link('menu', 'Speisekarte', <BookIcon />)}
        {link('ai', 'KI und Annahmestopp', <PhoneIcon />)}
        {link(
          'profile',
          `Profil · ${personName}`,
          <UserIcon />,
          operator
            ? `Profil im ${personName}: Thema wählen`
            : `Profil von ${personName}: Thema wählen oder abmelden`,
        )}
      </div>
    </nav>
  );
}
