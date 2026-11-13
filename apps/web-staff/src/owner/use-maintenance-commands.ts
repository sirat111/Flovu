import type {
  CreateCategorySizeBody,
  CreateMenuCategoryBody,
  MaintenanceCategory,
  MaintenanceSize,
} from '@fluvo/schemas';
import type {
  CategoryCommandOutcome,
  CreateCategoryOutcome,
  CreateSizeOutcome,
  OwnerMenuApi,
  SizeCommandOutcome,
} from '../api/owner-menu';
import { categoryFailureText } from './CategoriesSheet';
import { GONE } from './menu-page';

type Categories = readonly MaintenanceCategory[] | null;

export interface MaintenanceCommandInputs {
  readonly api: OwnerMenuApi;
  // Eine Änderung zur Zeit; `null`: Es läuft schon eine.
  readonly runItem: <T extends { readonly status: string }>(
    target: string,
    send: () => Promise<T>,
  ) => Promise<T | null>;
  readonly load: () => Promise<void>;
  // Die Kategorien des Zeichnens, in dem der Befehl kam; sie benennen, was angesagt wird.
  readonly categories: Categories;
  // Der Kategorie-Filter der Seite im selben Zeichnen.
  readonly categoryId: string | null;
  readonly setCategories: (update: (current: Categories) => Categories) => void;
  readonly setCategoryId: (id: string | null) => void;
  readonly say: (text: string) => void;
  // Gelten sofort beim Schließen: ob das Blatt im Moment der Antwort noch offen ist.
  readonly categoriesOpenRef: { readonly current: boolean };
  readonly sizesOfRef: { readonly current: object | null };
}

// Kategorien: im selben Takt wie jede andere Änderung, das Blatt bleibt offen. Sofort sichtbar, was angekommen ist;
// die neue Lesung bringt danach den Stand des Servers (auch nach unklarem Ausgang).
function changeCategories(
  { setCategories }: Pick<MaintenanceCommandInputs, 'setCategories'>,
  change: (current: readonly MaintenanceCategory[]) => readonly MaintenanceCategory[],
): void {
  setCategories((current) => (current === null ? current : change(current)));
}

// Was nicht angekommen ist: `not_found` sagt immer an; jede andere Ablehnung zeigt das Blatt selbst, ist es schon zu
// (`sheetShown` gilt im Moment der Antwort), wird sie angesagt.
function sayCategoryRejection(
  { say }: Pick<MaintenanceCommandInputs, 'say'>,
  outcome: CategoryCommandOutcome | CreateCategoryOutcome | CreateSizeOutcome,
  name: string,
  sheetShown: boolean,
): void {
  if (outcome.status === 'ok' || outcome.status === 'session_expired') return;
  if (outcome.status === 'not_found') say(GONE);
  else if (!sheetShown) say(categoryFailureText(outcome, name));
}

