import { createAuftrittRegistry, type AuftrittSource } from './lib/auftritt.js';

// Liest beim Bau jeden Auftritt aus dem eingestellten Ordner (`@auftritte`, ADR 0078 Punkt 3): seine Angaben, seine
// Startseite und seine Markenwerte. Fehlt einem Ordner eine der drei Dateien, hält der Bau an. Die Muster müssen
// wörtlich hier stehen, weil der Bundler sie beim Bau auflöst.

// Die Startseite ist eine Astro-Komponente; ihr Typ zählt hier nicht, die Seite reicht sie nur weiter.
type Startseite = unknown;

const manifests = import.meta.glob<unknown>('@auftritte/*/auftritt.ts', {
  eager: true,
  import: 'auftritt',
});
const startseiten = import.meta.glob<Startseite>('@auftritte/*/Startseite.astro', {
  eager: true,
  import: 'default',
});
const markenwerte = import.meta.glob<string>('@auftritte/*/marke.css', {
  eager: true,
  query: '?raw',
  import: 'default',
});

const FOLDER = /\/([^/]+)\/[^/]+$/;

function byFolder<T>(modules: Record<string, T>): Map<string, T> {
  const map = new Map<string, T>();
  for (const [path, value] of Object.entries(modules)) {
    const key = FOLDER.exec(path.replaceAll('\\', '/'))?.[1];
    if (key === undefined) throw new Error('Auftritte: Pfad ohne Ordner');
    map.set(key, value);
  }
  return map;
}

function sources(): AuftrittSource<Startseite>[] {
  const manifestByKey = byFolder(manifests);
  const pages = byFolder(startseiten);
  const styles = byFolder(markenwerte);
  const keys = new Set([...manifestByKey.keys(), ...pages.keys(), ...styles.keys()]);
  return [...keys].sort().map((key) => {
    const manifest = manifestByKey.get(key);
    const startseite = pages.get(key);
    const markeCss = styles.get(key);
    if (manifest === undefined || startseite === undefined || markeCss === undefined) {
      throw new Error(`Auftritt ${key}: auftritt.ts, Startseite.astro und marke.css sind Pflicht`);
    }
    return { key, manifest, startseite, markeCss };
  });
}

export const auftritte = createAuftrittRegistry(sources());
