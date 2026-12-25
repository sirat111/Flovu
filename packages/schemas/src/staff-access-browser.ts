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

// Zu welchem Zugriff ein Fenster der Restaurant-App gehört (ADR 0075, Nachtrag 2026-12-25). Cookies gelten im ganzen
// Browser: Geht der Betreiber in einem zweiten Fenster in ein anderes Restaurant, trägt auch das erste dessen Cookie.
// Die App nennt deshalb im Zugriff mit jeder Anfrage in dieser Kopfzeile den Zugriff, den sie anzeigt, und der Server
// vergleicht ihn mit seiner Sitzung. Nur Gegenprobe: Das Restaurant einer Anfrage kommt allein aus der Sitzung, und die
// Angabe öffnet nichts. Kein Geheimnis; beide Werte stehen in der Sitzungsabfrage.
export const STAFF_ACCESS_NAME_HEADER = 'x-flovu-staff-access';

export function staffAccessNameOf(access: {
  readonly tenant_id: string;
  readonly access_started_at: string;
}): string {
  return `${access.tenant_id}/${access.access_started_at}`;
}

// Antworten der Gegenprobe, die sonst kein Weg benutzt: Die Anfrage nennt einen anderen Zugriff als die Sitzung des
// Browsers (412), oder eine Anfrage im Zugriff nennt keinen (428). In beiden Fällen ist nichts geschehen.
export const STAFF_ACCESS_REFUSED_STATUS = { otherAccess: 412, notNamed: 428 } as const;
