import type { MouseEvent } from 'react';
import type { OwnerCombo } from '@fluvo/schemas';
import { AlertIcon, InfoIcon, TickIcon } from '../icons';
import { formatCents } from '../orders/format';
import { ActButton } from './ActButton';
import { COMBO_KEYS } from './combo-check';
import { partHasErrors, type ComboForm } from './combo-form';
import { partTopText } from './combo-save-result';
import {
  COMBO_REALIGN,
  COMBO_UNCLEAR_CREATE,
  REALIGN_KEY,
  UNCLEAR_KEY,
  type ComboSheet,
} from './combo-sheet-state';
import type { ViewContext } from './combo-sheet-view';
import { comboNotes } from './combo-text';
import type { SheetControls } from './offer-sheet-controls';
import { KEYS } from './offer-sheet-text';
import { RadioChips } from './RadioChips';
import { BlockedLine } from '../operator/write-lock';

// Teile des Blatts „Kombi“ (Prototyp kombi.js): was der Server gesagt hat, oben im Blatt mit Fokus (unklarer Ausgang,
// Ablehnung mit „Zur Stelle“), der gespeicherte Stand, an oder aus, die Rückfrage beim Entfernen und „Speichern“.

// Der Hinweis oben als Text und die Stelle, zu der „Zur Stelle“ führt; die Nummer des Bestandteils gilt für den Stand,
// der gerade dasteht.
export function topOf(
  form: ComboForm,
): { readonly text: string; readonly part: number | null } | null {
  const { top } = form;
  if (top === null) return null;
  if (top.kind === 'text') return { text: top.text, part: null };
  const index = form.parts.findIndex(partHasErrors);
  return index < 0 ? null : { text: partTopText(index, top.menu), part: index };
}

