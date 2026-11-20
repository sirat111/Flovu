import type { ComponentType } from 'react';
import type { OwnerOffer } from '@fluvo/schemas';
import { BookIcon, ListIcon, NoteIcon, TickIcon } from '../icons';
import { ActButton, EVERY_TAP } from './ActButton';
import { chooseMode, type OfferForm, type PickMode } from './offer-form';
import type { PickMenu } from './offer-menu';
import type { SheetControls } from './offer-sheet-controls';
import {
  KEYS,
  MENU_FAILED,
  MENU_LOADING_WHY,
  OFFER_WORDING,
  type PickWording,
} from './offer-sheet-text';
import { OfferCategoryPart } from './OfferCategoryPart';
import { OfferItemsPart } from './OfferItemsPart';
import { PickGroupTitle } from './PickGroupTitle';
import { RadioChips } from './RadioChips';
import type { OfferMenuState } from './use-offer-menu';

// „Was gehört dazu“: die Art der Auswahl (nur beim Anlegen wählbar, danach fest) und ihr Teil. Die Auswahl der anderen
// Art bleibt beim Umschalten stehen.

const MODES: readonly {
  readonly id: PickMode;
  readonly title: string;
  readonly sub: string;
  readonly icon: ComponentType;
}[] = [
  { id: 'category', title: 'Ganze Kategorie', sub: 'eine Größe, mit Ausnahmen', icon: ListIcon },
  { id: 'items', title: 'Einzelne Gerichte', sub: 'aus der ganzen Karte', icon: BookIcon },
];

function titleOf(mode: PickMode): string {
  return MODES.find((m) => m.id === mode)?.title ?? '';
}

function hasOther(form: OfferForm, mode: PickMode): boolean {
  if (mode === 'items') return form.items.length > 0;
  return form.categoryId !== null;
}

function ModeChooser({
  c,
  form,
  wording,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly wording: PickWording;
}) {
  const head = `${c.ids}-mode`;
  const error = form.errors.fields.mode;
  return (
    <div className="sheet__group">
      <PickGroupTitle as={wording.heading} id={head}>
        Was gehört dazu
      </PickGroupTitle>
      <RadioChips
        labelledBy={error === undefined ? head : `${head} ${head}-err`}
        className="choices choices--2"
        optionClass="choice"
        options={MODES.map((mode) => ({
          id: mode.id,
          content: (on) => (
            <>
              <span className="choice__ic">{on ? <TickIcon /> : <mode.icon />}</span>
              <span className="choice__text">
                <b>{mode.title}</b>
                <span>{mode.sub}</span>
              </span>
            </>
          ),
        }))}
        checked={form.mode}
        focusKeyOf={(id) => `mode-${id}`}
        counts={c.counts}
        onChoose={(id) => {
          const mode = MODES.find((m) => m.id === id)?.id;
          if (mode === undefined) return;
          if (c.edit((f) => chooseMode(f, mode)) && hasOther(form, mode)) {
            c.say('Die Auswahl von vorhin ist noch da.');
          }
        }}
      />
      {error === undefined ? null : (
        <p className="field__error" id={`${head}-err`}>
          {error}
        </p>
      )}
      {wording.modeHint === null ? null : <p className="panel__hint">{wording.modeHint}</p>}
    </div>
  );
}

// Lädt die Karte nach einem Fehlschlag erneut, bleibt der Knopf stehen und sagt „Wird geladen…“: Der Fokus bleibt auf
// ihm, bis die Karte da ist (dann geht er auf die erste Auswahl) oder der Fehler angesagt ist.
function MenuLoad({
  state,
  onReload,
  say,
}: {
  readonly state: OfferMenuState;
  readonly onReload: () => void;
  readonly say: (text: string) => void;
}) {
  if (state.kind === 'ready') return null;
  if (state.kind !== 'failed') {
    return (
      <p className="panel__hint" role="status">
        Die Karte wird geladen…
      </p>
    );
  }
  return (
    <div className="note note--warning">
      <NoteIcon />
      <div>
        <span>{MENU_FAILED}</span>
      </div>
      <div className="note__acts">
        <ActButton
          label={state.reloading ? 'Wird geladen…' : 'Karte erneut laden'}
          why={state.reloading ? MENU_LOADING_WHY : null}
          busy={state.reloading}
          focusKey={KEYS.menuReload}
          counts={EVERY_TAP}
          onBlocked={say}
          onPress={onReload}
        />
      </div>
    </div>
  );
}

export function OfferPick({
  c,
  form,
  base,
  itemNotes,
  menuState,
  onReloadMenu,
  wording = OFFER_WORDING,
}: {
  readonly c: SheetControls;
  readonly form: OfferForm;
  readonly base: OwnerOffer | null;
  readonly wording?: PickWording;
  // Je Gericht der inzwischen anderswo gespeicherte Stand, wenn der Inhaber es anders geändert hat.
  readonly itemNotes: Readonly<Record<string, string>>;
  readonly menuState: OfferMenuState;
  readonly onReloadMenu: () => Promise<PickMenu | null>;
}) {
  const menu = menuState.kind === 'ready' ? menuState.menu : null;
  const part =
    form.mode === 'category' ? (
      <OfferCategoryPart c={c} form={form} base={base} menu={menu} wording={wording} />
    ) : form.mode === 'items' ? (
      <OfferItemsPart
        c={c}
        form={form}
        base={base}
        menu={menu}
        notes={itemNotes}
        wording={wording}
      />
    ) : null;
  const reload = async () => {
    const fresh = await onReloadMenu();
    if (fresh === null) {
      c.say(MENU_FAILED);
      return;
    }
    c.requestFocus(base === null ? `mode-${form.mode ?? 'category'}` : KEYS.search);
  };
  return (
    <>
      <MenuLoad state={menuState} onReload={() => void reload()} say={c.say} />
      {base !== null ? (
        <div className="sheet__group">
          <h3>Was gehört dazu</h3>
          <p>
            <b>{titleOf(form.mode ?? 'category')}</b> · <span>beim Anlegen gewählt, bleibt so</span>
          </p>
        </div>
      ) : menu === null ? null : (
        <ModeChooser c={c} form={form} wording={wording} />
      )}
      {base === null && menu === null ? null : part}
    </>
  );
}
