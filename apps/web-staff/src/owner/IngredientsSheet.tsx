import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  MAX_INGREDIENT_NAME_LENGTH,
  type Cents,
  type CreateMenuItemIngredientBody,
  type OrderingMenuIngredient,
  type OrderingMenuItem,
  type UpdateMenuItemIngredientBody,
} from '@fluvo/schemas';
import type {
  CreateIngredientOutcome,
  CreateItemOutcome,
  IngredientCommandOutcome,
} from '../api/owner-menu';
import { keepFocusInside } from '../focus-trap';
import { ActButton } from './ActButton';
import { DisclosureIcon, PlusIcon } from '../icons';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard, type SheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { BlockedLine, SheetReasonScope, useWriteLock } from '../operator/write-lock';
import { formatCents } from '../orders/format';
import { SheetHeadRow } from '../SheetHead';
import { InnerFormsProvider, useUnsavedGuard } from './use-unsaved-guard';

// Blatt eines Gerichts im Inhaberbereich (Prototyp inhaber-speisekarte, Abschnitt „Zutaten“, ADR 0049 Punkt 8). Je
// Zutat Name und Ausgleich; jede Änderung gilt für sich ab dem Speichern, ein gemeinsames „Speichern“ des Blatts
// gibt es deshalb nicht. Der Betrag wird hier nur vom Text in Cent gewandelt: ob er gilt, sagt der Server, und was
// danach dasteht, kommt aus der Karte (Regel 5). Fokus: beim Öffnen auf „Zurück“, im Formular auf dem Namen, bei
// einem Fehler auf dem Feld, nach dem Speichern auf der Zeile.

const CREDIT_ERROR = 'Bitte einen Betrag eingeben, zum Beispiel 1,50.';
const NAME_ERROR = 'Bitte einen Namen eingeben.';
const BUSY_WHY = 'Wird gerade gespeichert.';
export const DRAFT_WHY = 'Erst diese Zutat speichern oder abbrechen.';
const ROW_BUSY_KEY = 'ing-busy';
const NEW_KEY = 'ing-new';
const ASK_KEY = 'ing-remove';
// Erstfokus der Rückfrage: die sichere Wahl, damit ein zweites Drücken nichts entfernt.
const ASK_CANCEL_KEY = 'ing-ask-cancel';

export type IngredientOutcome = CreateIngredientOutcome | IngredientCommandOutcome;

export interface BusyIngredient {
  readonly itemId: string;
  // `null`: eine neue Zutat, die noch keine Zeile hat.
  readonly ingredientId: string | null;
  readonly name: string;
  readonly creditCents: Cents;
  readonly word: 'Wird gespeichert' | 'Wird entfernt';
}

export type IngredientChange =
  | {
      readonly kind: 'create';
      readonly itemId: string;
      readonly body: CreateMenuItemIngredientBody;
      readonly busy: BusyIngredient;
    }
  | {
      readonly kind: 'update';
      readonly itemId: string;
      readonly ingredientId: string;
      readonly body: UpdateMenuItemIngredientBody;
      readonly busy: BusyIngredient;
    }
  | {
      readonly kind: 'archive';
      readonly itemId: string;
      readonly ingredientId: string;
      readonly busy: BusyIngredient;
    };

