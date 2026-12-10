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
}
