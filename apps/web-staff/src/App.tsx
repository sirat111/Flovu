import { NavBar } from './NavBar';

// Shell der Annahme-Oberflaeche: Kopf mit Wortmarke, Hauptbereich und unten die Navigationsleiste.
// Solange die Uebersicht keine Daten hat (Lesewege ab AP-065), steht im Hauptbereich der Leerzustand
// des Prototyps (prototyp/annahme-uebersicht). Alle sichtbaren Bausteine (brand, empty, nav, seg)
// kommen aus bausteine.css; eigenes CSS beschreibt nur das Seitenlayout. Hell/Dunkel folgt der
// Systemeinstellung ueber tokens.css.
export function App() {
  return (
    <div className="app-shell has-nav">
      <header className="appbar">
        <span className="brand">
          {/* Wellen-Wortmarke wie im Prototyp; dekorativ, deshalb aria-hidden. Die Farben setzt
              styles.css (.brand__mark), nicht ein SVG-Attribut. */}
          <svg className="brand__mark" viewBox="52 70 104 30" aria-hidden="true" focusable="false">
            <path
              d="M60 92 Q82 70 104 92 T148 92"
              fill="none"
              strokeWidth="6"
              strokeLinecap="round"
            />
            <circle cx="60" cy="92" r="6" />
            <circle cx="104" cy="92" r="6" />
            <circle cx="148" cy="92" r="6" />
          </svg>
          <span className="brand__word">fluvo</span>
          {/* Fuer Vorleser, welche Oberflaeche das ist (wie im Prototyp). */}
          <span className="visually-hidden">, Annahme</span>
        </span>
      </header>

      {/* Ueberschrift wortgleich mit dem Prototyp. Der Begleittext ist gekuerzt: Anmeldung und
          Live-Meldung gibt es in der App noch nicht, die App verspricht nichts, was sie nicht kann. */}
      <main className="empty">
        <h1>Alles im Fluss. Noch keine Bestellung heute.</h1>
        <p>Neue Bestellungen erscheinen hier, sobald sie eingehen.</p>
      </main>

      <NavBar current="orders" />
    </div>
  );
}
