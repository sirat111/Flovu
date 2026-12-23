// Wortmarke und Symbole der Betreiber-App. Alle dekorativ: Der Zustand steht immer als Wort daneben.
import type { ReactNode } from 'react';

export function Brand() {
  return (
    <div className="brand">
      <svg className="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false">
        <path d="M60 92 Q82 70 104 92 T148 92" fill="none" strokeWidth="6" strokeLinecap="round" />
        <circle cx="60" cy="92" r="6" />
        <circle cx="104" cy="92" r="6" />
        <circle cx="148" cy="92" r="6" />
      </svg>
      <span className="brand__word">flovu</span>
    </div>
  );
}

function Icon({ className = 'icon', children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function ClockIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Icon>
  );
}

export function ErrorIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M15 9l-6 6M9 9l6 6" />
    </Icon>
  );
}

export function UsersIcon() {
  return (
    <Icon className="icon empty__ic">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5a6.5 6.5 0 0 1 3.5 5.5" />
    </Icon>
  );
}

export function BuildingIcon() {
  return (
    <Icon>
      <path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4" />
    </Icon>
  );
}

export function TagIcon() {
  return (
    <Icon>
      <path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9-9-9ZM8 8h.01" />
    </Icon>
  );
}

export function CheckIcon() {
  return (
    <Icon>
      <path d="M4 12.5l5 5L20 6.5" />
    </Icon>
  );
}

// Pfeil einer Auswahlliste; der Baustein `.field__chevron` dreht ihn nach unten.
export function ChevronIcon() {
  return (
    <Icon className="icon field__chevron">
      <path d="M9 5l7 7-7 7" />
    </Icon>
  );
}

// Ausrufezeichen im Kreis: Warnung, die nichts kaputt gemacht hat (Entwurf `prototyp/betreiber-vertrag`).
export function WarningIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6M12 16.5v.01" />
    </Icon>
  );
}
