// Beispiel-Auftritt eines erfundenen Restaurants. Er nennt nur seine Marke und seine Vorschau-Adresse; Karte, Preise
// und Allergene kommen zur Laufzeit aus flovu. Welches Restaurant hinter der Adresse steht, entscheidet die API
// (`site_hosts`); lokal trägt `pnpm seed` diese Adresse für das Restaurant der Testdaten ein.
export const auftritt = {
  brandName: 'Trattoria Lumen (Beispiel)',
  hosts: ['beispiel-lumen.localhost'],
};
