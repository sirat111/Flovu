import type { ReactNode } from 'react';
import { BookIcon, CalendarIcon, HomeIcon, PhoneIcon, UserIcon } from '../icons';
import { withoutReload } from '../link-click';
import { pathForOwnerView, type OwnerView } from '../view-url';

// Leiste unten im Inhaberbereich (Baustein NavBar, Prototyp shared/inhaber.js): die vier meistgenutzten Ansichten
// plus Person, nur Symbole; der Name steht für Vorleser im Element und als Tooltip. Lieferzonen, Öffnungszeiten,
// Mitarbeiter und Protokoll erreicht man über die Übersicht: Mehr als fünf Symbole passen bei 360 px nicht
// nebeneinander. Was es noch nicht gibt, ist sichtbar gesperrt, bleibt antippbar und sagt, warum (nie stumm,
// nie ein Link ins Leere). Sie liegt im Hauptpaket, damit sie auch steht, wenn der nachgeladene Inhalt fehlt.

export interface OwnerNavBarProps {
  readonly current: OwnerView;
  readonly personName: string;
  readonly onNavigate: (view: OwnerView) => void;
  readonly onBlocked: (reason: string) => void;
  readonly inert?: boolean;
}

function notYet(label: string): string {
  return `${label} ist noch nicht da.`;
}

export function OwnerNavBar({
  current,
  personName,
  onNavigate,
  onBlocked,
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
  const missing = (label: string, icon: ReactNode) => (
    <button
      type="button"
      className="btn nav__btn"
      title={`${label} · noch nicht da`}
      aria-disabled="true"
      onClick={() => onBlocked(notYet(label))}
    >
      {icon}
      <span className="visually-hidden">{`${label}. Noch nicht da`}</span>
    </button>
  );
  return (
    <nav className="nav" aria-label="Ansichten" inert={inert}>
      <div className="seg">
        {link('overview', 'Übersicht', <HomeIcon />)}
        {link('closing', 'Tagesabschluss', <CalendarIcon />)}
        {link('menu', 'Speisekarte', <BookIcon />)}
        {missing('KI und Annahmestopp', <PhoneIcon />)}
        {link(
          'profile',
          `Profil · ${personName}`,
          <UserIcon />,
          `Profil von ${personName}: Thema wählen oder abmelden`,
        )}
      </div>
    </nav>
  );
}
