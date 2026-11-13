import type { MaintenanceCategory, OrderingMenuItem } from '@fluvo/schemas';
import type { ItemCommandOutcome, OwnerMenuApi } from '../api/owner-menu';
import { categoryFailureText } from './CategoriesSheet';
import { ingredientFailureText } from './IngredientsSheet';
import { LAST_PRICE, type ItemPlan, type SaveFailure } from './ItemSheet';
import { listText, NEXT_CALL } from './menu-text';

// Was `Speichern` im Blatt eines Gerichts geplant hat, ohne Zustand der Seite: in welcher Reihenfolge es geschickt wird,
// was davon angekommen ist, was danach angesagt wird und welche Ablehnung das Blatt zeigt.

const SIZE_GONE =
  'Diese Größe oder ein Extra gibt es nicht mehr. Die Preise sind neu geladen, bitte prüfen.';
const STALE =
  'Allergene oder Steuersatz hat inzwischen jemand geändert. Bitte prüfen und noch einmal speichern.';
const MOVE_STALE =
  'Die Größen haben sich inzwischen geändert. Bitte die Kategorie noch einmal wählen und speichern.';

export type PlanStep = 'details' | 'prices' | 'assign' | 'added' | 'extras' | 'removed' | 'legal';
const STEPS: readonly PlanStep[] = [
  'details',
  'prices',
  'assign',
  'added',
  'extras',
  'removed',
  'legal',
];

export interface PlanOutcome {
  readonly status: ItemCommandOutcome['status'];
  // `null`: alles angekommen.
  readonly failedAt: PlanStep | null;
  readonly outcome: ItemCommandOutcome;
}

// `backToItem`: Die Ablehnung gehört ans Blatt des Gerichts (Nummer vergeben, Stand inzwischen geändert), nicht an die
// Warnung.
export type PlanFailure = SaveFailure & { readonly backToItem: boolean };

// Das Gericht ist inzwischen weg: Das Blatt hätte nichts mehr zu zeigen.
export const ITEM_GONE = 'gone';

export function sheetFailureOf(failure: PlanFailure): SaveFailure {
  return failure.field === 'move'
    ? { field: 'move', categoryId: failure.categoryId, dropped: failure.dropped }
    : { field: failure.field, text: failure.text };
}

type PlanSend = [PlanStep, () => Promise<ItemCommandOutcome>];

// Der Reihe nach: Name/Nummer/Kategorie, Preise, Aufpreise der Extras, Allergene und Steuersatz.
export function planSends(api: OwnerMenuApi, itemId: string, plan: ItemPlan): PlanSend[] {
  const { details, prices, added, removed, assign, extras, legal } = plan;
  const sends: PlanSend[] = [];
  if (details !== null) sends.push(['details', () => api.changeDetails(itemId, details)]);
  if (prices.length > 0) {
    sends.push(['prices', () => api.changePrices(itemId, { variant_prices: [...prices] })]);
  }
  // Erst der Preis, dann wird er Preis der Größe (dieselbe Zeile, ADR 0054 Nachtrag).
  if (assign !== null) sends.push(['assign', () => api.assignPriceSize(itemId, assign)]);
  // Reihenfolge (ADR 0054): erst neue Größenpreise samt ihren Aufpreisen, dann geänderte Aufpreise der übrigen
  // Größen, entfernt wird zuletzt. So steht das Gericht zwischendurch nie ohne Preis da (`last_price`).
  for (const body of added) {
    sends.push([
      'added',
      async () => {
        const outcome = await api.setSizePrice(itemId, body);
        return outcome.status === 'ok' ? { status: 'ok', changed: outcome.changed } : outcome;
      },
    ]);
  }
  for (const extra of extras) {
    sends.push(['extras', () => api.changeOptionPrices(extra.optionId, extra.body)]);
  }
  for (const sizeId of removed) {
    sends.push(['removed', () => api.removeSizePrice(itemId, sizeId)]);
  }
  if (legal !== null) sends.push(['legal', () => api.changeLegal(itemId, legal.body)]);
  return sends;
}

// Die erste Ablehnung hält an; was davor ankam, gilt. Wiederholen ist ungefährlich: Angekommenes meldet
// `changed: false`. Die Aufpreise eines Extras zählen als ein Schritt; scheitert ein späteres Extra, zeigt die neue
// Lesung, was davor ankam.
export async function sendInOrder(sends: readonly PlanSend[]): Promise<PlanOutcome> {
  let last: ItemCommandOutcome = { status: 'ok', changed: false };
  for (const [step, send] of sends) {
    const outcome = await send();
    if (outcome.status !== 'ok') return { status: outcome.status, failedAt: step, outcome };
    last = outcome;
  }
  return { status: 'ok', failedAt: null, outcome: last };
}

export function arrivedBefore(failedAt: PlanStep | null): (step: PlanStep) => boolean {
  return (step) => failedAt === null || STEPS.indexOf(step) < STEPS.indexOf(failedAt);
}

