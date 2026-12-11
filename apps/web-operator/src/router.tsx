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

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener('popstate', notify);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('popstate', notify);
  };
}

function currentPath(): string {
  return window.location.pathname;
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
  window.history.pushState(null, '', to);
  notify();
}

// Ersetzt die Adresse, ohne einen Eintrag im Verlauf anzulegen.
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
