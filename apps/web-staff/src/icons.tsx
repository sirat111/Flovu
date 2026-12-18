// Gemeinsame Symbole und Wortmarke der Annahme (Anmeldung, Hülle, Übersicht). Alle dekorativ: der
// Name steht immer daneben im Text.
import type { ReactNode } from 'react';
import type { OrderType } from '@fluvo/schemas';

function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="52 77 104 30" aria-hidden="true" focusable="false">
      <path d="M60 92 Q82 70 104 92 T148 92" fill="none" strokeWidth="6" strokeLinecap="round" />
      <circle cx="60" cy="92" r="6" />
      <circle cx="104" cy="92" r="6" />
      <circle cx="148" cy="92" r="6" />
    </svg>
  );
}

// `area`: Bereich für Vorleser; `null` auf den Seiten vor jeder Wahl, die zu keinem Bereich gehören.
export function Brand({ area = 'Annahme' }: { readonly area?: 'Annahme' | null }) {
  return (
    <span className="brand">
      <BrandMark />
      <span className="brand__word">flovu</span>
      {area === null ? null : <span className="visually-hidden">{`, ${area}`}</span>}
    </span>
  );
}

// Das Logo als Weg zur Bereichswahl (ADR 0050): gleiche Marke, gleiche Größe wie `Brand`. Läuft der Weg schon
// (`busy`), zählt ein weiterer Tipp nicht; das Logo bleibt fokussierbar. `target` nennt ein anderes Ziel, etwa im
// Betreiber-Zugriff den anderen Bereich, weil es dort keine Bereichswahl gibt.
export function BrandButton({
  area,
  busy = false,
  target = 'Zur Bereichswahl',
  onClick,
}: {
  readonly area: 'Annahme' | 'Inhaber';
  readonly busy?: boolean;
  readonly target?: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="brand brand--button"
      title={target}
      aria-busy={busy ? true : undefined}
      aria-disabled={busy ? true : undefined}
      onClick={busy ? undefined : onClick}
    >
      <BrandMark />
      <span className="brand__word">flovu</span>
      <span className="visually-hidden">{`, ${area}. ${target}`}</span>
    </button>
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

function LineIcon({ d, className = 'icon' }: { readonly d: string; readonly className?: string }) {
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
      <path d={d} />
    </svg>
  );
}

// Symbole wie im Prototyp (shared/app.js).
export function ListIcon() {
  return <LineIcon d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />;
}

// Zettel mit Zeilen, wie im Prototyp (shared/app.js: note).
export function DocumentIcon() {
  return <LineIcon d="M5 4h10l4 4v12H5zM15 4v4h4M8 12h8M8 16h5" />;
}

export function HomeIcon() {
  return <LineIcon d="M3 11.5 12 4l9 7.5M5.5 10v10h13V10M10 20v-6h4v6" />;
}

// Bereiche des Inhabers, wie im Prototyp (shared/app.js: book, phone, pin, users, log).
export function BookIcon() {
  return (
    <LineIcon d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15ZM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5M9 8h7M9 12h5" />
  );
}

export function PhoneIcon() {
  return (
    <LineIcon d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
  );
}

export function PinIcon() {
  return (
    <ShapeIcon>
      <path d="M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12Z" />
      <circle cx="12" cy="9" r="2.5" />
    </ShapeIcon>
  );
}

export function UsersIcon() {
  return (
    <ShapeIcon>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5a6.5 6.5 0 0 1 3.5 5.5" />
    </ShapeIcon>
  );
}

export function TabletIcon() {
  return (
    <ShapeIcon>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M11 18h2" />
    </ShapeIcon>
  );
}

export function MobileIcon() {
  return (
    <ShapeIcon>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" />
    </ShapeIcon>
  );
}

export function LogIcon() {
  return (
    <ShapeIcon>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 2.5h6v3H9zM9 11h6M9 15h6" />
    </ShapeIcon>
  );
}

// Schild: Kundendaten und Datenschutz; im Protokoll der Zugriff des Betreibers.
export function ShieldIcon() {
  return <LineIcon d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3Z" />;
}

// Pfeil in eine Ablage: als Datei speichern.
export function DownloadIcon() {
  return <LineIcon d="M12 4v11M7 10l5 5 5-5M5 20h14" />;
}

// Durchgestrichenes Funksignal: keine Verbindung.
export function OfflineIcon() {
  return (
    <LineIcon d="M2 8.5a15 15 0 0 1 5-3M22 8.5A15 15 0 0 0 12 5M5 12a10 10 0 0 1 4-2.5M19 12a10 10 0 0 0-3-2M8.5 15.5a5 5 0 0 1 7 0M12 19h.01M3 3l18 18" />
  );
}

export function PlusIcon() {
  return <LineIcon d="M12 5v14M5 12h14" />;
}

// Pfeile zum Verschieben einer Zeile (Prototyp `up`, `down`).
export function ArrowUpIcon() {
  return <LineIcon d="M12 19V5M6 11l6-6 6 6" />;
}

export function ArrowDownIcon() {
  return <LineIcon d="M12 5v14M6 13l6 6 6-6" />;
}

// Griff einer Zeile, die sich ziehen lässt (Prototyp `grip`).
export function GripIcon() {
  return <LineIcon d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />;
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

// Uhr: noch offen, läuft.
export function ClockIcon() {
  return (
    <ShapeIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </ShapeIcon>
  );
}

// Haken im Kreis: erledigt. Bewusst nicht der blanke Haken, der „gewählt“ bedeutet.
export function DoneIcon() {
  return (
    <ShapeIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l3 3 5-6" />
    </ShapeIcon>
  );
}

// Kreuz im Kreis: storniert.
export function CancelledIcon() {
  return (
    <ShapeIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M15 9l-6 6M9 9l6 6" />
    </ShapeIcon>
  );
}

// Drucker, wie im Prototyp (shared/app.js: printer).
export function PrinterIcon() {
  return <LineIcon d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z" />;
}

// Warndreieck: ohne Übergabe beendet.
export function AlertIcon() {
  return <LineIcon d="M12 3 2 20h20L12 3ZM12 10v4M12 17h.01" />;
}

// Kopf der KI, wie im Prototyp (shared/app.js: ai).
export function AiIcon() {
  return (
    <ShapeIcon>
      <rect x="4" y="7" width="16" height="12" rx="3" />
      <path d="M12 3v4M9 12h.01M15 12h.01M9.5 16h5" />
    </ShapeIcon>
  );
}

export function SearchIcon() {
  return <LineIcon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />;
}

export function CloseIcon() {
  return <LineIcon d="M6 6l12 12M18 6L6 18" />;
}

// Pfeil einer Auswahlliste (Prototyp `chevron`, Baustein `.field__chevron` dreht ihn nach unten). Andere Stellen
// geben ihre eigene Klasse mit; `.field__chevron` sitzt absolut am rechten Rand eines Felds.
export function ChevronIcon({
  className = 'icon field__chevron',
}: {
  readonly className?: string;
}) {
  return <LineIcon d="M9 6l6 6-6 6" className={className} />;
}

// Pfeil eines aufklappbaren Abschnitts (Prototyp `chevron`); wie er steht, regelt der Abschnitt.
export function DisclosureIcon() {
  return <LineIcon d="M9 6l6 6-6 6" />;
}

// Verweis nach außen (öffnet im Browser): Pfeil aus dem Kasten.
export function ExternalIcon() {
  return (
    <LineIcon d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  );
}

// Stift: die Summenzeile ist antippbar (Gesamtpreis ändern).
export function PenIcon() {
  return <LineIcon d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />;
}

export function MinusIcon() {
  return <LineIcon d="M5 12h14" />;
}

// Preisschild wie im Prototyp (`tag`), das Loch als Kreis aus zwei Bögen.
export function TagIcon() {
  return (
    <LineIcon d="M3 12.5V4h8.5L21 13.5 13.5 21 3 12.5ZM6 8.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0" />
  );
}

export function TrashIcon() {
  return <LineIcon d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />;
}

// Zurück wie im Prototyp (`chevron`, dort um 180° gedreht); hier gleich nach links gezeichnet.
export function BackIcon() {
  return <LineIcon d="M15 6l-6 6 6 6" />;
}

function ShapeIcon({ children }: { readonly children: ReactNode }) {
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
      {children}
    </svg>
  );
}

// Bestellarten wie im Prototyp (shared/app.js: delivery, pickup, takeaway).
export function OrderTypeIcon({ type }: { readonly type: OrderType }) {
  switch (type) {
    case 'delivery':
      return (
        <ShapeIcon>
          <circle cx="6" cy="17" r="3" />
          <circle cx="18" cy="17" r="3" />
          <path d="M9 17h6l-2-7H9M15 6h3l3 8M6 14l3-4" />
        </ShapeIcon>
      );
    case 'pickup':
      return (
        <ShapeIcon>
          <path d="M6 8h12l-1 13H7L6 8Z" />
          <path d="M9 8V6a3 3 0 0 1 6 0v2" />
        </ShapeIcon>
      );
    case 'takeaway':
      return (
        <ShapeIcon>
          <path d="M3 9l2-5h14l2 5M4 9v11h16V9M3 9h18M9 20v-6h6v6" />
        </ShapeIcon>
      );
  }
}
