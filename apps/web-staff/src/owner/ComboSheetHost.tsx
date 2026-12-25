import { useEffect } from 'react';
import { MAX_OFFER_NAME_LENGTH } from '@fluvo/schemas';
import { TrashIcon } from '../icons';
import { ActButton } from './ActButton';
import { COMBO_KEYS, comboEditKey } from './combo-check';
import { editHead, type ComboForm } from './combo-form';
import { comboDishFinder } from './combo-sheet-state';
import type { ComboSheetHostProps, ViewContext } from './combo-sheet-view';
import { COMBO_SAVED_RULE } from './combo-text';
import { PartsGroup } from './ComboPartsGroup';
import { RemoveAsk, SaveBar, SavedState, StateGroup, TopNotes } from './ComboSheetParts';
import { OfferField } from './OfferField';
import { OfferSheet } from './OfferSheet';
import { OfferWhenGroups } from './OfferWhenGroups';
import { NO_CONFLICTS } from './offer-merge';
import type { SheetControls } from './offer-sheet-controls';
import { KEYS, NAME_HINT } from './offer-sheet-text';
import { BUSY_WHY } from './use-offer-toggle';

export type { ComboSheetHostProps } from './combo-sheet-view';

// Das offene Blatt „Kombi“ (Prototyp kombi.js) in der Reihenfolge des Prototyps: oben, was der Server gesagt hat
// (unklarer Ausgang, Ablehnung mit „Zur Stelle“), dann Name, Kombipreis, Tage, Bestellarten, Bestandteile, Zustand,
// Entfernen und unten „Anlegen“ bzw. „Speichern“. Teile des Tagespreis-Blatts übernehmen Grundfelder und Auswahl.

const PRICE_HINT =
  'Für alle Bestandteile zusammen. Extras über die inklusiven Beläge hinaus kommen obendrauf.';

function ComboFormView({ v }: { readonly v: ViewContext }) {
  const { host, sheet, current, head, removeWhy, saveWhy } = v;
  const { editing, list } = host;
  const { form } = sheet;
  const locked = head.lockedWhy === null ? null : `${host.ids}-lock`;
  const sumId = `${host.ids}-cardsum`;
  const setHead = (change: Partial<ComboForm['head']>, key: 'name' | 'price') =>
    void editing.edit((f) =>
      editHead(f, (h) => {
        const fields = { ...h.errors.fields };
        delete fields[key];
        return { ...h, ...change, errors: { ...h.errors, fields } };
      }),
    );
  const save = () => void editing.save(saveWhy);
  const failure =
    list.failure !== null && list.failure.offerId === current?.id ? list.failure.text : null;
  return (
    <>
      <p className="panel__hint">{COMBO_SAVED_RULE}</p>
      <div className="sheet__body">
        <TopNotes sheet={sheet} onGoTo={editing.goToError} counts={v.counts} say={host.announce} />
        <OfferField
          id={`${host.ids}-name`}
          focusKey={KEYS.name}
          label="Name"
          value={form.head.name}
          error={form.head.errors.fields.name}
          hint={NAME_HINT}
          maxLength={MAX_OFFER_NAME_LENGTH}
          lockedId={locked}
          say={host.announce}
          onChange={(name) => setHead({ name }, 'name')}
          onEnter={save}
        />
        <OfferField
          id={`${host.ids}-price`}
          focusKey={KEYS.price}
          label="Kombipreis in €"
          value={form.head.price}
          error={form.head.errors.fields.price}
          hint={PRICE_HINT}
          inputMode="decimal"
          lockedId={locked}
          {...(current?.cheapest_list_price_sum_cents == null ? {} : { describedBy: sumId })}
          say={host.announce}
          onChange={(price) => setHead({ price }, 'price')}
          onEnter={save}
        />
        <SavedState current={current} sumId={sumId} />
        <OfferWhenGroups c={head} form={form.head} conflicts={NO_CONFLICTS.fields} />
        <PartsGroup v={v} />
        <StateGroup
          c={head}
          form={form}
          current={current}
          toggle={{
            why: removeWhy,
            busy: current !== null && list.toggle.busyId === current.id,
            failure,
            onToggle: () => {
              if (current !== null)
                void list.toggle.toggle(current, { success: COMBO_KEYS.toggle });
            },
          }}
        />
        {sheet.base === null ? null : (
          <div className="sheet__group">
            <ActButton
              label="Kombi entfernen"
              icon={<TrashIcon />}
              popup
              why={removeWhy}
              focusKey={COMBO_KEYS.removeAsk}
              counts={v.counts}
              onBlocked={host.announce}
              onPress={editing.askRemove}
            />
          </div>
        )}
      </div>
      <SaveBar v={v} />
    </>
  );
}

export function ComboSheetHost(props: ComboSheetHostProps) {
  const { editing, list, toppings, changeWhy } = props;
  const { sheet } = editing;
  const openPick =
    sheet === null || sheet.form.open === null
      ? null
      : (sheet.form.parts[sheet.form.open]?.pick ?? null);
  const { want } = toppings;
  // Die Beläge der offenen Auswahl, sobald sie vollständig ist; einmal je Auswahl.
  useEffect(() => {
    want(openPick);
  }, [openPick, want]);
  if (sheet === null) return null;
  const { base } = sheet;
  const current =
    base === null ? null : (list.data?.combos.find((combo) => combo.id === base.id) ?? base);
  const busyWhy = editing.busy || list.toggle.busyId !== null ? BUSY_WHY : null;
  const removeWhy = changeWhy ?? busyWhy;
  const consequencesId = `${props.ids}-combo-consequences`;
  const title = base === null ? 'Neue Kombi' : sheet.ask ? `${base.name} entfernen?` : base.name;
  const menu = props.menuState.kind === 'ready' ? props.menuState.menu : null;
  const dishOf = comboDishFinder(menu, base);
  return (
    <OfferSheet
      ids={props.ids}
      title={title}
      describedBy={sheet.ask ? consequencesId : null}
      said={props.said}
      // Solange gesendet wird, bleibt das Blatt offen und sagt warum.
      changed={busyWhy === null && editing.isChanged()}
      asks={sheet.ask}
      onBack={editing.back}
    >
      {(counts, leave) => {
        if (sheet.ask && current !== null) {
          return (
            <RemoveAsk
              consequencesId={consequencesId}
              combo={current}
              why={removeWhy}
              error={sheet.askError}
              counts={counts}
              say={props.announce}
              onRemove={() => void editing.remove(removeWhy)}
              onOffInstead={() =>
                leave(() => {
                  editing.drop(sheet.token);
                  void list.toggle.toggle(current, { always: comboEditKey(current.id) });
                })
              }
            />
          );
        }
        const head: SheetControls = {
          ids: props.ids,
          counts,
          say: props.announce,
          lastSaidId: props.lastSaidId,
          requestFocus: props.requestFocus,
          edit: (change) => editing.edit((f) => editHead(f, change)),
          lockedWhy: editing.busy ? BUSY_WHY : null,
          dishOf,
        };
        const v: ViewContext = {
          host: props,
          sheet,
          current,
          head,
          names: { menu, dishOf },
          counts,
          removeWhy,
          saveWhy: editing.saveWhy(removeWhy),
        };
        return <ComboFormView v={v} />;
      }}
    </OfferSheet>
  );
}
