import type { MaintenanceCategory, MaintenanceItem, OrderingMenuItem } from '@fluvo/schemas';
import type { OwnerMenuApi } from '../api/owner-menu';
import {
  arrivedBefore,
  ITEM_GONE,
  movedText,
  planFailureOf,
  planSends,
  savedText,
  sendInOrder,
  sheetFailureOf,
  sizeNameOf,
  type PlanFailure,
  type PlanStep,
} from './item-plan';
import { SAVE_KEY, type ItemPlan, type SaveFailure } from './ItemSheet';
import { GONE, PAGE_TITLE_KEY } from './menu-page';

type Facts = ReadonlyMap<string, MaintenanceItem> | null;

interface LegalAsk {
  readonly plan: ItemPlan;
  readonly error: string | null;
}

export interface ItemPlanInputs {
  readonly api: OwnerMenuApi;
  // Eine Änderung zur Zeit; `null`: Es läuft schon eine.
  readonly runItem: <T extends { readonly status: string }>(
    target: string,
    send: () => Promise<T>,
  ) => Promise<T | null>;
  readonly applyLocally: (
    itemId: string,
    change: (item: OrderingMenuItem) => OrderingMenuItem,
  ) => void;
  readonly setFacts: (update: (current: Facts) => Facts) => void;
  readonly load: () => Promise<void>;
  // Die Kategorien des Zeichnens, in dem gespeichert wurde; sie benennen Ziel und Größe in der Ansage.
  readonly categories: readonly MaintenanceCategory[] | null;
  readonly closeSheet: () => void;
  readonly say: (text: string) => void;
  readonly focusSoon: (key: string) => void;
  readonly setLegalAsk: (ask: LegalAsk | null) => void;
  readonly setSheetFailure: (failure: SaveFailure | null) => void;
  readonly setSheetFocus: (key: string) => void;
}

// Sofort sichtbar, was angekommen ist; die neue Lesung bringt danach den Stand des Servers.
function applyArrived(
  itemId: string,
  plan: ItemPlan,
  arrived: (step: PlanStep) => boolean,
  { applyLocally, setFacts }: Pick<ItemPlanInputs, 'applyLocally' | 'setFacts'>,
): void {
  const { details, prices, extras, legal } = plan;
  if (details !== null && arrived('details')) {
    applyLocally(itemId, (current) => ({
      ...current,
      name: details.name ?? current.name,
      item_number: details.item_number === undefined ? current.item_number : details.item_number,
    }));
  }
  if (prices.length > 0 && arrived('prices')) {
    applyLocally(itemId, (current) => ({
      ...current,
      variants: current.variants.map((v) => ({
        ...v,
        price_cents: prices.find((c) => c.variant_id === v.id)?.price_cents ?? v.price_cents,
      })),
    }));
  }
  if (extras.length > 0 && arrived('extras')) {
    applyLocally(itemId, (current) => ({
      ...current,
      options: current.options.map((o) => {
        const sent = extras.find((e) => e.optionId === o.id)?.body.surcharges;
        if (sent === undefined) return o;
        const kept = o.surcharges.filter((s) => !sent.some((n) => n.variant_id === s.variant_id));
        return { ...o, surcharges: [...kept, ...sent] };
      }),
    }));
  }
  if (legal !== null && arrived('legal')) {
    setFacts((current) => {
      const known = current?.get(itemId);
      if (current === null || known === undefined) return current;
      const next = new Map(current);
      next.set(itemId, {
        ...known,
        allergens: legal.body.allergens ?? known.allergens,
        tax_rate: legal.body.tax_rate ?? known.tax_rate,
      });
      return next;
    });
  }
}

// Speichern im Blatt eines Gerichts. Ohne eigenen Zustand: Wie die Funktionen der Seite entsteht es bei jedem Zeichnen
// neu und liest, was die Seite in diesem Zeichnen hereinreicht.
export function useItemPlan(inputs: ItemPlanInputs) {
  const { api, runItem, load, categories, closeSheet, say, focusSoon } = inputs;
  const { setLegalAsk, setSheetFailure, setSheetFocus } = inputs;

  // Schickt, was `Speichern` geplant hat, der Reihe nach (`planSends`); die erste Ablehnung hält an.
  const sendPlan = async (item: OrderingMenuItem, plan: ItemPlan): Promise<PlanFailure | null> => {
    const result = await runItem(item.id, () => sendInOrder(planSends(api, item.id, plan)));
    if (result === null) return null;
    const failedAt = result.failedAt;
    const arrived = arrivedBefore(failedAt);
    applyArrived(item.id, plan, arrived, inputs);
    // Auch nach einem unklaren Ausgang: Der Stand des Servers zeigt, was angekommen ist.
    void load();
    const target = plan.details?.category_id;
    const targetName =
      target === undefined ? '' : (categories?.find((c) => c.id === target)?.name ?? '');
    const moved = movedText(item, plan, targetName, arrived('details'));
    if (failedAt === null) {
      closeSheet();
      say(savedText(plan, moved, sizeNameOf(categories, plan.assign)));
      return null;
    }
    const failure = planFailureOf(result.outcome, failedAt, plan, targetName);
    if (failure === ITEM_GONE) {
      closeSheet();
      focusSoon(PAGE_TITLE_KEY);
      say(moved === '' ? GONE : `${moved}. ${GONE}`);
      return null;
    }
    if (moved === '' || failure === null || failure.field === 'move') return failure;
    // Angekommen ist der Wechsel; die spätere Ablehnung steht dahinter.
    return { ...failure, text: `${moved}. ${failure.text}` };
  };

  // „Speichern“ im Blatt: Allergene und Steuersatz erst nach der Warnung, alles andere sofort.
  const savePlan = async (item: OrderingMenuItem, plan: ItemPlan): Promise<SaveFailure | null> => {
    if (
      plan.details === null &&
      plan.prices.length === 0 &&
      plan.added.length === 0 &&
      plan.removed.length === 0 &&
      plan.assign === null &&
      plan.extras.length === 0 &&
      plan.legal === null
    ) {
      closeSheet();
      say(`${item.name} ist unverändert.`);
      return null;
    }
    if (plan.legal !== null) {
      setLegalAsk({ plan, error: null });
      return null;
    }
    const failure = await sendPlan(item, plan);
    return failure === null ? null : sheetFailureOf(failure);
  };

  const confirmLegal = async (item: OrderingMenuItem, plan: ItemPlan) => {
    const failure = await sendPlan(item, plan);
    if (failure === null) return;
    if (failure.backToItem || failure.field === 'move') {
      setLegalAsk(null);
      setSheetFailure(sheetFailureOf(failure));
      if (failure.field !== 'move') setSheetFocus(SAVE_KEY);
      return;
    }
    setLegalAsk({ plan, error: failure.text });
  };

  return { savePlan, confirmLegal };
}
