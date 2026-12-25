import { useOrderPages } from '../late/use-order-pages';
import { useWorkHold } from '../pwa/work-holds';

// Das Detailblatt allein liest nur und kommt nach einem Neuladen aus der Adresse wieder; jede Ebene darauf (Rückfrage,
// Storno mit Freitext, Adresse nachtragen) liegt nur im Arbeitsspeicher und hält eine neue Fassung auf. „Ändern“ zählt
// erst, wenn die Ansicht geladen ist: Vorher ist nichts getippt, und die neue Fassung ist vielleicht das, was fehlt.
export function useLayerHold(layer: { readonly kind: string } | null): void {
  const { state } = useOrderPages();
  useWorkHold(layer !== null && (layer.kind !== 'amend' || state.kind === 'ready'));
}
