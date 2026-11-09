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

export type OwnerView = 'overview' | 'menu' | 'profile' | 'staff';

const OWNER_VIEW_PATH: Readonly<Record<OwnerView, string>> = {
  overview: OWNER_PATH,
  menu: `${OWNER_PATH}/speisekarte`,
  profile: `${OWNER_PATH}/profil`,
  staff: `${OWNER_PATH}/mitarbeiter`,
};

export function isOwnerPath(pathname: string): boolean {
  const path = withoutTrailingSlash(pathname);
  return path === OWNER_PATH || path.startsWith(`${OWNER_PATH}/`);
}

export function ownerViewFromPath(pathname: string): OwnerView {
  const path = withoutTrailingSlash(pathname);
  if (path === OWNER_VIEW_PATH.menu) return 'menu';
  if (path === OWNER_VIEW_PATH.profile) return 'profile';
  if (path === OWNER_VIEW_PATH.staff) return 'staff';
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
