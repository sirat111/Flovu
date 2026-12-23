import type { Allergen, TaxRate } from '@fluvo/schemas';
import { DisclosureIcon } from '../icons';
import { ChoiceChips } from './ChoiceChips';
import { ALLERGENS, TAX_RATES, toggleAllergen, type LegalStand } from './legal-text';

// Aufklappbereich „Allergene und Steuersatz“ im Blatt eines Gerichts. Gezeigt wird der gewählte Stand; jede Wahl geht
// als ganzer neuer Stand zurück, gespeichert wird erst mit dem Blatt. Gesperrt (Betreiber-Zugriff) sagt ein Tipp auf
// einen Chip den Grund an (`onBlocked`).
export function ItemLegalSection({
  open,
  onToggle,
  stand,
  onChange,
  onBlocked,
}: {
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  // `null`: Die Angaben laden gerade nicht.
  readonly stand: LegalStand | null;
  readonly onChange: (stand: LegalStand) => void;
  readonly onBlocked: (why: string) => void;
}) {
  return (
    <details className="more" open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
      <summary>
        <DisclosureIcon />
        Allergene und Steuersatz
      </summary>
      <div className="more__body">
        {stand === null ? (
          <p className="panel__hint" role="status">
            Allergene und Steuersatz laden gerade nicht.
          </p>
        ) : (
          <>
            <ChoiceChips<Allergen>
              title="Allergene"
              permission="menu"
              options={ALLERGENS}
              isOn={(id) => stand.allergens.includes(id)}
              onPick={(id) =>
                onChange({ ...stand, allergens: toggleAllergen(stand.allergens, id) })
              }
              onBlocked={onBlocked}
              hint={
                <p className="panel__hint">Ohne Angabe sagt die KI „Dazu habe ich keine Angabe“.</p>
              }
            />
            <ChoiceChips<TaxRate>
              title="Steuersatz"
              permission="menu"
              options={TAX_RATES}
              isOn={(id) => id === stand.tax}
              onPick={(id) => onChange({ ...stand, tax: id })}
              onBlocked={onBlocked}
            />
          </>
        )}
      </div>
    </details>
  );
}
