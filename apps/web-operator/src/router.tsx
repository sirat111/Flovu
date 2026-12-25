import {
  createContext,
  useContext,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';

// Kleiner Seitenwechsel ohne Router-Paket: Die Adresse ist die einzige Quelle der aktuellen Seite. Neuladen und
// Zurück im Browser halten die Seite so von selbst; nichts liegt im Browser-Speicher (ADR 0071).

const listeners = new Set<() => void>();

function currentPath(): string {
  return window.location.pathname;
}

// Pfad der Seite, die gerade dasteht. Bei Zurück und Vorwärts zeigt die Adresse schon die andere.
let shownPath = '';

function notify(): void {
  shownPath = currentPath();
  for (const listener of listeners) listener();
}

export interface LeaveGuard {
  // Darf die Seite jetzt nicht ohne Weiteres wechseln?
  readonly blocks: () => boolean;
  // Die Seite steht noch da; `later` holt den Wechsel nach.
  readonly ask: (later: () => void) => void;
}
let leaveGuard: LeaveGuard | null = null;

// Fragt vor jedem Seitenwechsel in der App. Die Rückgabe hebt die Sperre wieder auf.
export function guardLeaving(guard: LeaveGuard): () => void {
  leaveGuard = guard;
  return () => {
    if (leaveGuard === guard) leaveGuard = null;
  };
}

// Der nächste Schritt im Verlauf ist schon erlaubt. Gilt nur, solange jemand zuhört, sonst träfe es später einen anderen.
let stepAllowed = false;

function stepBack(): void {
  stepAllowed = true;
  window.history.back();
}

// Zurück und Vorwärts lassen sich nicht verhindern, nur rückgängig machen: Die Adresse der Seite kommt als neuer
// Eintrag über dem erreichten wieder. Von dort führt ein Schritt zurück genau dorthin, wohin es gehen sollte. Erst danach
// wird gefragt: Vorher zeichnete die Hülle schon die andere Seite. Nach einem angehaltenen Vorwärts liegt dessen Ziel
// deshalb unter der Seite; Zurück führt dann dorthin.
function onPopState(): void {
  const allowed = stepAllowed;
  stepAllowed = false;
  if (!allowed && currentPath() !== shownPath && leaveGuard?.blocks() === true) {
    window.history.pushState(null, '', shownPath);
    leaveGuard.ask(stepBack);
    return;
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    stepAllowed = false;
    shownPath = currentPath();
    window.addEventListener('popstate', onPopState);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('popstate', onPopState);
  };
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, currentPath);
}

// Nur eigene Pfade der App: genau ein Schrägstrich vorn, kein Rechnername, kein Backslash. Abfrage und Fragment
// braucht die App nicht; solche Ziele bleiben dem Browser. Steuerzeichen und Leerraum entfernt der Browser aus einer
// Adresse, aus `/<Tab>/fremd` würde so `//fremd`; deshalb sind auch sie ausgeschlossen.
const APP_PATH = /^\/(?![/\\])[^?#\\\s\p{Cc}]*$/u;

export function isAppPath(to: string): boolean {
  return APP_PATH.test(to);
}

// Beide Seiten gleich geschrieben: kodiert wie im Browser, ohne Schrägstrich am Ende.
function canonical(path: string): string {
  const encoded = new URL(path, window.location.origin).pathname;
  const trimmed = encoded.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function isShown(to: string): boolean {
  const { pathname, search, hash } = window.location;
  return canonical(to) === canonical(pathname) && search === '' && hash === '';
}

export function navigate(to: string): void {
  if (!isAppPath(to) || isShown(to)) return;
  const go = (): void => {
    window.history.pushState(null, '', to);
    notify();
  };
  if (leaveGuard?.blocks() === true) leaveGuard.ask(go);
  else go();
}

// Ersetzt die Adresse, ohne einen Eintrag im Verlauf anzulegen. Fragt nicht: So wechselt nur die App selbst, etwa nach
// dem Speichern.
export function replacePath(to: string): void {
  if (!isAppPath(to) || isShown(to)) return;
  window.history.replaceState(null, '', to);
  notify();
}

// Pfad, den die Startseite `/` gerade zeigt. Ein Link auf `/` führt direkt dorthin, damit kein zweiter Eintrag im
// Verlauf entsteht, wenn die Startseite ihre Adresse danach auf diesen Pfad umstellt.
const HomePathContext = createContext<string | null>(null);

export function HomePath({
  path,
  children,
}: {
  readonly path: string | null;
  readonly children: ReactNode;
}) {
  return <HomePathContext.Provider value={path}>{children}</HomePathContext.Provider>;
}

export type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  readonly to: string;
};

// Nur der einfache Linksklick auf einen eigenen Pfad wechselt die Seite in der App. Neuer Tab, neues Fenster,
// Mitteltaste, ein eigenes Ziel oder ein Download bleiben dem Browser, damit der Link sich verhält wie jeder andere.
function isPlainClick(event: MouseEvent<HTMLAnchorElement>, props: LinkProps): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    !event.altKey &&
    (props.target === undefined || props.target === '_self') &&
    props.download === undefined &&
    isAppPath(props.to)
  );
}

export function Link(props: LinkProps) {
  const { to, onClick, children, ...rest } = props;
  const home = useContext(HomePathContext);
  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event);
    if (!isPlainClick(event, props)) return;
    event.preventDefault();
    navigate(to === '/' && home !== null ? home : to);
  };
  return (
    <a {...rest} href={to} onClick={handleClick}>
      {children}
    </a>
  );
}
