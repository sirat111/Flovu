// Was Server und Restaurant-App beim Zugriff des Betreibers (ADR 0075) im Browser gemeinsam kennen, an einer Stelle.

// Merker neben dem Cookie der Zugriffs-Sitzung: Der Server setzt ihn beim Einlösen und löscht ihn am Ende; die App
// liest ihn per `document.cookie`, noch bevor sie den Server fragt. Kein Geheimnis, das Präfix __Host- bindet ihn an
// den Restaurant-Namen.
export const STAFF_ACCESS_MARK_COOKIE_NAME = '__Host-flovu_staff_access_mark';

// Seiten der Restaurant-App, auf die der Einlöse-Weg eine Navigation bei einem Fehlschlag leitet: jede Abweisung, die
// Drossel, eine Störung. Die Adresse trägt nie mehr als das: kein Ticket, keinen Grund.
export const STAFF_ACCESS_PAGE_PATHS = {
  rejected: '/zugriff/abgewiesen',
  throttled: '/zugriff/zu-viele-versuche',
  failed: '/zugriff/stoerung',
} as const;
