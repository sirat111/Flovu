import { MAX_OFFER_NAME_LENGTH, type OwnerOffer, type OwnerOfferProblem } from '@fluvo/schemas';
import { NoteIcon, TrashIcon } from '../icons';
import { formatCents } from '../orders/format';
import { ActButton } from './ActButton';
import { WarningNote } from './OfferList';
import type { OfferForm } from './offer-form';
import type { PickMenu } from './offer-menu';
import { KEYS, NAME_HINT, PRICE_HINT, SAVED_RULE } from './offer-sheet-text';
import type { SheetControls } from './offer-sheet-controls';
import { gapNotes, notCheaperTitle } from './offers-text';
import { OfferField } from './OfferField';
import { OfferPick } from './OfferPick';
import { OfferStateGroup, type SheetToggle } from './OfferStateGroup';
import { OfferWhenGroups } from './OfferWhenGroups';
import type { OfferMenuState } from './use-offer-menu';
import type { FormSheet } from './use-offer-sheet';
import { BlockedLine } from '../operator/write-lock';

// Das Formular im Blatt „Angebot“ in der Reihenfolge des Prototyps: Name, Preis, Tage, Bestellarten, Auswahl, Zustand,
// Entfernen, Speichern. Beim Ändern stehen oben die Hinweise des Servers zum gespeicherten Stand; eine eigene
// Rechnung, ob das Angebot günstiger ist, macht das Blatt nicht.

export interface FormWhy {
  // Ändern geht gerade nicht (offline, Server gestört).
  readonly change: string | null;
  // „Speichern“ gesperrt: wie `change`, dazu „läuft schon“ und „nichts geändert“.
  readonly save: string | null;
}

function SavedNotes({
  offer,
  problems,
}: {
  readonly offer: OwnerOffer;
  readonly problems: readonly OwnerOfferProblem[];
}) {
  const gaps = gapNotes(problems, offer);
  return (
    <>
      {gaps.map((gap) => (
        <WarningNote
          key={gap.title}
          note={{ title: `Unvollständig: ${gap.title}`, detail: gap.detail }}
        />
      ))}
      {gaps.length === 0 && offer.not_cheaper_items.length > 0 ? (
        <WarningNote
          note={{
            title: notCheaperTitle(offer),
            detail: `Dort ist die Karte nicht teurer als ${formatCents(offer.price_cents)}. Das gilt für den gespeicherten Stand.`,
          }}
        />
      ) : null}
    </>
  );
}

export function OfferFormView({
  c,
  sheet,
  current,
  problems,
  menuState,
  why,
  busy,
  toggle,
  onReloadMenu,
  onSave,
  onAskRemove,
}: {
  readonly c: SheetControls;
  readonly sheet: FormSheet;
  // Das Angebot im zuletzt geladenen Stand; `null` beim Anlegen.
  readonly current: OwnerOffer | null;
  readonly problems: readonly OwnerOfferProblem[];
  readonly menuState: OfferMenuState;
  readonly why: FormWhy;
  readonly busy: boolean;
  readonly toggle: SheetToggle;
  readonly onReloadMenu: () => Promise<PickMenu | null>;
  readonly onSave: () => void;
  readonly onAskRemove: () => void;
}) {
  const { form, base } = sheet;
  const formErrorId = `${c.ids}-form-err`;
  const lockId = `${c.ids}-lock`;
  const locked = c.lockedWhy === null ? null : lockId;
  const edit = (change: Partial<OfferForm>, key: 'name' | 'price') =>
    void c.edit((f) => {
      const fields = { ...f.errors.fields };
      delete fields[key];
      return { ...f, ...change, errors: { ...f.errors, fields } };
    });
  return (
    <>
      <p className="panel__hint">{SAVED_RULE}</p>
      <div className="sheet__body">
        {current === null ? null : <SavedNotes offer={current} problems={problems} />}
        <OfferField
          id={`${c.ids}-name`}
          focusKey={KEYS.name}
          label="Name"
          value={form.name}
          error={form.errors.fields.name}
          hint={NAME_HINT}
          saved={sheet.conflicts.fields.name}
          maxLength={MAX_OFFER_NAME_LENGTH}
          lockedId={locked}
          say={c.say}
          onChange={(name) => edit({ name }, 'name')}
          onEnter={onSave}
        />
        <OfferField
          id={`${c.ids}-price`}
          focusKey={KEYS.price}
          label="Preis je Gericht in €"
          value={form.price}
          error={form.errors.fields.price}
          hint={PRICE_HINT}
          saved={sheet.conflicts.fields.price}
          inputMode="decimal"
          lockedId={locked}
          say={c.say}
          onChange={(price) => edit({ price }, 'price')}
          onEnter={onSave}
        />
        <OfferWhenGroups c={c} form={form} conflicts={sheet.conflicts.fields} />
        <OfferPick
          c={c}
          form={form}
          base={base}
          itemNotes={sheet.conflicts.items}
          menuState={menuState}
          onReloadMenu={onReloadMenu}
        />
        <OfferStateGroup c={c} form={form} current={current} toggle={toggle} />
        {base === null ? null : (
          <div className="sheet__group">
            <ActButton
              label="Angebot entfernen"
              icon={<TrashIcon />}
              why={why.change}
              focusKey={KEYS.remove}
              counts={c.counts}
              onBlocked={c.say}
              onPress={onAskRemove}
            />
          </div>
        )}
        {sheet.notice === null ? null : (
          <div className="note note--warning" tabIndex={-1} data-focus-key={KEYS.notice}>
            <NoteIcon />
            <div>
              <span>{sheet.notice}</span>
            </div>
          </div>
        )}
        {/* Kein `role="alert"`: Der Fokus geht hierher und liest den Text; eine Live-Region läse ihn ein zweites Mal. */}
        {form.errors.form === null ? null : (
          <p className="blocked" id={formErrorId} tabIndex={-1} data-focus-key={KEYS.formError}>
            {form.errors.form}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        <BlockedLine why={why.save} />
        {c.lockedWhy === null ? null : (
          <p className="visually-hidden" id={lockId}>
            {c.lockedWhy}
          </p>
        )}
        <ActButton
          label={busy ? 'Wird gespeichert…' : base === null ? 'Anlegen' : 'Speichern'}
          kind="primary"
          big
          why={why.save}
          busy={busy}
          {...(form.errors.form === null ? {} : { describedBy: formErrorId })}
          focusKey={KEYS.save}
          counts={c.counts}
          onBlocked={c.say}
          onPress={onSave}
        />
      </div>
    </>
  );
}
