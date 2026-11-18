import type { OwnerOffer } from '@fluvo/schemas';
import { TickIcon } from '../icons';
import { ActButton } from './ActButton';
import type { OfferForm } from './offer-form';
import type { SheetControls } from './offer-sheet-controls';
import { KEYS } from './offer-sheet-text';
import { RadioChips } from './RadioChips';

// An oder aus im Blatt „Angebot“: beim Anlegen die Wahl „Gleich an / Erst einmal aus“, beim Ändern der Schalter der
// Liste — er wirkt sofort, ohne Speichern.

export interface SheetToggle {
  readonly why: string | null;
  readonly busy: boolean;
  // Was das letzte Schalten dieses Angebots hinterlassen hat; `null`: nichts.
  readonly failure: string | null;
  readonly onToggle: () => void;
}

export function OfferStateGroup({
  c,
  form,
  current,
  toggle,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly current: OwnerOffer | null;
  readonly toggle: SheetToggle;
}) {
  const head = `${c.ids}-active`;
  if (current === null) {
    return (
      <div className="sheet__group">
        <h3 id={head}>Nach dem Anlegen</h3>
        <RadioChips
          labelledBy={head}
          options={[
            { id: 'on', label: 'Gleich an' },
            { id: 'off', label: 'Erst einmal aus' },
          ].map((option) => ({
            id: option.id,
            content: (on) => (
              <>
                {on ? <TickIcon /> : null}
                {option.label}
              </>
            ),
          }))}
          checked={form.active ? 'on' : 'off'}
          focusKeyOf={(id) => `active-${id}`}
          counts={c.counts}
          onChoose={(id) => c.edit((f) => ({ ...f, active: id === 'on' }))}
        />
      </div>
    );
  }
  const failureId = `${c.ids}-toggle-failure`;
  return (
    <div className="sheet__group">
      <h3>Zustand</h3>
      <div className="ostate">
        <p>
          Das Angebot ist <b>{current.active ? 'an' : 'aus'}</b>.
        </p>
        <ActButton
          label={toggle.busy ? 'Wird gespeichert…' : current.active ? 'Ausschalten' : 'Einschalten'}
          why={toggle.why}
          busy={toggle.busy}
          {...(toggle.failure === null ? {} : { describedBy: failureId })}
          focusKey={KEYS.toggle}
          counts={c.counts}
          onBlocked={c.say}
          onPress={toggle.onToggle}
        />
      </div>
      {toggle.failure === null ? null : (
        <p className="blocked" id={failureId}>
          {toggle.failure}
        </p>
      )}
      <p className="panel__hint">Wirkt sofort, ohne Speichern.</p>
    </div>
  );
}
