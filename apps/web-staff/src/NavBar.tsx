// Navigationsleiste unten (Baustein NavBar aus bausteine.css, wie prototyp/shared/nav.js): mittig in
// Umschalter-Form, nur Symbole; der Name steht fuer Vorleser im Link und als Tooltip. Heute gibt es
// genau eine Ansicht; erfundene Ansichten zeigt die Leiste nicht. Die angemeldete Person kommt mit der
// Anmeldung (AP-064) dazu.

interface View {
  readonly key: 'orders';
  readonly label: string;
  readonly href: string;
}

const VIEWS: readonly View[] = [{ key: 'orders', label: 'Bestellungen', href: '/' }];

// Listen-Symbol wie im Prototyp (shared/app.js); dekorativ, der Name steht im Link.
function ListIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
    </svg>
  );
}

export function NavBar({ current }: { readonly current: View['key'] }) {
  return (
    <nav className="nav" aria-label="Ansichten">
      <div className="seg">
        {VIEWS.map((view) => (
          <a
            key={view.key}
            className="btn nav__btn"
            href={view.href}
            title={view.label}
            aria-current={view.key === current ? 'page' : undefined}
          >
            <ListIcon />
            <span className="visually-hidden">{view.label}</span>
          </a>
        ))}
      </div>
    </nav>
  );
}