export function TopNotes({
  sheet,
  onGoTo,
  counts,
  say,
}: {
  readonly sheet: ComboSheet;
  readonly onGoTo: () => void;
  readonly counts: (event: MouseEvent) => boolean;
  readonly say: (text: string) => void;
}) {
  const top = topOf(sheet.form);
  return (
    <>
      {sheet.unclear ? (
        <div className="note note--warning" tabIndex={-1} data-focus-key={UNCLEAR_KEY}>
          <AlertIcon />
          <div>
            <b>Nicht sicher, ob die Kombi angelegt ist</b>
            <span>{COMBO_UNCLEAR_CREATE}</span>
          </div>
        </div>
      ) : null}
      {sheet.realign ? (
        <div className="note note--warning" tabIndex={-1} data-focus-key={REALIGN_KEY}>
          <AlertIcon />
          <div>
            <b>Nicht sicher, ob die Änderung gespeichert ist</b>
            <span>{COMBO_REALIGN}</span>
          </div>
        </div>
      ) : null}
      {/* Kein `role="alert"`: Der Fokus geht hierher und liest den Text; eine Live-Region läse ihn ein zweites Mal. */}
      {top === null ? null : (
        <div className="note note--error" tabIndex={-1} data-focus-key={COMBO_KEYS.top}>
          <AlertIcon />
          <div>
            <b>Nicht gespeichert</b>
            <span>{top.text}</span>
          </div>
          {top.part === null ? null : (
            <div className="note__acts">
              <ActButton
                label="Zur Stelle"
                srLabel={`Bestandteil ${top.part + 1}`}
                why={null}
                focusKey="combo-goto"
                counts={counts}
                onBlocked={say}
                onPress={onGoTo}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}

// Was der Server zum gespeicherten Stand sagt: „ab“-Summe der Karte (am Kombipreis verknüpft) und Hinweise der Kombi.
export function SavedState({
  current,
  sumId,
}: {
  readonly current: OwnerCombo | null;
  readonly sumId: string;
}) {
  if (current === null) return null;
  const notes = comboNotes(current);
  const sum = current.cheapest_list_price_sum_cents;
  return (
    <>
      {sum === null ? null : (
        <p className="panel__hint" id={sumId}>
          {`Einzeln laut Karte: ab ${formatCents(sum)}, ohne Extras. Das gilt für den gespeicherten Stand.`}
        </p>
      )}
      {notes.warnings.map((note) => (
        <div key={note.title} className="note note--warning">
          <AlertIcon />
          <div>
            <b>{note.title}</b>
            <span>{`${note.detail} Das gilt für den gespeicherten Stand.`}</span>
          </div>
        </div>
      ))}
      {notes.info.map((note) => (
        <div key={note.title} className="note note--info">
          <InfoIcon />
          <div>
            <b>{note.title}</b>
            <span>{note.detail}</span>
          </div>
        </div>
      ))}
    </>
  );
}

export function StateGroup({
  c,
  form,
  current,
  toggle,
}: {
  readonly c: SheetControls;
  readonly form: ComboForm;
  readonly current: OwnerCombo | null;
  readonly toggle: {
    readonly why: string | null;
    readonly busy: boolean;
    readonly failure: string | null;
    readonly onToggle: () => void;
  };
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
          checked={form.head.active ? 'on' : 'off'}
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
          Die Kombi ist <b>{current.active ? 'an' : 'aus'}</b>.
        </p>
        <ActButton
          label={toggle.busy ? 'Wird gespeichert…' : current.active ? 'Ausschalten' : 'Einschalten'}
          why={toggle.why}
          busy={toggle.busy}
          {...(toggle.failure === null ? {} : { describedBy: failureId })}
          focusKey={COMBO_KEYS.toggle}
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

export function RemoveAsk({
  consequencesId,
  combo,
  why,
  error,
  counts,
  say,
  onRemove,
  onOffInstead,
}: {
  readonly consequencesId: string;
  readonly combo: OwnerCombo;
  readonly why: string | null;
  readonly error: string | null;
  readonly counts: (event: MouseEvent) => boolean;
  readonly say: (text: string) => void;
  readonly onRemove: () => void;
  readonly onOffInstead: () => void;
}) {
  return (
    <>
      <div className="sheet__body">
        <ul className="consequences" id={consequencesId}>
          <li>
            Ab der nächsten Bestellung bekommt die Annahme die Kombi nicht mehr vorgeschlagen.
          </li>
          <li>Angenommene Bestellungen behalten die Kombi mit Namen und Preis.</li>
          <li>Zurückholen geht nicht; nur neu anlegen.</li>
        </ul>
        {combo.active ? (
          <p className="panel__hint">Nur für eine Weile? Dann lieber ausschalten.</p>
        ) : null}
        {error === null ? null : (
          <p className="blocked" tabIndex={-1} data-focus-key={KEYS.formError}>
            {error}
          </p>
        )}
      </div>
      <div className="sheet__actions">
        <BlockedLine why={why} />
        <ActButton
          label="Kombi entfernen"
          kind="primary"
          big
          why={why}
          describedBy={consequencesId}
          focusKey={COMBO_KEYS.removeYes}
          counts={counts}
          onBlocked={say}
          onPress={onRemove}
        />
        {combo.active ? (
          <ActButton
            label="Stattdessen ausschalten"
            why={why}
            focusKey="combo-remove-off"
            counts={counts}
            onBlocked={say}
            onPress={onOffInstead}
          />
        ) : null}
      </div>
    </>
  );
}

export function SaveBar({ v }: { readonly v: ViewContext }) {
  const { host, sheet, head, counts, saveWhy } = v;
  const { editing } = host;
  const formErrorId = `${host.ids}-combo-form-err`;
  const described = topOf(sheet.form) !== null && saveWhy === null;
  const label = editing.busy
    ? 'Wird gespeichert…'
    : sheet.unclear
      ? 'Noch einmal anlegen'
      : sheet.base === null
        ? 'Anlegen'
        : 'Speichern';
  return (
    <div className="sheet__actions">
      {saveWhy !== null ? (
        <BlockedLine why={saveWhy} />
      ) : described ? (
        <p className="blocked" id={formErrorId}>
          Nicht gespeichert, Grund oben im Blatt.
        </p>
      ) : null}
      {head.lockedWhy === null ? null : (
        <p className="visually-hidden" id={`${host.ids}-lock`}>
          {head.lockedWhy}
        </p>
      )}
      <ActButton
        label={label}
        kind="primary"
        big
        why={saveWhy}
        busy={editing.busy}
        {...(described ? { describedBy: formErrorId } : {})}
        focusKey={KEYS.save}
        counts={counts}
        onBlocked={host.announce}
        onPress={() => void editing.save(saveWhy)}
      />
    </div>
  );
}
