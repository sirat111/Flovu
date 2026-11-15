// Minimaler ESM-Resolver-Hook ohne Abhängigkeiten für alles, was direkt aus den TypeScript-Quellen läuft,
// auch den Server im Image (Dockerfile).
// Der Code nutzt die NodeNext-Konvention mit .js-Endung in den Import-Pfaden (z. B. './pool.js'),
// die zur Laufzeit auf die .ts-Quelle zeigt. Node strippt zwar Typen, bildet aber .js nicht auf .ts
// ab. Dieser Hook versucht bei einem nicht auflösbaren relativen .js-Import die gleichnamige .ts-Datei.
// Tests laufen über vitest, das die Auflösung selbst erledigt.
export async function resolve(specifier, context, nextResolve) {
  if (specifier.endsWith('.js') && (specifier.startsWith('./') || specifier.startsWith('../'))) {
    try {
      return await nextResolve(specifier, context);
    } catch (error) {
      try {
        return await nextResolve(`${specifier.slice(0, -3)}.ts`, context);
      } catch {
        throw error;
      }
    }
  }
  return nextResolve(specifier, context);
}
