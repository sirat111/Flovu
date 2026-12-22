import type { ComponentType } from 'react';

// Ein Bereich der Betreiber-App: eigene Adresse, Eintrag in der Seitenleiste, eigene Seite. Jeder Bereich liegt in
// seiner eigenen Datei unter `areas/<bereich>/area.tsx`.
export interface AppArea {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly icon: ComponentType;
  // Bereiche ohne Inhalt erscheinen nicht in der Seitenleiste.
  readonly visible: boolean;
  readonly Page: ComponentType;
  // Unterseiten unter der Adresse des Bereichs (`<path>/<rest>`), mit eigener Überschrift. Die Überschrift steht fest,
  // bevor die Seite lädt; sie nennt nie, was erst der Server liefert. Ohne Eintrag gibt es unter dem Bereich nichts.
  // Hängt sie vom Rest der Adresse ab, ist sie eine Funktion davon.
  readonly detail?: {
    readonly heading: string | ((rest: string) => string);
    readonly Page: ComponentType<{ readonly rest: string }>;
  };
}
