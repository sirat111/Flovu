import { useId, useState, type ReactNode } from 'react';

// Ziel, das noch nicht gebaut ist (zeigen statt weglassen). Ein echter Knopf, damit
// er per Tastatur erreichbar ist und Vorleser ihn finden; der sichtbare Zusatz „Bald“ sagt es ohne
// Farbe. Beim Drücken passiert sonst nichts — nur eine höfliche Ansage, damit der Tipp nicht ins Leere
// geht. Die Live-Region steht von Anfang an im Baum, sonst sagen manche Vorleser die erste Ansage
// nicht an; jeder Druck setzt einen neuen Textknoten, damit auch eine Wiederholung angesagt wird.

const ANNOUNCEMENT = 'Diese Funktion kommt bald.';

export interface ComingSoonProps {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly className?: string;
  // Nur Symbol sichtbar (Navigationsleiste); der Name steht dann für Vorleser im Knopf.
  readonly labelHidden?: boolean;
  readonly title?: string;
}

export function ComingSoon({ label, icon, className, labelHidden, title }: ComingSoonProps) {
  const hintId = useId();
  const [presses, setPresses] = useState(0);
  return (
    <>
      <button
        type="button"
        className={`btn soon ${className ?? ''}`.trim()}
        aria-describedby={hintId}
        title={title}
        onClick={() => setPresses((n) => n + 1)}
      >
        {icon}
        <span className={labelHidden === true ? 'visually-hidden' : undefined}>{label}</span>
        <span className="soon__mark">Bald</span>
      </button>
      <span id={hintId} className="visually-hidden">
        Kommt bald, noch nicht verfügbar.
      </span>
      <span role="status" className="visually-hidden">
        {presses > 0 ? <span key={presses}>{ANNOUNCEMENT}</span> : null}
      </span>
    </>
  );
}
