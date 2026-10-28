// Gemeinsame Symbole und Wortmarke der Annahme (Anmeldung, Hülle, Übersicht). Alle dekorativ: der
// Name steht immer daneben im Text.

function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="52 70 104 30" aria-hidden="true" focusable="false">
      <path d="M60 92 Q82 70 104 92 T148 92" fill="none" strokeWidth="6" strokeLinecap="round" />
      <circle cx="60" cy="92" r="6" />
      <circle cx="104" cy="92" r="6" />
      <circle cx="148" cy="92" r="6" />
    </svg>
  );
}

export function Brand() {
  return (
    <span className="brand">
      <BrandMark />
      <span className="brand__word">fluvo</span>
      <span className="visually-hidden">, Annahme</span>
    </span>
  );
}

export function UserIcon() {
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
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
    </svg>
  );
}

// Info (Kreis mit „i“): Hinweis ohne Warnung, etwa zur Zahlung.
export function InfoIcon() {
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
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

export function NoteIcon() {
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
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}

function LineIcon({ d }: { readonly d: string }) {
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
      <path d={d} />
    </svg>
  );
}

// Symbole wie im Prototyp (shared/app.js).
export function ListIcon() {
  return <LineIcon d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />;
}

export function PlusIcon() {
  return <LineIcon d="M12 5v14M5 12h14" />;
}

export function CalendarIcon() {
  return (
    <LineIcon d="M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4" />
  );
}

// Häkchen für den gewählten Filter: kennzeichnet die Wahl ohne Farbe.
export function TickIcon() {
  return <LineIcon d="M5 12.5l4.5 4.5L19 7" />;
}

export function SearchIcon() {
  return <LineIcon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />;
}

export function CloseIcon() {
  return <LineIcon d="M6 6l12 12M18 6L6 18" />;
}

export function MinusIcon() {
  return <LineIcon d="M5 12h14" />;
}

export function TrashIcon() {
  return <LineIcon d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />;
}
