// Welche Ansicht der angemeldeten Hülle die Adresse meint (ADR 0034: kein Router, nur der Pfad). `/heute`
// ist die Seite „Heute“, `/neu` die Seite „Neue Bestellung“ (je auch mit Schrägstrich am Ende); alles
// andere fällt auf die Übersicht zurück, damit eine alte oder vertippte Adresse nie in eine leere Seite
// führt. Der Pfad trägt nie Personendaten (Regel 8), auch nicht Bestellart oder Entwurf.

export type ShellView = 'orders' | 'today' | 'new';

const PATH: Readonly<Record<ShellView, string>> = {
  orders: '/',
  today: '/heute',
  new: '/neu',
};

function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

// Ein Schrägstrich am Ende (`/heute/`) meint dieselbe Seite.
export function viewFromPath(pathname: string): ShellView {
  const path = withoutTrailingSlash(pathname);
  if (path === PATH.today) return 'today';
  if (path === PATH.new) return 'new';
  return 'orders';
}

export function pathForView(view: ShellView): string {
  return PATH[view];
}

// Adresse des Inhaberbereichs, damit ein Neuladen dort bleibt. Sie gibt keine Rechte: Die App öffnet den
// Bereich nur mit einer Inhaber-Sitzung vom Server (ADR 0050 Punkt 5). `/inhaber` ist die Übersicht, darunter hat
// jede Seite ihren Pfad; ein unbekannter Pfad im Bereich fällt auf die Übersicht zurück.
export const OWNER_PATH = '/inhaber';

export type OwnerView =
  | 'overview'
  | 'closing'
  | 'menu'
  | 'offers'
  | 'zones'
  | 'hours'
  | 'staff'
  | 'log'
  | 'customers'
  | 'ai'
  | 'order'
  | 'profile';

const OWNER_VIEW_PATH: Readonly<Record<OwnerView, string>> = {
  overview: OWNER_PATH,
  closing: `${OWNER_PATH}/tagesabschluss`,
  menu: `${OWNER_PATH}/speisekarte`,
  offers: `${OWNER_PATH}/angebote`,
  zones: `${OWNER_PATH}/lieferzonen`,
  hours: `${OWNER_PATH}/oeffnungszeiten`,
  staff: `${OWNER_PATH}/mitarbeiter`,
  log: `${OWNER_PATH}/protokoll`,
  customers: `${OWNER_PATH}/kundendaten`,
  ai: `${OWNER_PATH}/ki`,
  // Ohne ID gibt es keine Bestellung: Der Pfad führt dann zur Übersicht, nie auf eine leere Seite.
  order: OWNER_PATH,
  profile: `${OWNER_PATH}/profil`,
};

// Der Tagesabschluss eines Vortags trägt sein Datum im Pfad (`/inhaber/tagesabschluss/2026-10-05`), damit Neuladen
// und Zurück auf demselben Tag bleiben. Nur ein echtes Kalenderdatum zählt; alles andere fällt auf die Übersicht
// zurück. Welcher Tag „heute“ ist, weiß nur der Server, deshalb hat heute kein Datum im Pfad.
const CLOSING_DAY_PATH = /^\/inhaber\/tagesabschluss\/(\d{4}-\d{2}-\d{2})$/;

function isCalendarDate(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toISOString().slice(0, 10) === value;
}

export function closingDayFromPath(pathname: string): string | null {
  const day = CLOSING_DAY_PATH.exec(withoutTrailingSlash(pathname))?.[1];
  return day !== undefined && isCalendarDate(day) ? day : null;
}

export function pathForOwnerClosing(day: string | null): string {
  return day === null ? OWNER_VIEW_PATH.closing : `${OWNER_VIEW_PATH.closing}/${day}`;
}

// Eine Bestellung aus dem Protokoll trägt ihre ID im Pfad (`/inhaber/protokoll/bestellung/<id>`), damit Neuladen und
// Zurück auf ihr bleiben. Nur eine ID in UUID-Form zählt, alles andere fällt auf die Übersicht zurück. Die ID ist kein
// Personendatum; Kundendaten stehen nie im Pfad (Regel 8).
const ORDER_PATH =
  /^\/inhaber\/protokoll\/bestellung\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function orderIdFromPath(pathname: string): string | null {
  return ORDER_PATH.exec(withoutTrailingSlash(pathname))?.[1] ?? null;
}

export function pathForOwnerOrder(orderId: string): string {
  return `${OWNER_PATH}/protokoll/bestellung/${orderId}`;
}

export function isOwnerPath(pathname: string): boolean {
  const path = withoutTrailingSlash(pathname);
  return path === OWNER_PATH || path.startsWith(`${OWNER_PATH}/`);
}

export function ownerViewFromPath(pathname: string): OwnerView {
  const path = withoutTrailingSlash(pathname);
  if (path === OWNER_VIEW_PATH.menu) return 'menu';
  if (path === OWNER_VIEW_PATH.offers) return 'offers';
  if (path === OWNER_VIEW_PATH.zones) return 'zones';
  if (path === OWNER_VIEW_PATH.hours) return 'hours';
  if (path === OWNER_VIEW_PATH.profile) return 'profile';
  if (path === OWNER_VIEW_PATH.staff) return 'staff';
  if (path === OWNER_VIEW_PATH.log) return 'log';
  if (path === OWNER_VIEW_PATH.customers) return 'customers';
  if (path === OWNER_VIEW_PATH.ai) return 'ai';
  if (orderIdFromPath(path) !== null) return 'order';
  if (path === OWNER_VIEW_PATH.closing || closingDayFromPath(path) !== null) return 'closing';
  return 'overview';
}

export function pathForOwnerView(view: OwnerView): string {
  return OWNER_VIEW_PATH[view];
}

// Marke im Verlaufseintrag: Diese Sitzung hat den Bereich per PIN geöffnet. Die Sitzung selbst kennt keinen
// Bereich, eine Inhaber-Sitzung aus der Annahme sähe am Server gleich aus. Ohne die Marke führte die Adresse (von
// Hand, aus dem Verlauf) sie ohne PIN hinein. Trägt nur die Anmeldezeit, und anders als ein Speicher verschwindet
// sie mit dem Eintrag.
const OWNER_AREA_ENTRY = 'fluvoOwnerArea';

export function ownerAreaEntry(signedInAt: string): Readonly<Record<string, string>> {
  return { [OWNER_AREA_ENTRY]: signedInAt };
}

export function isOwnerAreaEntryOf(state: unknown, signedInAt: string): boolean {
  if (typeof state !== 'object' || state === null || !(OWNER_AREA_ENTRY in state)) return false;
  return Reflect.get(state, OWNER_AREA_ENTRY) === signedInAt;
}