// Der Wechsel der Kategorie, wenn er angekommen ist; sonst leer. Was danach scheiterte, nennt ihn trotzdem.
export function movedText(
  item: OrderingMenuItem,
  plan: ItemPlan,
  targetName: string,
  detailsArrived: boolean,
): string {
  const { details } = plan;
  const dropped = item.variants
    .filter((v) => details?.dropped_variant_ids?.includes(v.id) === true)
    .map((v) => v.name);
  return details?.category_id === undefined || !detailsArrived
    ? ''
    : `${plan.name} ist jetzt in ${targetName}${
        dropped.length === 0 ? '' : `; ${listText(dropped)} entfernt`
      }`;
}

export function sizeNameOf(
  categories: readonly MaintenanceCategory[] | null,
  sizeId: string | null,
): string | null {
  return sizeId === null
    ? null
    : (categories?.flatMap((c) => c.sizes ?? []).find((size) => size.id === sizeId)?.name ?? null);
}

export function savedText(plan: ItemPlan, moved: string, sizeName: string | null): string {
  return moved !== ''
    ? plan.legal !== null
      ? `${moved}; gespeichert und protokolliert.`
      : `${moved}. ${NEXT_CALL}`
    : plan.legal !== null
      ? `${plan.name} gespeichert und protokolliert.`
      : sizeName !== null
        ? `${plan.name}: Der Preis gilt jetzt für ${sizeName}. ${NEXT_CALL}`
        : `${plan.name} gespeichert. ${NEXT_CALL}`;
}

// Beim Wechsel der Kategorie (ADR 0054 Nachtrag): Was wegfiele, nennt der Server; das Blatt fragt genau das nach.
// `null`: Diese Ablehnung hat beim Wechsel keine eigene Meldung.
function moveFailureOf(
  outcome: ItemCommandOutcome,
  target: string,
  targetName: string,
  planName: string,
): PlanFailure | null {
  if (outcome.status === 'confirmation_stale') {
    return outcome.droppedVariantIds === undefined
      ? { field: 'form', text: MOVE_STALE, backToItem: true }
      : {
          field: 'move',
          categoryId: target,
          dropped: outcome.droppedVariantIds,
          backToItem: true,
        };
  }
  if (outcome.status === 'sizes_differ') {
    return {
      field: 'form',
      text: `${targetName} hat keine Größen. Ein Gericht mit Preisen je Größe kann dort nicht hin.`,
      backToItem: true,
    };
  }
  if (outcome.status === 'last_price') {
    return {
      field: 'form',
      text: `${targetName} hat keine dieser Größen; ${planName} stünde ohne Preis auf der Karte.`,
      backToItem: true,
    };
  }
  // Die Zielkategorie gibt es nicht mehr (oder das Gericht; dann schließt die neue Lesung das Blatt).
  if (outcome.status === 'not_found') {
    return {
      field: 'form',
      text: `${targetName === '' ? 'Diese Kategorie' : targetName} gibt es nicht mehr. Die Liste ist neu geladen.`,
      backToItem: true,
    };
  }
  return null;
}

// Die Ablehnung, die das Blatt oder die Warnung zeigt. `null`: nichts zu zeigen (Sitzung abgelaufen).
export function planFailureOf(
  outcome: ItemCommandOutcome,
  failedAt: PlanStep,
  plan: ItemPlan,
  targetName: string,
): PlanFailure | typeof ITEM_GONE | null {
  const target = plan.details?.category_id;
  if (failedAt === 'details' && target !== undefined) {
    const moveFailure = moveFailureOf(outcome, target, targetName, plan.name);
    if (moveFailure !== null) return moveFailure;
  }
  switch (outcome.status) {
    case 'session_expired':
      return null;
    case 'not_found':
      // Beim Setzen oder Entfernen eines Größenpreises fehlt die Größe oder ein Extra, nicht das Gericht.
      if (failedAt === 'added' || failedAt === 'removed' || failedAt === 'assign') {
        return { field: 'form', text: SIZE_GONE, backToItem: true };
      }
      return ITEM_GONE;
    case 'item_number_taken':
      return {
        field: 'number',
        text: `Nummer ${plan.details?.item_number ?? ''} gibt es schon.`,
        backToItem: true,
      };
    case 'last_price':
      return { field: 'prices', text: LAST_PRICE, backToItem: true };
    case 'price_missing':
      return {
        field: 'form',
        text: 'Für eine neue Größe fehlt ein Aufpreis. Bitte alle Aufpreise eintragen, auch 0,00.',
        backToItem: true,
      };
    case 'has_single_price':
    case 'no_single_price':
    case 'has_price':
    case 'sizes_differ':
      return { field: 'form', text: categoryFailureText(outcome, plan.name), backToItem: true };
    case 'confirmation_stale':
      return { field: 'form', text: STALE, backToItem: true };
    default:
      return { field: 'form', text: ingredientFailureText(outcome), backToItem: false };
  }
}
