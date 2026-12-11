import type { AppArea } from './areas';
import { Link } from './router';

// Seitenleiste nach dem Baustein `SideNav` des Design-Systems: jeder Eintrag mit Symbol und sichtbarem Wort, der
// aktuelle Bereich mit aria-current.
export function Sidebar({
  areas,
  current,
}: {
  readonly areas: readonly AppArea[];
  readonly current: AppArea | null;
}) {
  return (
    <nav className="sidenav" aria-label="Bereiche">
      <ul className="sidenav__list">
        {areas.map((area) => (
          <li key={area.id}>
            <Link
              className="sidenav__link"
              to={area.path}
              aria-current={area === current ? 'page' : undefined}
            >
              <area.icon />
              {area.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
