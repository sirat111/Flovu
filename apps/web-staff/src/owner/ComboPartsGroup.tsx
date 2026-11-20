import type { OwnerCombo } from '@fluvo/schemas';
import { InfoIcon, PlusIcon } from '../icons';
import { ActButton } from './ActButton';
import { COMBO_KEYS, partHeadKey } from './combo-check';
import {
  addPart,
  comboFormOf,
  componentsOf,
  editPick,
  MAX_PIECES,
  partHasErrors,
  piecesOf,
  removePart,
  toggleOpen,
  undoRemove,
  type ComboForm,
} from './combo-form';
import type { ViewContext } from './combo-sheet-view';
import { componentIssues, partSummary } from './combo-text';
import { ComboPartBody, ComboPartHead, FULL_WHY, type PartControls } from './ComboPartView';
import type { SheetControls } from './offer-sheet-controls';

// „Bestandteile“ im Blatt „Kombi“ (Prototyp kombi.js): die Liste der Bestandteile, höchstens einer aufgeklappt,
// „Rückgängig“ nach dem Entfernen und „Bestandteil hinzufügen“. Auf- und Zuklappen ändert keine Eingabe und geht auch,
// solange gesendet wird; wie jede Handlung beendet es „Rückgängig“.

// Hinweise des Servers zu einem gespeicherten Bestandteil, solange er im Blatt unverändert ist.
function savedNotesOf(current: OwnerCombo | null, form: ComboForm, index: number) {
  if (current === null) return [];
  const saved = componentsOf(comboFormOf(current).parts, () => false)?.[index];
  const now = componentsOf(form.parts.slice(index, index + 1), () => false)?.[0];
  if (saved === undefined || JSON.stringify(saved) !== JSON.stringify(now)) return [];
  return componentIssues(current, index);
}

function movedText(count: number, index: number): string {
  const rest = count - 1 - index;
  if (rest === 0) return '';
  return rest === 1
    ? ` Bestandteil ${index + 2} heißt jetzt ${index + 1}.`
    : ' Die folgenden rücken eine Nummer vor.';
}

function UndoNote({ v, form }: { readonly v: ViewContext; readonly form: ComboForm }) {
  const { host } = v;
  const { undo } = form;
  if (undo === null) return null;
  return (
    <div className="note note--info">
      <InfoIcon />
      <div>
        <b>{`Bestandteil ${undo.index + 1} entfernt`}</b>
        <span>{partSummary(undo.part, { ...v.names, saved: null })}</span>
      </div>
      <div className="note__acts">
        <ActButton
          label="Rückgängig"
          srLabel={`Bestandteil ${undo.index + 1} zurückholen`}
          why={null}
          focusKey={COMBO_KEYS.undo}
          counts={v.counts}
          onBlocked={host.announce}
          onPress={() => {
            if (!host.editing.edit(undoRemove)) return;
            host.announce(`Bestandteil ${undo.index + 1} ist zurück.`);
            host.requestFocus(partHeadKey(undo.index));
          }}
        />
      </div>
    </div>
  );
}

export function PartsGroup({ v }: { readonly v: ViewContext }) {
  const { host, sheet, current, head } = v;
  const { editing } = host;
  const { form } = sheet;
  const pieces = piecesOf(form.parts);
  const groupId = `${host.ids}-parts`;
  const toggle = (index: number) => {
    editing.view((f) => toggleOpen(f, index));
    host.requestFocus(partHeadKey(index));
  };
  const remove = (index: number) => {
    if (!editing.edit((f) => removePart(f, index))) return;
    host.announce(
      `Bestandteil ${index + 1} entfernt.${movedText(form.parts.length, index)} Rückgängig unter den Bestandteilen.`,
    );
    host.requestFocus(COMBO_KEYS.undo);
  };
  const add = () => {
    if (!editing.edit(addPart)) return;
    host.announce(
      `Bestandteil ${form.parts.length + 1} hinzugefügt. Jetzt wählen, was dazugehört.`,
    );
    host.requestFocus(['mode-category', partHeadKey(form.parts.length)]);
  };
  return (
    <div className="sheet__group">
      <h3 id={groupId}>{`Bestandteile · ${pieces} von höchstens ${MAX_PIECES} Stück`}</h3>
      {form.parts.length === 0 ? (
        <p className="panel__hint">Noch kein Bestandteil.</p>
      ) : (
        <ol className="kparts" aria-labelledby={groupId}>
          {form.parts.map((part, index) => {
            const c: SheetControls = {
              ...head,
              ids: `${host.ids}-p${part.key}`,
              edit: (change) => editing.edit((f) => editPick(f, index, change)),
            };
            const pc: PartControls = {
              c,
              edit: editing.edit,
              menuState: host.menuState,
              onReloadMenu: host.loadMenu,
            };
            const open = form.open === index;
            const saved = current?.components[index] ?? null;
            return (
              <li key={part.key} className={partHasErrors(part) ? 'kpart kpart--error' : 'kpart'}>
                <ComboPartHead
                  part={part}
                  index={index}
                  open={open}
                  summary={partSummary(part, { ...v.names, saved })}
                  c={c}
                  onToggle={() => toggle(index)}
                />
                {open ? (
                  <ComboPartBody
                    form={form}
                    part={part}
                    index={index}
                    pc={pc}
                    toppings={host.toppings.stateOf(part.pick)}
                    savedNotes={savedNotesOf(current, form, index)}
                    onRetryToppings={() => host.toppings.retry(part.pick)}
                    onRemove={() => remove(index)}
                    onDone={() => toggle(index)}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      <UndoNote v={v} form={form} />
      {form.partsError === null ? null : (
        <p className="field__error" id={`${groupId}-err`}>
          {form.partsError}
        </p>
      )}
      <div>
        <ActButton
          label="Bestandteil hinzufügen"
          icon={<PlusIcon />}
          why={head.lockedWhy ?? (pieces >= MAX_PIECES ? FULL_WHY : null)}
          {...(form.partsError === null ? {} : { describedBy: `${groupId}-err` })}
          focusKey={COMBO_KEYS.addPart}
          counts={v.counts}
          onBlocked={host.announce}
          onPress={add}
        />
      </div>
      <p className="panel__hint">
        Ein Bestandteil ist eine Wahl, zum Beispiel „eine große Pizza nach Wahl“. Gleiche Teile über
        die Anzahl zusammenfassen.
      </p>
    </div>
  );
}
