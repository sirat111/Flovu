// Anfrage an eine oeffentliche Overpass-Instanz. Die Instanzen weisen Clients ohne erkennbaren
// Absender mit 406 ab; der Name samt Web-Adresse ist dort so gewuenscht (Nutzungsregeln der
// Betreiber). Keine persoenliche E-Mail eintragen: Die Kennung geht an alle eingetragenen Server.
// Gesendet wird sonst nur die Abfrage selbst.
const USER_AGENT = 'flovu-osm-streets/1.0 (+https://flovu.de)';

export function overpassRequestInit(query: string): {
  method: 'POST';
  headers: Record<string, string>;
  body: URLSearchParams;
} {
  return {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    body: new URLSearchParams({ data: query }),
  };
}
