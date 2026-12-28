import type { MenuView } from '../lib/menu-view.js';

// Was die Startseite eines Auftritts von der Website bekommt: seine eigene Marke und die fertig aufbereitete Karte aus
// flovu. Mehr Daten gibt es für den Auftritt nicht; Gerichte und Preise zeigt er nur über `Speisekarte.astro`.
export interface StartseiteProps {
  readonly auftritt: { readonly brandName: string };
  readonly view: MenuView;
}
