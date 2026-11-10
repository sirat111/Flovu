import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  MAX_MENU_CATEGORY_NAME_LENGTH,
  type CreateMenuCategoryBody,
  type MaintenanceCategory,
} from '@fluvo/schemas';
import type { CategoryCommandOutcome, CreateCategoryOutcome } from '../api/owner-menu';
import { keepFocusInside } from '../focus-trap';
import { ArrowDownIcon, ArrowUpIcon, GripIcon, PlusIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { BUSY_WHY } from './menu-text';

// Blatt „Kategorien“ (Prototyp inhaber-speisekarte, FA-12): anlegen, umbenennen, verschieben und leer entfernen. Die
// Reihenfolge ist die von Karte und Annahme; verschoben wird mit den Pfeilen, Ziehen ist nur eine Abkürzung dafür.
// Entfernen geht nur ohne Artikel, auch ohne von der Karte genommene: Ein wiederhergestellter Artikel kehrt in seine
// Kategorie zurück. Der Name wird vorab wie beim Server vereinheitlicht und gegen die Liste geprüft; entscheiden tut der
// Server. Was danach dasteht, kommt aus der neuen Lesung.

const NAME_ERROR = 'Bitte einen Namen eingeben.';
const FORM_OPEN_WHY = 'Erst diese Kategorie speichern oder abbrechen.';
const NOT_LOADED_WHY = 'Die Kategorien sind nicht geladen. Erst neu laden.';
const TOP_WHY = 'Steht schon ganz oben.';
const BOTTOM_WHY = 'Steht schon ganz unten.';
const NEW_KEY = 'cat-new';
const RENAME_FIELD_KEY = 'cat-rename-field';
// Platzhalter für den Fokus: der erste Knopf der Liste, ohne Liste „Zurück“.
const FIRST_ROW_KEY = 'cat-first-row';
const RELOAD_FAILED = 'Kategorien lassen sich weiterhin nicht laden.';

export function categoryFullText(name: string): string {
  return `${name} hat noch Artikel. Erst die Artikel in eine andere Kategorie verschieben, dann entfernen.`;
}

type Failure = Exclude<
  CategoryCommandOutcome | CreateCategoryOutcome,
  | { readonly status: 'ok' }
  | { readonly status: 'session_expired' }
  | { readonly status: 'not_found' }
>;

const UNCLEAR_TEXT =
  'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal versuchen schadet nicht.';

// Meldung einer Ablehnung; `name` ist der Name der Kategorie, um die es geht. Jeder Fall steht einzeln da, damit ein
// neuer Fall in der Typprüfung auffällt.
export function categoryFailureText(outcome: Failure, name: string): string {
  switch (outcome.status) {
    case 'name_taken':
      return `${name} gibt es schon.`;
    case 'category_not_empty':
      return categoryFullText(name);
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal versuchen.`;
    case 'invalid':
      return 'So lässt sich der Name nicht speichern. Bitte prüfen.';
    case 'idempotency_key_reused':
      return 'Das ließ sich nicht eindeutig zuordnen. Bitte noch einmal anlegen.';
    // Bei Kategorien kommen diese nicht vor; kämen sie doch, ist der Ausgang für die Seite nicht deutbar.
    case 'price_missing':
    case 'item_number_taken':
    case 'confirmation_stale':
    case 'unclear':
      return UNCLEAR_TEXT;
  }
}

// Wie der Server (`MenuCategoryNameSchema`): Rand weg, innen ein Leerzeichen, Umlaute zusammengesetzt.
function normalized(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ');
}

function folded(name: string): string {
  return normalized(name).toLocaleLowerCase('de-DE');
}

type Direction = 'up' | 'down';

// `field`: Die Meldung betrifft den Namen selbst (leer, vergeben, ungültig) und markiert das Feld; sonst steht sie als
// Meldung des Formulars darunter.
interface Problem {
  readonly text: string;
  readonly field: boolean;
}

interface Rename {
  readonly id: string;
  readonly name: string;
  readonly problem: Problem | null;
}

function problemOf(outcome: Failure, name: string): Problem {
  return {
    text: categoryFailureText(outcome, name),
    field: outcome.status === 'invalid' || outcome.status === 'name_taken',
  };
}

// Wohin der Fokus geht, wenn die Zeile an `index` wegfällt: auf die nachrückende, sonst die davor; ohne Liste ins Feld.
function neighbourKey(rows: readonly MaintenanceCategory[], index: number): string {
  const next = rows[index] ?? rows[index - 1];
  return next === undefined ? NEW_KEY : `cat-rename-${next.id}`;
}

// Ein Entfernen mit unklarem Ausgang: Zeigt die nächste Lesung die Kategorie nicht mehr, ist sie entfernt.
interface GoneWatch {
  readonly id: string;
  readonly name: string;
  readonly index: number;
  readonly list: readonly MaintenanceCategory[] | null;
}

export function CategoriesSheet({
  categories,
  loadFailed,
  archivedCounts,
  why,
  saving,
  said,
  onCreate,
  onRename,
  onMove,
  onRemove,
  onReload,
  onClose,
  onBlocked,
  onSay,
}: {
  // `null`: Die Pflege-Lesung ist (noch) nicht da.
  readonly categories: readonly MaintenanceCategory[] | null;
  // Die Pflege-Lesung ist gescheitert und es gibt keinen älteren Stand.
  readonly loadFailed: boolean;
  // Von der Karte genommene Artikel je Kategorie.
  readonly archivedCounts: ReadonlyMap<string, number>;
  readonly why: string | null;
  readonly saving: boolean;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onCreate: (body: CreateMenuCategoryBody) => Promise<CreateCategoryOutcome | null>;
  readonly onRename: (id: string, name: string) => Promise<CategoryCommandOutcome | null>;
  readonly onMove: (id: string, position: number) => Promise<CategoryCommandOutcome | null>;
  readonly onRemove: (id: string) => Promise<CategoryCommandOutcome | null>;
  // `true`: Die Lesung ist angekommen.
  readonly onReload: () => Promise<boolean>;
  readonly onClose: () => void;
  readonly onBlocked: (why: string) => void;
  readonly onSay: (text: string) => void;
}) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const hintId = `${baseId}-hint`;
  const newId = `${baseId}-new`;
  const renameId = `${baseId}-rename`;
  const sheetRef = useRef<HTMLDivElement>(null);
  const guard = useSheetTapGuard();
  const [newName, setNewName] = useState('');
  const [newProblem, setNewProblem] = useState<Problem | null>(null);
  const [renameState, setRename] = useState<Rename | null>(null);
  const [askState, setAsk] = useState<string | null>(null);
  // Ablehnung des Servers an einer Zeile (noch Artikel darin, Netz unklar).
  const [rowError, setRowError] = useState<{ readonly id: string; readonly text: string } | null>(
    null,
  );
  // Zeile, die gerade gezogen wird (nur fürs Aussehen; der Wert für das Ablegen steht in `draggedRef`).
  const [dragging, setDragging] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const draggedRef = useRef<string | null>(null);
  const pendingFocusRef = useRef<string | null>('sheet-close');
  const goneWatchRef = useRef<GoneWatch | null>(null);
  // Der Schlüssel gilt für einen Namen: Nach unklarem Ausgang legt erneutes „Anlegen“ nicht doppelt an. Für diesen Namen
  // entscheidet dann der Server, nicht die Liste: Die Kategorie kann schon angelegt sein.
  const keyRef = useRef<{ readonly key: string; readonly name: string } | null>(null);

  const list = categories ?? [];
  // Ein Formular zu einer Kategorie, die es inzwischen nicht mehr gibt, ist vorbei.
  const rename =
    renameState !== null && list.some((c) => c.id === renameState.id) ? renameState : null;
  const ask = askState !== null && list.some((c) => c.id === askState) ? askState : null;

  useEffect(() => {
    const find = (key: string) =>
      sheetRef.current?.querySelector<HTMLElement>(
        key === FIRST_ROW_KEY
          ? '[data-focus-key^="cat-rename-"]'
          : `[data-focus-key="${CSS.escape(key)}"]`,
      ) ?? null;
    const watch = goneWatchRef.current;
    if (watch !== null && categories !== watch.list) {
      goneWatchRef.current = null;
      if (categories !== null && !categories.some((c) => c.id === watch.id)) {
        pendingFocusRef.current = null;
        find(neighbourKey(categories, watch.index))?.focus();
        onSay(`${watch.name} entfernt.`);
        return;
      }
    }
    const target = pendingFocusRef.current;
    if (target === null) return;
    const element = find(target) ?? (target === FIRST_ROW_KEY ? find('sheet-close') : null);
    if (element === null) return;
    pendingFocusRef.current = null;
    element.focus();
  });

  const focusSoon = (key: string) => {
    pendingFocusRef.current = key;
  };

  // Escape bricht zuerst ein offenes Formular ab, erst danach schließt es das Blatt. Während gespeichert wird, bleibt
  // das Formular stehen.
  const escapeRef = useRef<() => void>(onClose);
  useLayoutEffect(() => {
    escapeRef.current = () => {
      if ((rename !== null || ask !== null) && saving) {
        onBlocked(BUSY_WHY);
      } else if (rename !== null) {
        setRename(null);
        focusSoon(`cat-rename-${rename.id}`);
      } else if (ask !== null) {
        setAsk(null);
        focusSoon(`cat-remove-${ask}`);
      } else {
        onClose();
      }
    };
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') escapeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const locked = why ?? (saving ? BUSY_WHY : null);
  const rowLocked = locked ?? (rename !== null || ask !== null ? FORM_OPEN_WHY : null);
  const createLocked =
    locked ??
    (categories === null && loadFailed ? NOT_LOADED_WHY : null) ??
    (rename !== null || ask !== null ? FORM_OPEN_WHY : null);

  const takenBy = (name: string, except: string | null): MaintenanceCategory | undefined =>
    list.find((c) => c.id !== except && folded(c.name) === folded(name));

  const isFull = (category: MaintenanceCategory): boolean =>
    category.item_count === undefined
      ? (archivedCounts.get(category.id) ?? 0) > 0
      : category.item_count > 0;

  const countText = (category: MaintenanceCategory): string | null => {
    if (category.item_count === undefined) return null;
    const off = archivedCounts.get(category.id) ?? 0;
    const on = Math.max(0, category.item_count - off);
    if (on === 0 && off === 0) return 'Leer';
    return [on > 0 ? `${on} Artikel` : '', off > 0 ? `${off} von der Karte genommen` : '']
      .filter((part) => part !== '')
      .join(' · ');
  };

  // Vorab: leer oder in der Liste schon vergeben. `null`: geht hinaus.
  const nameProblem = (name: string, except: string | null): Problem | null => {
    if (name === '') return { text: NAME_ERROR, field: true };
    const twin = takenBy(name, except);
    return twin === undefined ? null : { text: `${twin.name} gibt es schon.`, field: true };
  };

  const create = async () => {
    if (createLocked !== null) {
      onBlocked(createLocked);
      return;
    }
    const name = normalized(newName);
    // Für denselben Namen mit offenem Schlüssel fragt nur der Server: Kennt die Liste ihn schon, ist das vermutlich die
    // eigene Anlage mit verlorener Antwort; der Schlüssel liefert dann dieselbe Kategorie.
    const pending = keyRef.current !== null && keyRef.current.name === folded(name);
    const problem = name === '' || !pending ? nameProblem(name, null) : null;
    setNewProblem(problem);
    if (problem !== null) {
      document.getElementById(newId)?.focus();
      return;
    }
    const key = pending && keyRef.current !== null ? keyRef.current.key : crypto.randomUUID();
    keyRef.current = { key, name: folded(name) };
    const outcome = await onCreate({ name, idempotency_key: key });
    if (outcome === null || outcome.status === 'session_expired') return;
    if (outcome.status === 'ok') {
      setNewName('');
      keyRef.current = null;
      focusSoon(NEW_KEY);
      return;
    }
    if (outcome.status === 'not_found') return;
    // Nichts wurde geschrieben; mit einem neuen Schlüssel geht das nächste Anlegen durch.
    if (outcome.status === 'idempotency_key_reused' || outcome.status === 'name_taken') {
      keyRef.current = null;
    }
    const failure = problemOf(outcome, name);
    setNewProblem(failure);
    if (failure.field) document.getElementById(newId)?.focus();
  };

  const saveRename = async () => {
    if (rename === null) return;
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    const { id } = rename;
    const name = normalized(rename.name);
    const problem = nameProblem(name, id);
    if (problem !== null) {
      setRename((current) => (current === null ? current : { ...current, problem }));
      document.getElementById(renameId)?.focus();
      return;
    }
    const index = list.findIndex((c) => c.id === id);
    const outcome = await onRename(id, name);
    if (outcome === null || outcome.status === 'session_expired') return;
    if (outcome.status === 'ok') {
      setRename(null);
      focusSoon(`cat-rename-${id}`);
      return;
    }
    if (outcome.status === 'not_found') {
      // Die Kategorie gibt es nicht mehr; die Zeile fällt mit der nächsten Lesung weg.
      setRename(null);
      focusSoon(
        neighbourKey(
          list.filter((c) => c.id !== id),
          index,
        ),
      );
      return;
    }
    const failure = problemOf(outcome, name);
    setRename((current) =>
      current === null || current.id !== id ? current : { ...current, problem: failure },
    );
    if (failure.field) focusSoon(RENAME_FIELD_KEY);
  };

  const move = async (category: MaintenanceCategory, position: number, focus: string | null) => {
    setRowError(null);
    const index = list.findIndex((c) => c.id === category.id);
    const outcome = await onMove(category.id, position);
    if (outcome === null || outcome.status === 'session_expired') return;
    if (outcome.status === 'ok') {
      if (focus !== null) focusSoon(focus);
      return;
    }
    if (outcome.status === 'not_found') {
      focusSoon(
        neighbourKey(
          list.filter((c) => c.id !== category.id),
          index,
        ),
      );
      return;
    }
    setRowError({ id: category.id, text: categoryFailureText(outcome, category.name) });
  };

  const arrow = (category: MaintenanceCategory, index: number, direction: Direction) => {
    const edge = direction === 'up' ? index === 0 : index === list.length - 1;
    const blocked = rowLocked ?? (edge ? (direction === 'up' ? TOP_WHY : BOTTOM_WHY) : null);
    const target = direction === 'up' ? index - 1 : index + 1;
    // Der Knopf wandert mit der Zeile; kommt sie an den Rand, bleibt der Fokus auf dem anderen Pfeil.
    const arrives = direction === 'up' ? target === 0 : target === list.length - 1;
    const focus = `cat-${arrives ? (direction === 'up' ? 'down' : 'up') : direction}-${category.id}`;
    return (
      <button
        type="button"
        className="btn btn--square"
        title={direction === 'up' ? 'Nach oben' : 'Nach unten'}
        data-focus-key={`cat-${direction}-${category.id}`}
        aria-disabled={blocked === null ? undefined : true}
        onClick={(event) => {
          if (!guard.counts(event)) return;
          if (blocked !== null) {
            onBlocked(blocked);
            return;
          }
          void move(category, target, focus);
        }}
      >
        {direction === 'up' ? <ArrowUpIcon /> : <ArrowDownIcon />}
        <span className="visually-hidden">
          {`${category.name} ${direction === 'up' ? 'nach oben' : 'nach unten'}`}
          {blocked === null ? null : `. Gesperrt. ${blocked}`}
        </span>
      </button>
    );
  };

  const endDrag = () => {
    draggedRef.current = null;
    setDragging(null);
  };

  const dropOn = (target: MaintenanceCategory) => (event: DragEvent) => {
    const dragged = draggedRef.current;
    endDrag();
    if (dragged === null) return;
    event.preventDefault();
    const moving = list.find((c) => c.id === dragged);
    const position = list.findIndex((c) => c.id === target.id);
    if (moving === undefined || dragged === target.id || position < 0) return;
    if (rowLocked !== null) {
      onBlocked(rowLocked);
      return;
    }
    void move(moving, position, null);
  };

  const remove = async (category: MaintenanceCategory) => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    // Nach dem Entfernen bleibt der Fokus in der Liste, auf der Zeile, die nachrückt, sonst der davor. Ins Feld nur, wenn
    // keine mehr da ist: Dort ginge am Tablet die Tastatur auf.
    const index = list.findIndex((c) => c.id === category.id);
    const outcome = await onRemove(category.id);
    if (outcome === null || outcome.status === 'session_expired') return;
    setAsk(null);
    if (outcome.status === 'ok' || outcome.status === 'not_found') {
      focusSoon(
        neighbourKey(
          list.filter((c) => c.id !== category.id),
          index,
        ),
      );
      return;
    }
    focusSoon(`cat-remove-${category.id}`);
    setRowError({ id: category.id, text: categoryFailureText(outcome, category.name) });
    // Ist es doch angekommen, fehlt die Kategorie in der nächsten Lesung.
    if (outcome.status === 'unclear') {
      goneWatchRef.current = { id: category.id, name: category.name, index, list: categories };
    }
  };

  const reload = async () => {
    setReloading(true);
    const ok = await onReload();
    setReloading(false);
    if (ok) {
      focusSoon(FIRST_ROW_KEY);
      return;
    }
    focusSoon('cat-reload');
    onSay(RELOAD_FAILED);
  };

  // Enter im Feld schickt ab wie der Knopf daneben.
  const isEnter = (event: ReactKeyboardEvent<HTMLInputElement>): boolean => {
    // Während einer Eingabe mit Vorschlägen (IME) gehört Enter der Eingabe.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return false;
    event.preventDefault();
    return true;
  };

  const closeTap = (event: MouseEvent) => {
    if (guard.counts(event)) onClose();
  };

  const problemText = (problem: Problem, id: string) =>
    problem.field ? (
      <p className="field__error" id={id} role="alert">
        {problem.text}
      </p>
    ) : null;

  const formText = (problem: Problem | null) =>
    problem === null || problem.field ? null : (
      <p className="blocked" role="alert">
        {problem.text}
      </p>
    );

  const row = (category: MaintenanceCategory, index: number) => {
    if (rename?.id === category.id) {
      const errorId = `${renameId}-err`;
      const fieldProblem = rename.problem?.field === true ? rename.problem : null;
      return (
        <li key={category.id}>
          <div className="ingform" role="group" aria-labelledby={`${renameId}-title`}>
            <h3 className="form__title" id={`${renameId}-title`}>
              {`${category.name} umbenennen`}
            </h3>
            <div className="field">
              <label className="field__label" htmlFor={renameId}>
                Name
              </label>
              <input
                className="field__input"
                id={renameId}
                data-focus-key={RENAME_FIELD_KEY}
                type="text"
                autoComplete="off"
                enterKeyHint="done"
                maxLength={MAX_MENU_CATEGORY_NAME_LENGTH}
                readOnly={saving}
                value={rename.name}
                aria-invalid={fieldProblem === null ? undefined : true}
                aria-describedby={fieldProblem === null ? undefined : errorId}
                onChange={(event) => {
                  const name = event.target.value;
                  setRename((current) =>
                    current === null ? current : { ...current, name, problem: null },
                  );
                }}
                onKeyDown={(event) => {
                  if (isEnter(event)) void saveRename();
                }}
              />
              {fieldProblem === null ? null : problemText(fieldProblem, errorId)}
            </div>
            {formText(rename.problem)}
            <div className="ingform__acts">
              <ActButton
                label="Speichern"
                kind="primary"
                why={locked}
                busy={saving}
                focusKey="cat-rename-save"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => void saveRename()}
              />
              <ActButton
                label="Abbrechen"
                why={saving ? BUSY_WHY : null}
                focusKey="cat-rename-cancel"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => {
                  setRename(null);
                  focusSoon(`cat-rename-${category.id}`);
                }}
              />
            </div>
          </div>
        </li>
      );
    }
    if (ask === category.id) {
      return (
        <li key={category.id}>
          <div className="ingform" role="group" aria-labelledby={`${baseId}-ask`}>
            <p className="form__title" id={`${baseId}-ask`}>
              {`${category.name} entfernen?`}
            </p>
            <p className="panel__hint">
              Die Kategorie ist leer. Karte und Annahme zeigen sie danach nicht mehr.
            </p>
            <div className="ingform__acts">
              <ActButton
                label="Entfernen"
                kind="primary"
                why={locked}
                busy={saving}
                focusKey="cat-remove-yes"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => void remove(category)}
              />
              <ActButton
                label="Abbrechen"
                why={saving ? BUSY_WHY : null}
                focusKey="cat-remove-no"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => {
                  setAsk(null);
                  focusSoon(`cat-remove-${category.id}`);
                }}
              />
            </div>
          </div>
        </li>
      );
    }
    const count = countText(category);
    const full = isFull(category);
    const error = rowError?.id === category.id ? rowError.text : null;
    const draggable = rowLocked === null;
    return (
      <li
        key={category.id}
        className={dragging === category.id ? 'setrow catrow is-dragging' : 'setrow catrow'}
        draggable={draggable}
        onDragStart={(event) => {
          draggedRef.current = category.id;
          setDragging(category.id);
          event.dataTransfer.effectAllowed = 'move';
          // Firefox zieht nur mit Daten.
          event.dataTransfer.setData('text/plain', category.id);
        }}
        onDragOver={(event) => {
          if (draggedRef.current !== null) event.preventDefault();
        }}
        onDrop={dropOn(category)}
        onDragEnd={endDrag}
      >
        <span className="catrow__grip" aria-hidden="true">
          <GripIcon />
        </span>
        <div className="setrow__main">
          <b>{category.name}</b>
          {count === null ? null : <span>{count}</span>}
          {error === null ? null : (
            <span className="is-error" role="alert">
              {error}
            </span>
          )}
        </div>
        <div className="setrow__acts">
          {arrow(category, index, 'up')}
          {arrow(category, index, 'down')}
          <ActButton
            label="Umbenennen"
            srLabel={category.name}
            why={rowLocked}
            focusKey={`cat-rename-${category.id}`}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              setRowError(null);
              setRename({ id: category.id, name: category.name, problem: null });
              focusSoon(RENAME_FIELD_KEY);
            }}
          />
          <ActButton
            label="Entfernen"
            srLabel={category.name}
            why={rowLocked ?? (full ? categoryFullText(category.name) : null)}
            focusKey={`cat-remove-${category.id}`}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              setRowError(null);
              setAsk(category.id);
              focusSoon('cat-remove-no');
            }}
          />
        </div>
      </li>
    );
  };

  const newErrorId = `${newId}-err`;
  const newFieldProblem = newProblem?.field === true ? newProblem : null;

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
        aria-describedby={hintId}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <div className="sheet__head">
          <h2 id={titleId}>Kategorien</h2>
          <button
            type="button"
            className="btn sheet__close"
            data-focus-key="sheet-close"
            onClick={closeTap}
          >
            Zurück
          </button>
        </div>
        <div className="sheet__body">
          <p className="panel__hint" id={hintId}>
            In dieser Reihenfolge erscheinen sie auf der Karte und in der Annahme. Mit den Pfeilen
            verschieben oder ziehen.
          </p>
          {categories === null ? (
            loadFailed && !reloading ? (
              <div className="note note--error">
                <div>
                  <b role="alert">Kategorien lassen sich gerade nicht laden.</b>
                  <div>
                    <button
                      type="button"
                      className="btn"
                      data-focus-key="cat-reload"
                      onClick={(event) => {
                        if (guard.counts(event)) void reload();
                      }}
                    >
                      Neu laden
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="panel__hint" role="status">
                Einen Moment…
              </p>
            )
          ) : list.length === 0 ? (
            <p className="panel__hint">Noch keine Kategorie.</p>
          ) : (
            <ol className="setrows catrows">{list.map(row)}</ol>
          )}
          <div className="catnew">
            <div className="field">
              <label className="field__label" htmlFor={newId}>
                Neue Kategorie
              </label>
              <input
                className="field__input"
                id={newId}
                data-focus-key={NEW_KEY}
                type="text"
                autoComplete="off"
                enterKeyHint="done"
                maxLength={MAX_MENU_CATEGORY_NAME_LENGTH}
                readOnly={saving}
                value={newName}
                aria-invalid={newFieldProblem === null ? undefined : true}
                aria-describedby={newFieldProblem === null ? undefined : newErrorId}
                onChange={(event) => {
                  setNewName(event.target.value);
                  setNewProblem(null);
                  // Ein anderer Name ist eine andere Anlage.
                  keyRef.current = null;
                }}
                onKeyDown={(event) => {
                  if (isEnter(event)) void create();
                }}
              />
              {newFieldProblem === null ? null : problemText(newFieldProblem, newErrorId)}
            </div>
            <div>
              <ActButton
                label="Anlegen"
                icon={<PlusIcon />}
                why={createLocked}
                busy={saving}
                focusKey="cat-create"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => void create()}
              />
            </div>
          </div>
          {formText(newProblem)}
        </div>
        {why === null ? null : (
          <div className="sheet__actions">
            <p className="blocked">{why}</p>
          </div>
        )}
        <p className="visually-hidden" role="status">
          {said === null ? null : <span key={said.id}>{said.text}</span>}
        </p>
      </div>
    </>
  );
}
