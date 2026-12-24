import type { z } from 'zod';

// Lesen einer Antwort des Servers in einer Oberfläche (ADR 0025, Nachtrag zur Antwort-Seite). Nach einer Auslieferung
// läuft auf einem Gerät noch eine Weile die alte Fassung der Oberfläche, während der Server schon neue Felder schickt.
// Ein Feld, das die Oberfläche nicht kennt, wird deshalb überlesen und kommt nicht im Ergebnis an. Alles andere bleibt
// ein Fehler: fehlendes Pflichtfeld, falscher Typ, unbekannter Wert eines bekannten Feldes, verletzte Regel.
//
// Die Schemas bleiben dabei streng und unverändert; der Server prüft mit ihnen weiter Eingaben und Antworten. Geprüft
// wird zuerst streng. Nennt das Schema als einzigen Befund unbekannte Felder, fallen genau diese aus einer Kopie der
// Eingabe heraus, und das Schema prüft die Kopie noch einmal streng. Für eine Tabelle über eine feste Liste von
// Schlüsseln gilt dasselbe: Ein unbekannter Schlüssel fällt heraus, die bekannten bleiben Pflicht. Ein zusätzlicher
// Eintrag in einem Tupel ist kein Feld und bleibt ein Fehler.
//
// Die Funktion liest die Befunde von Zod 4 (`unrecognized_keys`, `invalid_union`). Ändert eine neue Fassung von Zod,
// wie sie Befunde meldet, zeigen es die Tests dieser Datei.

// Was eine Oberfläche zum Lesen einer Antwort braucht; jedes Schema aus diesem Paket erfüllt es.
export type ReplySchema<T> = Pick<z.ZodType<T>, 'safeParse'>;

type Issue = z.core.$ZodIssue;

// Felder, die an einer Stelle der Eingabe herausfallen.
interface Drop {
  readonly path: readonly PropertyKey[];
  readonly keys: readonly string[];
}

// Die Schlüssel, die eine Variante an ihrer eigenen Stelle nicht kennt; `null`, wenn sie dort gar kein Objekt liest.
function unknownHere(variant: readonly Issue[]): ReadonlySet<string> | null {
  const here = variant.filter((issue) => issue.path.length === 0);
  if (here.some((issue) => issue.code === 'invalid_type')) return null;
  return new Set(here.flatMap((issue) => (issue.code === 'unrecognized_keys' ? issue.keys : [])));
}

// Die Felder, die herausfallen müssten, damit die Befunde verschwinden; `null`, sobald ein Befund etwas anderes als ein
// unbekanntes Feld meldet. Passt keine Variante, kommt nur eine in Frage, die allein an unbekannten Feldern scheitert,
// und unbekannt ist ein Feld dort nur, wenn keine Variante es kennt, auch keine, die aus anderem Grund scheitert. So
// verliert eine breitere Variante ihre Felder nicht an eine schmalere, und ein bekanntes Feld mit falschem Inhalt wird
// nicht als unbekannt verworfen. Kommen mehrere in Frage, zählt die erste wie bei einer strengen Prüfung; kommt keine
// in Frage, bleibt die Eingabe ein Fehler.
//
// Grenze: Bricht eine Variante an einem falschen Typ ab und bleibt genau eine andere übrig, nennt Zod nur deren
// Befunde. Kennt diese das Feld nicht, fällt es als unbekannt heraus. Das betrifft nur Varianten, die sich allein
// durch zusätzliche Felder unterscheiden; Varianten mit eigenem Kennzeichen (`ok`, `error`, `kind`) trifft es nicht.
function unknownFields(issues: readonly Issue[], base: readonly PropertyKey[]): Drop[] | null {
  const drops: Drop[] = [];
  for (const issue of issues) {
    const path = [...base, ...issue.path];
    if (issue.code === 'unrecognized_keys') {
      drops.push({ path, keys: issue.keys });
      continue;
    }
    if (issue.code !== 'invalid_union') return null;
    const variants = issue.errors.map((variant) => ({
      drops: unknownFields(variant, path),
      unknown: unknownHere(variant),
    }));
    const knownByNone = (key: string): boolean =>
      variants.every((other) => other.unknown === null || other.unknown.has(key));
    const chosen = variants.find(
      (one) => one.drops !== null && one.unknown !== null && [...one.unknown].every(knownByNone),
    )?.drops;
    if (chosen === undefined || chosen === null) return null;
    drops.push(...chosen);
  }
  return drops;
}

function without(raw: unknown, drops: readonly Drop[]): unknown {
  const copy: unknown = structuredClone(raw);
  for (const drop of drops) {
    let at: unknown = copy;
    for (const key of drop.path) {
      at = typeof at === 'object' && at !== null ? Reflect.get(at, key) : undefined;
    }
    if (typeof at !== 'object' || at === null) continue;
    for (const key of drop.keys) Reflect.deleteProperty(at, key);
  }
  return copy;
}

// Ergebnis wie `schema.safeParse`. Scheitert auch die zweite Prüfung, gelten die Befunde der ersten.
export function readReply<T>(schema: ReplySchema<T>, raw: unknown): z.ZodSafeParseResult<T> {
  const strict = schema.safeParse(raw);
  if (strict.success) return strict;
  const drops = unknownFields(strict.error.issues, []);
  if (drops === null || drops.length === 0) return strict;
  const retried = schema.safeParse(without(raw, drops));
  return retried.success ? retried : strict;
}
