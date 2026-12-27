import { SiteHostSchema, type SiteHost } from '@fluvo/schemas/site';
import { z } from '@fluvo/schemas/zod';

// Ein Auftritt ist Code je Restaurant in einem eigenen Ordner (ADR 0077, ADR 0078 Punkt 3): Marke, Startseite und
// Markenwerte als CSS-Variablen. Gerichte, Preise und Allergene kommen nie aus ihm, sondern aus flovu über die
// gemeinsamen Bausteine. Er nennt die Adressen, unter denen er erscheint; welches Restaurant dahintersteht, entscheidet
// allein die API. Die Auftritte werden beim Bau eingelesen. Ein fehlerhafter Auftritt hält den Bau an, statt still zu
// fehlen; die Meldung nennt nur den Ordner.

// Nur der Ordnername eines Auftritts: kein Pfad, kein Punkt.
const AUFTRITT_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Externe Quellen in den Markenwerten: Schriften, Bilder oder Stile von fremden Servern, auch eingebettet als `data:`.
// Die Website lädt nichts von außen (keine externen Schriften, keine Tracker). Das ist eine Prüfung beim Bau, die
// Fehler früh zeigt; die eigentliche Grenze ist die CSP zur Laufzeit, die nur Stile, Bilder und Schriften der Website
// selbst zulässt. Ein Muster über CSS bleibt lückenhaft: CSS-Maskierungen (`url(\68ttp://…)` liest der Browser als
// `http:`) umgehen es. Deshalb ist in `marke.css` jeder Rückstrich verboten; Markenwerte brauchen keinen.
const EXTERNAL_SOURCE = /@import|url\(\s*['"]?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const CSS_ESCAPE = /\\/;

const AuftrittManifestSchema = z
  .object({
    brandName: z.string().trim().min(1).max(80),
    hosts: z.array(SiteHostSchema).min(1),
  })
  .strict();

export interface AuftrittSource<C> {
  readonly key: string;
  readonly manifest: unknown;
  readonly startseite: C;
  readonly markeCss: string;
}

export interface Auftritt<C> {
  readonly key: string;
  readonly brandName: string;
  readonly hosts: readonly SiteHost[];
  readonly startseite: C;
  readonly markeCss: string;
}

export interface AuftrittRegistry<C> {
  select(host: SiteHost): Auftritt<C> | null;
}

function toAuftritt<C>(source: AuftrittSource<C>): Auftritt<C> {
  if (!AUFTRITT_KEY.test(source.key)) {
    throw new Error('Auftritt: Ordnername ist kein einfacher Name');
  }
  const manifest = AuftrittManifestSchema.safeParse(source.manifest);
  if (!manifest.success) {
    throw new Error(`Auftritt ${source.key}: Angaben in auftritt.ts ungültig`);
  }
  if (CSS_ESCAPE.test(source.markeCss)) {
    throw new Error(`Auftritt ${source.key}: marke.css enthält einen Rückstrich`);
  }
  if (EXTERNAL_SOURCE.test(source.markeCss)) {
    throw new Error(`Auftritt ${source.key}: marke.css lädt etwas von außen`);
  }
  return {
    key: source.key,
    brandName: manifest.data.brandName,
    hosts: manifest.data.hosts,
    startseite: source.startseite,
    markeCss: source.markeCss,
  };
}

export function createAuftrittRegistry<C>(
  sources: readonly AuftrittSource<C>[],
): AuftrittRegistry<C> {
  const byHost = new Map<SiteHost, Auftritt<C>>();
  for (const auftritt of sources.map(toAuftritt)) {
    for (const host of auftritt.hosts) {
      if (byHost.has(host)) {
        throw new Error(`Auftritt ${auftritt.key}: Adresse gehört schon einem anderen Auftritt`);
      }
      byHost.set(host, auftritt);
    }
  }
  return { select: (host) => byHost.get(host) ?? null };
}