function categoryCommands(inputs: MaintenanceCommandInputs) {
  const { api, runItem, load, categories, categoryId, setCategoryId, say } = inputs;
  const { categoriesOpenRef } = inputs;

  const categoryName = (id: string) => categories?.find((c) => c.id === id)?.name ?? '';

  const createCategory = async (
    body: CreateMenuCategoryBody,
  ): Promise<CreateCategoryOutcome | null> => {
    const outcome = await runItem('categories', () => api.createCategory(body));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories(inputs, (current) => [
        ...current.filter((c) => c.id !== outcome.categoryId),
        { id: outcome.categoryId, name: body.name, item_count: 0 },
      ]);
      say(`${body.name} angelegt. Neue Artikel können jetzt hinein.`);
    }
    sayCategoryRejection(inputs, outcome, body.name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  const renameCategory = async (
    id: string,
    name: string,
  ): Promise<CategoryCommandOutcome | null> => {
    const outcome = await runItem('categories', () => api.renameCategory(id, name));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories(inputs, (current) => current.map((c) => (c.id === id ? { ...c, name } : c)));
      say(`Kategorie heißt jetzt ${name}.`);
    }
    sayCategoryRejection(inputs, outcome, name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  const moveCategory = async (
    id: string,
    position: number,
  ): Promise<CategoryCommandOutcome | null> => {
    const name = categoryName(id);
    const outcome = await runItem('categories', () => api.moveCategory(id, position));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories(inputs, (current) => {
        const moving = current.find((c) => c.id === id);
        if (moving === undefined) return current;
        const rest = current.filter((c) => c.id !== id);
        rest.splice(position, 0, moving);
        return rest;
      });
      say(`${name} steht jetzt an Platz ${position + 1}. Gilt ab sofort für Karte und Annahme.`);
    }
    sayCategoryRejection(inputs, outcome, name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  const removeCategory = async (id: string): Promise<CategoryCommandOutcome | null> => {
    const name = categoryName(id);
    const outcome = await runItem('categories', () => api.removeCategory(id));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeCategories(inputs, (current) => current.filter((c) => c.id !== id));
      if (categoryId === id) setCategoryId(null);
      say(`${name} entfernt.`);
    }
    sayCategoryRejection(inputs, outcome, name, categoriesOpenRef.current);
    void load();
    return outcome;
  };

  return { createCategory, renameCategory, moveCategory, removeCategory };
}

// Größen einer Kategorie: anlegen, umbenennen, verschieben, entfernen, im selben Takt wie jede andere Änderung.
function sizeCommands(inputs: MaintenanceCommandInputs) {
  const { api, runItem, load, categories, say, sizesOfRef } = inputs;

  const changeSizes = (
    categoryId: string,
    change: (current: readonly MaintenanceSize[]) => readonly MaintenanceSize[],
  ) =>
    changeCategories(inputs, (current) =>
      current.map((c) => (c.id === categoryId ? { ...c, sizes: change(c.sizes ?? []) } : c)),
    );
  const sizeName = (categoryId: string, sizeId: string) =>
    categories?.find((c) => c.id === categoryId)?.sizes?.find((z) => z.id === sizeId)?.name ?? '';

  const createSize = async (
    categoryId: string,
    body: CreateCategorySizeBody,
  ): Promise<CreateSizeOutcome | null> => {
    const outcome = await runItem('sizes', () => api.createSize(categoryId, body));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => [
        ...current.filter((z) => z.id !== outcome.sizeId),
        { id: outcome.sizeId, name: body.name, priced_items: 0, sole_items: 0 },
      ]);
      say(`${body.name} angelegt. Bestellbar, sobald ein Gericht dafür einen Preis hat.`);
    }
    sayCategoryRejection(inputs, outcome, body.name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  const renameSize = async (
    categoryId: string,
    id: string,
    name: string,
  ): Promise<SizeCommandOutcome | null> => {
    const outcome = await runItem('sizes', () => api.renameSize(id, name));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => current.map((z) => (z.id === id ? { ...z, name } : z)));
      say(`Größe heißt jetzt ${name}.`);
    }
    sayCategoryRejection(inputs, outcome, name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  const moveSize = async (
    categoryId: string,
    id: string,
    position: number,
  ): Promise<SizeCommandOutcome | null> => {
    const name = sizeName(categoryId, id);
    const outcome = await runItem('sizes', () => api.moveSize(id, position));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => {
        const moving = current.find((z) => z.id === id);
        if (moving === undefined) return current;
        const rest = current.filter((z) => z.id !== id);
        rest.splice(position, 0, moving);
        return rest;
      });
      say(`${name} steht jetzt an Platz ${position + 1}. Gilt ab sofort für Karte und Annahme.`);
    }
    sayCategoryRejection(inputs, outcome, name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  const removeSize = async (categoryId: string, id: string): Promise<SizeCommandOutcome | null> => {
    const name = sizeName(categoryId, id);
    const outcome = await runItem('sizes', () => api.removeSize(id));
    if (outcome === null) return null;
    if (outcome.status === 'ok') {
      changeSizes(categoryId, (current) => current.filter((z) => z.id !== id));
      say(`${name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`);
    }
    sayCategoryRejection(inputs, outcome, name, sizesOfRef.current !== null);
    void load();
    return outcome;
  };

  return { createSize, renameSize, moveSize, removeSize };
}

// Pflege von Kategorien und Größen in den Blättern „Kategorien“ und „Größen“. Ohne eigenen Zustand: Wie die Funktionen
// der Seite entsteht es bei jedem Zeichnen neu und liest, was die Seite in diesem Zeichnen hereinreicht.
export function useMaintenanceCommands(inputs: MaintenanceCommandInputs) {
  return { ...categoryCommands(inputs), ...sizeCommands(inputs) };
}
