// Adressen des Bereichs. Beträge und Stichtag stehen nie in einer Adresse.
export const PRICE_LIST_PATH = '/preisliste';
// Stück hinter dem Bereich, unter dem das Formular liegt; jede andere Unterseite ist eine Fassung unter ihrer Kennung.
export const NEW_VERSION = 'neu';
export const NEW_VERSION_PATH = `${PRICE_LIST_PATH}/${NEW_VERSION}`;

export function versionPath(id: string): string {
  return `${PRICE_LIST_PATH}/${id}`;
}
