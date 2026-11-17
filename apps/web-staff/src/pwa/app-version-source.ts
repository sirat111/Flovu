// Woher die sichtbare Fassungskennung beim Bauen kommt. Der Wert steht im ausgelieferten Bündel und in der
// Oberfläche: darum nur Zeichen einer Kennung, und ein unbrauchbarer gesetzter Wert bricht den Bau laut ab,
// ohne ihn zu wiederholen, statt still eine falsche Fassung zu zeigen.

const FALLBACK = 'dev';
const SET_VERSION = /^[0-9A-Za-z][0-9A-Za-z._-]{0,39}$/;
const GIT_SHA = /^[0-9a-f]{4,40}$/;

export function resolveAppVersion(
  envValue: string | undefined,
  readGitSha: () => string | null,
): string {
  const set = envValue?.trim() ?? '';
  if (set !== '') {
    if (!SET_VERSION.test(set)) {
      throw new Error(
        'FLOVU_APP_VERSION: nur Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich, höchstens 40 Zeichen.',
      );
    }
    return set;
  }
  const sha = readGitSha()?.trim() ?? '';
  return GIT_SHA.test(sha) ? sha : FALLBACK;
}