// Meldung einer Ablehnung, die zu keinem Feld gehört. Nie ein Wert aus der Eingabe.
export function ingredientFailureText(outcome: IngredientOutcome | CreateItemOutcome): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darfst du nicht.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal speichern.`;
    case 'invalid':
      return 'So lässt sich das nicht speichern. Name und Betrag prüfen.';
    case 'idempotency_key_reused':
      return 'Das ließ sich nicht eindeutig zuordnen. Bitte noch einmal anlegen.';
    default:
      return 'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal speichern schadet nicht.';
  }
}

interface Draft {
  // `null`: neue Zutat.
  readonly id: string | null;
  readonly was: string;
  readonly wasCreditCents: Cents;
  readonly name: string;
  readonly credit: string;
  readonly nameError: string | null;
  readonly creditError: string | null;
  // Meldung des Servers, die zu keinem Feld gehört.
  readonly formError: string | null;
  readonly ask: boolean;
}

function draftOf(ingredient: OrderingMenuIngredient | null): Draft {
  return {
    id: ingredient?.id ?? null,
    was: ingredient?.name ?? '',
    wasCreditCents: ingredient?.credit_cents ?? 0,
    name: ingredient?.name ?? '',
    credit: euroInputText(ingredient?.credit_cents ?? 0),
    nameError: null,
    creditError: null,
    formError: null,
    ask: false,
  };
}

function isDraftChanged(draft: Draft | null): boolean {
  if (draft === null) return false;
  return draft.name !== draft.was || draft.credit !== euroInputText(draft.wasCreditCents);
}

// Eine offene Zutat gehört nicht zu dem, was gerade gespeichert wird.
function unsavedOf(
  dirty: boolean,
  saving: boolean,
  draftDirty: boolean,
): { readonly dirty: boolean; readonly saving: boolean } {
  return { dirty: dirty || draftDirty, saving: saving && !draftDirty };
}

export interface IngredientsSheetProps {
  readonly item: OrderingMenuItem;
  readonly categoryName: string | null;
  readonly blockedReason: string | null;
  // Läuft gerade für dieses Gericht.
  readonly busy: BusyIngredient | null;
  readonly anyBusy: boolean;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onChange: (change: IngredientChange) => Promise<IngredientOutcome | null>;
  readonly onBlocked: (why: string) => void;
  readonly onClose: () => void;
  readonly onDraftChange: (open: boolean) => void;
  // Was das Blatt des Gerichts vor und nach den Zutaten zeigt, und seine Handlung unten. Die Handlung fehlt, solange
  // eine Zutat offen ist: Dann gibt es genau ein Speichern, das der Zutat.
  readonly before?: ReactNode;
  readonly after?: ReactNode;
  readonly actions?: ReactNode;
  // Erstfokus beim Öffnen; ohne Angabe „Zurück“.
  readonly initialFocusKey?: string;
  // Tipp-Schutz des Blatts, wenn auch die Knöpfe aus `before`, `after` und `actions` ihn brauchen.
  readonly guard?: SheetTapGuard;
  // Etwas aus `before` oder `after` ist geändert und noch nicht gespeichert. Formulare darin melden sich selbst
  // (`useInnerForm`).
  readonly dirty: boolean;
  // Diese Änderung wird gerade gespeichert.
  readonly saving: boolean;
  // Grund, warum gerade keine Zutat geöffnet werden kann, weil ein anderes Formular des Blatts offen ist.
  readonly otherFormWhy?: string | null;
}

// Fuß des Blatts: Grund einer Sperre und Handlung. Die Sperre des Betreiber-Zugriffs steht schon im Kopf des Blatts;
// ohne Handlung bleibt der Fuß dann weg, statt leer dazustehen.
function SheetFoot({
  why,
  children,
}: {
  readonly why: string | null;
  readonly children: ReactNode;
}) {
  const lock = useWriteLock('menu');
  if ((why === null || why === lock) && children === undefined) return null;
  return (
    <div className="sheet__actions">
      <BlockedLine why={why} />
      {children}
    </div>
  );
}

// Der Grund der Sperre im Kopf gilt für das ganze Blatt, auch für die Verweise, die der Rumpf ausrechnet.
export function IngredientsSheet(props: IngredientsSheetProps) {
  return (
    <SheetReasonScope>
      <IngredientsSheetBody {...props} />
    </SheetReasonScope>
  );
}

function IngredientsSheetBody({
  item,
  categoryName,
  blockedReason,
  busy,
  anyBusy,
  said,
  onChange,
  onBlocked,
  onClose,
  onDraftChange,
  before,
  after,
  actions,
  initialFocusKey = 'sheet-close',
  guard: sharedGuard,
  dirty,
  saving,
  otherFormWhy = null,
}: IngredientsSheetProps) {
  const titleId = useId();
  const nameId = useId();
  const creditId = useId();
  const formTitleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  // Zugeklappt wie im Prototyp: Zuerst kommen Preise, die Zutaten braucht man seltener.
  const [open, setOpen] = useState(false);
  // Wohin der Fokus nach dem nächsten Zeichnen soll: Das Ziel entsteht oft erst dabei.
  const pendingFocusRef = useRef<string | null>(initialFocusKey);
  const setFocusKey = (key: string) => {
    pendingFocusRef.current = key;
  };
  const ownGuard = useSheetTapGuard();
  const guard = sharedGuard ?? ownGuard;

  const draftIsOpen = draft !== null;
  useEffect(() => {
    onDraftChange(draftIsOpen);
  }, [draftIsOpen, onDraftChange]);

  // Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen und verbrauchte das Ziel,
  // bevor es dasteht.
  useLayoutEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null) return;
    pendingFocusRef.current = null;
    sheetRef.current?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
  });

  const cancelDraft = () => {
    if (draft === null) return;
    if (draft.ask) {
      setDraft({ ...draft, ask: false });
      setFocusKey(ASK_KEY);
      return;
    }
    setDraft(null);
    setFocusKey(draft.id === null ? NEW_KEY : `ing-edit-${draft.id}`);
  };

  const draftDirty = isDraftChanged(draft);
  // Aus „… entfernen?“ geht es zurück ins Formular; dabei geht nichts verloren.
  const cancelLoses = draft?.ask !== true && draftDirty;
  const unsaved = useUnsavedGuard({
    ...unsavedOf(dirty, saving, draftDirty),
    onClose,
    step: { open: draftIsOpen, dirty: cancelLoses, cancel: cancelDraft },
  });
  const cancel = () => unsaved.leave(cancelLoses, cancelDraft);

  const rowLocked =
    blockedReason ?? (anyBusy ? BUSY_WHY : draft !== null ? DRAFT_WHY : otherFormWhy);
  const saveLocked = blockedReason ?? (anyBusy ? BUSY_WHY : null);

  // Lag der Fokus auf der laufenden Zeile, zieht er mit ihrem Ende um; sonst bleibt er, wo er ist. Die Zeile kann
  // schon weg sein, dann steht der Fokus auf dem Dokument.
  const focusAfter = (key: string) => {
    const active = document.activeElement;
    const onRow = active instanceof HTMLElement && active.dataset['focusKey'] === ROW_BUSY_KEY;
    if (onRow || active === document.body) setFocusKey(key);
  };

  const failed = (sent: Draft, outcome: IngredientOutcome) => {
    if (outcome.status === 'session_expired') return;
    if (outcome.status === 'not_found') {
      setDraft(null);
      setFocusKey(NEW_KEY);
      return;
    }
    if (outcome.status === 'name_taken') {
      setDraft({
        ...sent,
        nameError: `${sent.name.trim()} gibt es bei diesem Gericht schon.`,
        creditError: null,
        formError: null,
      });
      setFocusKey(nameId);
      return;
    }
    setDraft({ ...sent, formError: ingredientFailureText(outcome) });
    setFocusKey(nameId);
  };

  const save = async () => {
    if (draft === null) return;
    if (saveLocked !== null) {
      onBlocked(saveLocked);
      return;
    }
    const name = draft.name.trim();
    const credit = parseEuroInput(draft.credit);
    const nameError = name === '' ? NAME_ERROR : null;
    const creditError = credit === null ? CREDIT_ERROR : null;
    if (nameError !== null || creditError !== null || credit === null) {
      setDraft({ ...draft, nameError, creditError, formError: null });
      setFocusKey(nameError !== null ? nameId : creditId);
      return;
    }
    const sent: Draft = { ...draft, nameError: null, creditError: null, formError: null };
    const busyRow: BusyIngredient = {
      itemId: item.id,
      ingredientId: draft.id,
      name,
      creditCents: credit,
      word: 'Wird gespeichert',
    };
    setDraft(null);
    setSavedId(null);
    setFocusKey(ROW_BUSY_KEY);
    const outcome = await onChange(
      draft.id === null
        ? {
            kind: 'create',
            itemId: item.id,
            body: { name, credit_cents: credit },
            busy: busyRow,
          }
        : {
            kind: 'update',
            itemId: item.id,
            ingredientId: draft.id,
            body: { name, credit_cents: credit },
            busy: busyRow,
          },
    );
    if (outcome === null) {
      setDraft(sent);
      return;
    }
    if (outcome.status === 'ok') {
      const id = 'ingredientId' in outcome ? outcome.ingredientId : draft.id;
      setSavedId(id);
      if (id !== null) focusAfter(`ing-edit-${id}`);
      return;
    }
    failed(sent, outcome);
  };

  const remove = async () => {
    if (draft === null || draft.id === null) return;
    if (saveLocked !== null) {
      onBlocked(saveLocked);
      return;
    }
    const current = item.ingredients.find((i) => i.id === draft.id);
    const sent: Draft = { ...draft, ask: false };
    setDraft(null);
    setSavedId(null);
    setFocusKey(ROW_BUSY_KEY);
    const outcome = await onChange({
      kind: 'archive',
      itemId: item.id,
      ingredientId: draft.id,
      busy: {
        itemId: item.id,
        ingredientId: draft.id,
        name: draft.was,
        creditCents: current?.credit_cents ?? 0,
        word: 'Wird entfernt',
      },
    });
    if (outcome === null) {
      setDraft(sent);
      return;
    }
    if (outcome.status === 'ok') {
      focusAfter(NEW_KEY);
      return;
    }
    if (outcome.status === 'name_taken') return;
    if (outcome.status === 'session_expired' || outcome.status === 'not_found') {
      failed(sent, outcome);
      return;
    }
    setDraft({ ...sent, ask: true, formError: ingredientFailureText(outcome) });
    setFocusKey(ASK_KEY);
  };

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void save();
  };

  const closeTap = (event: MouseEvent) => {
    if (guard.counts(event)) unsaved.close();
  };

  const form = (d: Draft) => {
    if (d.ask) {
      return (
        <div className="ingform" role="group" aria-labelledby={formTitleId}>
          <p className="form__title" id={formTitleId}>
            {d.was} entfernen?
          </p>
          <p className="panel__hint">Aufgenommene Bestellungen ändern sich nicht.</p>
          {d.formError === null ? null : (
            <p className="blocked" role="alert">
              {d.formError}
            </p>
          )}
          <div className="ingform__acts">
            <ActButton
              label="Entfernen"
              kind="primary"
              why={saveLocked}
              focusKey={ASK_KEY}
              counts={guard.counts}
              onBlocked={onBlocked}
              onPress={() => void remove()}
            />
            <ActButton
              label="Abbrechen"
              why={null}
              focusKey={ASK_CANCEL_KEY}
              counts={guard.counts}
              onBlocked={onBlocked}
              onPress={cancel}
            />
          </div>
        </div>
      );
    }
    return (
      <div className="ingform" role="group" aria-labelledby={formTitleId}>
        <h3 className="form__title" id={formTitleId}>
          {d.id === null ? 'Neue Zutat' : `${d.was} ändern`}
        </h3>
        <div className="sheet__row">
          <div className="field">
            <label className="field__label" htmlFor={nameId}>
              Name
            </label>
            <input
              className="field__input"
              id={nameId}
              data-focus-key={nameId}
              type="text"
              autoComplete="off"
              enterKeyHint="done"
              maxLength={MAX_INGREDIENT_NAME_LENGTH}
              value={d.name}
              aria-invalid={d.nameError === null ? undefined : true}
              aria-describedby={d.nameError === null ? undefined : `${nameId}-err`}
              onChange={(event) =>
                setDraft({ ...d, name: event.target.value, nameError: null, formError: null })
              }
              onKeyDown={onFieldKey}
            />
            {d.nameError === null ? null : (
              <p className="field__error" id={`${nameId}-err`} role="alert">
                {d.nameError}
              </p>
            )}
          </div>
          <div className="field">
            <label className="field__label" htmlFor={creditId}>
              Ausgleich in €
            </label>
            <input
              className="field__input"
              id={creditId}
              data-focus-key={creditId}
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              value={d.credit}
              aria-invalid={d.creditError === null ? undefined : true}
              aria-describedby={d.creditError === null ? undefined : `${creditId}-err`}
              onChange={(event) =>
                setDraft({ ...d, credit: event.target.value, creditError: null, formError: null })
              }
              // Die Vorbelegung ist markiert: Tippen ersetzt sie.
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={onFieldKey}
            />
            {d.creditError === null ? null : (
              <p className="field__error" id={`${creditId}-err`} role="alert">
                {d.creditError}
              </p>
            )}
          </div>
        </div>
        {d.formError === null ? null : (
          <p className="blocked" role="alert">
            {d.formError}
          </p>
        )}
        <div className="ingform__acts">
          <ActButton
            label="Zutat speichern"
            kind="primary"
            why={saveLocked}
            focusKey="ing-save"
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => void save()}
          />
          <ActButton
            label="Abbrechen"
            why={null}
            focusKey="ing-cancel"
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={cancel}
          />
          {d.id === null ? null : (
            <ActButton
              label="Entfernen"
              why={blockedReason}
              focusKey={ASK_KEY}
              counts={guard.counts}
              onBlocked={onBlocked}
              onPress={() => {
                setDraft({ ...d, ask: true, formError: null });
                setFocusKey(ASK_CANCEL_KEY);
              }}
            />
          )}
        </div>
      </div>
    );
  };

  const busyRow = (row: BusyIngredient) => (
    <li className="setrow ingrow" key={row.ingredientId ?? 'new'}>
      <div className="setrow__main" tabIndex={-1} data-focus-key={ROW_BUSY_KEY}>
        <b>{row.name}</b>
        <span>Ausgleich {formatCents(row.creditCents)}</span>
        <span className="is-info">{row.word}</span>
      </div>
    </li>
  );

  const rows = item.ingredients.map((ingredient) => {
    if (draft?.id === ingredient.id) return <li key={ingredient.id}>{form(draft)}</li>;
    if (busy?.ingredientId === ingredient.id) return busyRow(busy);
    return (
      <li className="setrow ingrow" key={ingredient.id}>
        <div className="setrow__main">
          <b>{ingredient.name}</b>
          <span>Ausgleich {formatCents(ingredient.credit_cents)}</span>
          {savedId === ingredient.id ? <span className="is-info">Gespeichert</span> : null}
        </div>
        <div className="setrow__acts">
          <ActButton
            label="Ändern"
            srLabel={ingredient.name}
            why={rowLocked}
            focusKey={`ing-edit-${ingredient.id}`}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              setSavedId(null);
              setDraft(draftOf(ingredient));
              setFocusKey(nameId);
            }}
          />
        </div>
      </li>
    );
  });
  const newBusy = busy !== null && busy.ingredientId === null ? busyRow(busy) : null;
  const hasRows = rows.length > 0 || newBusy !== null;

  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={closeTap}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        ref={sheetRef}
        className="sheet sheet--line owner-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        inert={unsaved.asking}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetHeadRow>
          <h2 id={titleId}>{item.name}</h2>
          <button
            type="button"
            className="btn sheet__close"
            data-focus-key="sheet-close"
            onClick={closeTap}
          >
            Zurück
          </button>
        </SheetHeadRow>
        <p className="panel__hint">
          {item.item_number === null ? '' : `Nummer ${item.item_number}`}
          {item.item_number !== null && categoryName !== null ? ' · ' : ''}
          {categoryName ?? ''}
        </p>
        <div className="sheet__body">
          <InnerFormsProvider guard={unsaved}>{before}</InnerFormsProvider>
          <details
            className="more"
            id="ing-more"
            open={open}
            onToggle={(event) => setOpen(event.currentTarget.open)}
          >
            <summary>
              <DisclosureIcon />
              Zutaten ({item.ingredients.length})
            </summary>
            <div className="more__body ings">
              {item.options.length > 0 ? (
                <>
                  <p className="panel__hint">
                    Fällt eine Zutat weg und kommt ein Extra dazu, wird der Ausgleich vom Aufpreis
                    abgezogen; nur Weglassen macht nie billiger.
                  </p>
                  <div className="ingex">
                    <p className="ingex__title">Beispiel</p>
                    <ul>
                      <li>
                        <span>Zwiebeln dazu</span>
                        <span>+{formatCents(120)}</span>
                      </li>
                      <li>
                        <span>Champignons weg</span>
                        <span>−{formatCents(120)}</span>
                      </li>
                      <li className="ingex__sum">
                        <span>Aufschlag</span>
                        <span>{formatCents(0)}</span>
                      </li>
                    </ul>
                  </div>
                </>
              ) : (
                <p className="panel__hint">Ohne Extras greift der Ausgleich hier nicht.</p>
              )}
              {hasRows ? (
                <ul className="ings__list">
                  {rows}
                  {newBusy}
                </ul>
              ) : (
                <p className="panel__hint">
                  Noch keine Zutaten. Die Annahme kann dann nichts weglassen.
                </p>
              )}
              {draft !== null && draft.id === null ? form(draft) : null}
              {draft === null ? (
                <ActButton
                  label="Zutat anlegen"
                  icon={<PlusIcon />}
                  why={rowLocked}
                  focusKey={NEW_KEY}
                  counts={guard.counts}
                  onBlocked={onBlocked}
                  onPress={() => {
                    setSavedId(null);
                    setOpen(true);
                    setDraft(draftOf(null));
                    setFocusKey(nameId);
                  }}
                />
              ) : null}
            </div>
          </details>
          {after}
        </div>
        {draft === null ? <SheetFoot why={blockedReason}>{actions}</SheetFoot> : null}
        <p className="visually-hidden" role="status">
          {said === null ? null : <span key={said.id}>{said.text}</span>}
        </p>
      </div>
      {unsaved.question}
    </>
  );
}
