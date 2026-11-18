import type { OwnerOffer } from '@fluvo/schemas';
import { isDirty, type OfferForm } from './offer-form';
import { mergeWith, sameStored, type Conflicts, type Merged } from './offer-merge';
import type { ReloadOutcome } from './use-offers-load';

// Nach einem veralteten Stand (`stale`: der Server kennt einen Abgang nicht mehr oder einen Zugang schon), einem
// unklaren Ausgang beim Ändern oder einer Erfolgsantwort, die die neu geladene Liste nicht zeigt (`unsaved`: etwa
// eine Wiederholung unter altem Schlüssel, die der Server nicht noch einmal schreibt): Was der neu geladene Stand für
// das offene Blatt heißt. Verglichen wird dreifach (`mergeWith`): Was der Inhaber geändert hat, bleibt; was er nicht
// angefasst hat, kommt vom neuen Stand. Danach ist der neue Stand der Vergleichsstand, und es geht nur noch hinaus,
// was dort fehlt. Ob ein Angebot so gilt, rechnet hier niemand.

export type RealignCause = 'stale' | 'unclear' | 'unsaved';

export type Realigned =
  | { readonly kind: 'session_expired' }
  // Das Angebot steht nicht mehr in der Liste.
  | { readonly kind: 'gone' }
  // Der neue Stand hat schon alles, was der Inhaber geändert hat.
  | { readonly kind: 'reached'; readonly offer: OwnerOffer }
  // Es bleibt etwas zu speichern; verglichen wird mit `offer`, das Formular zeigt `form`.
  | {
      readonly kind: 'open';
      readonly offer: OwnerOffer;
      readonly form: OfferForm;
      readonly conflicts: Conflicts;
      readonly notice: string;
    }
  // Abgelehnt, obwohl das Angebot unverändert dasteht: Der Grund liegt woanders (etwa an der Karte).
  | { readonly kind: 'unchanged'; readonly offer: OwnerOffer }
  // Das Neuladen ist gescheitert: Alles bleibt, wie es ist.
  | { readonly kind: 'kept'; readonly notice: string };

const NOT_IN_LIST = 'Die Änderung steht nicht in der neu geladenen Liste.';

const OPEN: Readonly<Record<RealignCause, string>> = {
  stale: 'Das Angebot wurde inzwischen anders gespeichert. Bitte prüfen und erneut speichern.',
  unsaved: `${NOT_IN_LIST} Bitte prüfen und noch einmal speichern.`,
  unclear:
    'Keine sichere Antwort vom Server. Der Stand ist neu geladen, die Änderung steht noch nicht darin. Bitte prüfen und noch einmal speichern.',
};

const KEPT: Readonly<Record<RealignCause, string>> = {
  unsaved:
    'Die Liste ließ sich nicht neu laden. Bitte die Verbindung prüfen und in der Liste nachsehen, ob die Änderung gespeichert ist.',
  stale:
    'Das ließ sich so nicht speichern, und die Liste ließ sich nicht neu laden. Bitte die Verbindung prüfen und noch einmal speichern.',
  unclear:
    'Keine sichere Antwort vom Server, und die Liste ließ sich nicht neu laden. Bitte die Verbindung prüfen und noch einmal speichern.',
};

function openNotice(cause: RealignCause, merged: Merged): string {
  if (merged.changed.length === 0) return OPEN[cause];
  return [
    ...(cause === 'unclear' ? ['Keine sichere Antwort vom Server.'] : []),
    ...(cause === 'unsaved' ? [NOT_IN_LIST] : []),
    `Inzwischen geändert: ${merged.changed.join(', ')}.`,
    ...(merged.removedConflicts === 0
      ? []
      : ['Wo du ein Gericht herausgenommen hast, gilt beim Speichern deine Eingabe.']),
    'Deine Änderungen sind noch nicht gespeichert — bitte prüfen und speichern.',
  ].join(' ');
}

export function realignOf(
  form: OfferForm,
  base: OwnerOffer,
  reloaded: ReloadOutcome,
  cause: RealignCause,
  previous?: Conflicts,
): Realigned {
  if (reloaded.kind === 'session_expired') return { kind: 'session_expired' };
  if (reloaded.kind === 'failed') return { kind: 'kept', notice: KEPT[cause] };
  const offer = reloaded.data.offers.find((o) => o.id === base.id);
  if (offer === undefined) return { kind: 'gone' };
  const merged = mergeWith(form, base, offer, previous);
  if (!isDirty(merged.form, offer)) return { kind: 'reached', offer };
  if (cause === 'stale' && sameStored(offer, base)) return { kind: 'unchanged', offer };
  return {
    kind: 'open',
    offer,
    form: merged.form,
    conflicts: merged.conflicts,
    notice: openNotice(cause, merged),
  };
}
