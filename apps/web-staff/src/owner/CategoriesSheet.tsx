import {
  type ReactNode,
  useEffect,
  useId,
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
  type MaintenanceSize,
} from '@fluvo/schemas';
import type {
  CategoryCommandOutcome,
  CreateCategoryOutcome,
  CreateSizeOutcome,
  SizeCommandOutcome,
} from '../api/owner-menu';
import { keepFocusInside } from '../focus-trap';
import { ArrowDownIcon, ArrowUpIcon, GripIcon, PlusIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import {
  BlockedLine,
  describedByOf,
  SheetReasonScope,
  useReadOnlyField,
  useWriteLock,
  useWriteLockReasonId,
} from '../operator/write-lock';
import { ActButton } from './ActButton';
import { BUSY_WHY } from './menu-text';
import { SheetHeadRow } from '../SheetHead';
import { useUnsavedGuard } from './use-unsaved-guard';

// Blätter „Kategorien“ und „Größen“ einer Kategorie (Prototyp inhaber-speisekarte, FA-12, ADR 0054), beide eine Liste
// mit Namen in fester Reihenfolge: anlegen, umbenennen, verschieben und entfernen; was sich unterscheidet, sagen Texte
// und Zahlen des Aufrufers. Die Reihenfolge ist die von Karte und Annahme; verschoben wird mit den Pfeilen, Ziehen ist
// nur eine Abkürzung dafür. Eine Kategorie lässt sich nur ohne Artikel entfernen, auch ohne von der Karte genommene: Ein
// wiederhergestellter Artikel kehrt in seine Kategorie zurück. Eine Größe nur, wenn kein Gericht auf der Karte damit
// seinen letzten Preis verliert. Der Name wird vorab wie beim Server vereinheitlicht und gegen die Liste geprüft;
// entscheiden tut der Server. Was danach dasteht, kommt aus der neuen Lesung.

const NAME_ERROR = 'Bitte einen Namen eingeben.';
const TOP_WHY = 'Steht schon ganz oben.';
const BOTTOM_WHY = 'Steht schon ganz unten.';
const NEW_KEY = 'cat-new';
const RENAME_FIELD_KEY = 'cat-rename-field';
// Platzhalter für den Fokus: der erste Knopf der Liste, ohne Liste „Zurück“.
const FIRST_ROW_KEY = 'cat-first-row';

export function categoryFullText(name: string): string {
  return `${name} hat noch Artikel. Erst die Artikel in eine andere Kategorie verschieben, dann entfernen.`;
}

type Failure = Exclude<
  CategoryCommandOutcome | CreateCategoryOutcome | CreateSizeOutcome,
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
      return 'Das darfst du nicht.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal versuchen.`;
    case 'invalid':
      return 'So lässt sich der Name nicht speichern. Bitte prüfen.';
    case 'idempotency_key_reused':
      return 'Das ließ sich nicht eindeutig zuordnen. Bitte noch einmal anlegen.';
    // Größen (ADR 0054).
    case 'too_many_sizes':
      return 'Mehr Größen gehen in dieser Kategorie nicht.';
    case 'would_leave_item_without_price':
      return 'Ein Gericht auf der Karte hätte dann keinen Preis mehr. Erst dort einen anderen Preis eintragen oder das Gericht von der Karte nehmen.';
    case 'last_price':
      return 'Mindestens ein Preis muss bleiben. Zum Ausblenden „Von der Karte nehmen“.';
    case 'has_single_price':
      return 'Dieses Gericht hat einen Preis für alle Größen.';
    case 'sizes_differ':
      return 'Ein Gericht mit Preisen je Größe kann nur in eine Kategorie mit Größen.';
    case 'has_price':
      return 'Dieses Gericht hat schon einen Preis.';
    case 'no_single_price':
      return 'Dieses Gericht hat keinen Preis für alle Größen mehr. Die Liste ist neu geladen, bitte prüfen.';
    // Bei Kategorien kommen diese nicht vor; kämen sie doch, ist der Ausgang für die Seite nicht deutbar.
    case 'price_missing':
    case 'item_number_taken':
    case 'confirmation_stale':
    case 'too_many_groups':
    case 'too_many_choices':
    case 'last_choice':
    case 'nothing_to_copy':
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
  // Name beim Öffnen. Benennt ihn ein anderes Gerät um, hat hier trotzdem niemand etwas geändert.
  readonly was: string;
  readonly name: string;
  readonly problem: Problem | null;
}

function problemOf(outcome: Failure, name: string, text: NameListText): Problem {
  return {
    text: outcome.status === 'name_taken' ? text.taken(name) : categoryFailureText(outcome, name),
    field: outcome.status === 'invalid' || outcome.status === 'name_taken',
  };
}

// Ein Eintrag der Liste: Kategorie oder Größe.
export interface NameListEntry {
  readonly id: string;
  readonly name: string;
}

// Was die Liste über sich sagt.
interface NameListText {
  readonly title: string;
  readonly hint: string;
  readonly newLabel: string;
  readonly none: string;
  readonly formOpenWhy: string;
  readonly notLoadedWhy: string;
  readonly loadFailed: string;
  readonly reloadFailed: string;
  // Text der Rückfrage vor dem Entfernen.
  readonly removeHint: (entry: NameListEntry) => string;
  // Der Name ist schon vergeben (vorab geprüft oder vom Server gemeldet).
  readonly taken: (name: string) => string;
  // Warum ein Name nicht geht, bevor er hinausgeht; `null`: Er geht.
  readonly refused?: (name: string) => string | null;
}

// Wohin der Fokus geht, wenn die Zeile an `index` wegfällt: auf die nachrückende, sonst die davor; ohne Liste ins Feld.
function neighbourKey(rows: readonly NameListEntry[], index: number): string {
  const next = rows[index] ?? rows[index - 1];
  return next === undefined ? NEW_KEY : `cat-rename-${next.id}`;
}

// Ein Entfernen mit unklarem Ausgang: Zeigt die nächste Lesung den Eintrag nicht mehr, ist er entfernt.
interface GoneWatch {
  readonly id: string;
  readonly name: string;
  readonly index: number;
  readonly list: readonly NameListEntry[] | null;
}

interface NameListSheetProps<T extends NameListEntry> {
  // `null`: Die Pflege-Lesung ist (noch) nicht da.
  readonly entries: readonly T[] | null;
  // Die Pflege-Lesung ist gescheitert und es gibt keinen älteren Stand.
  readonly loadFailed: boolean;
  readonly text: NameListText;
  // Was unter dem Namen steht; `null`: nichts.
  readonly countOf: (entry: T) => string | null;
  // Warum Entfernen nicht geht; `null`: Es geht (der Server entscheidet trotzdem).
  readonly removeWhy: (entry: T) => string | null;
  // Meldung einer Ablehnung beim Entfernen oder Verschieben an der Zeile.
  readonly rowFailure: (outcome: Failure, entry: T) => string;
  // Weitere Handlung je Zeile (bei Kategorien: ihre Größen). `locked`: warum sie gerade nicht geht (nur ein offenes
  // Formular sperrt sie, Ansehen geht auch ohne Verbindung); `counts`: der Tipp-Schutz dieses Blatts; `leave`: führt aus
  // dem Blatt hinaus und fragt vorher, wenn dabei ein getippter Name verloren ginge.
  readonly extraAction?: (
    entry: T,
    locked: string | null,
    counts: (event: MouseEvent) => boolean,
    leave: (run: () => void) => void,
  ) => ReactNode;
  readonly why: string | null;
  readonly saving: boolean;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onCreate: (
    body: CreateMenuCategoryBody,
  ) => Promise<CreateCategoryOutcome | CreateSizeOutcome | null>;
  readonly onRename: (id: string, name: string) => Promise<CategoryCommandOutcome | null>;
  readonly onMove: (id: string, position: number) => Promise<CategoryCommandOutcome | null>;
  readonly onRemove: (id: string) => Promise<CategoryCommandOutcome | null>;
  // `true`: Die Lesung ist angekommen.
  readonly onReload: () => Promise<boolean>;
  readonly onClose: () => void;
  readonly onBlocked: (why: string) => void;
  readonly onSay: (text: string) => void;
  // Wohin der Fokus beim Öffnen geht; ohne Angabe „Zurück“.
  readonly initialFocusKey?: string;
}

// Pfeil, der eine Zeile um eins verschiebt. Gesperrt bleibt er antippbar und nennt den Grund; ist es der
// Betreiber-Zugriff (ADR 0075), verweist er auf den Grund im Kopf des Blatts.
function MoveArrow({
  name,
  entryId,
  direction,
  blocked,
  counts,
  onBlocked,
  onMove,
}: {
  readonly name: string;
  readonly entryId: string;
  readonly direction: Direction;
  readonly blocked: string | null;
  readonly counts: (event: MouseEvent) => boolean;
  readonly onBlocked: (why: string) => void;
  readonly onMove: () => void;
}) {
  const lockId = useWriteLockReasonId(blocked);
  return (
    <button
      type="button"
      className="btn btn--square"
      title={direction === 'up' ? 'Nach oben' : 'Nach unten'}
      data-focus-key={`cat-${direction}-${entryId}`}
      aria-disabled={blocked === null ? undefined : true}
      aria-describedby={describedByOf(lockId)}
      onClick={(event) => {
        if (!counts(event)) return;
        if (blocked !== null) {
          onBlocked(blocked);
          return;
        }
        onMove();
      }}
    >
      {direction === 'up' ? <ArrowUpIcon /> : <ArrowDownIcon />}
      <span className="visually-hidden">
        {`${name} ${direction === 'up' ? 'nach oben' : 'nach unten'}`}
        {blocked === null || lockId !== undefined ? null : `. Gesperrt. ${blocked}`}
      </span>
    </button>
  );
}

// Fuß des Blatts mit dem Grund einer Sperre. Die Sperre des Betreiber-Zugriffs steht schon im Kopf des Blatts; dann
// bleibt der Fuß weg, statt leer dazustehen.
function BlockedFoot({ why }: { readonly why: string | null }) {
  const lock = useWriteLock('menu');
  return why === null || why === lock ? null : (
    <div className="sheet__actions">
      <BlockedLine why={why} />
    </div>
  );
}

// Der Grund der Sperre im Kopf gilt für das ganze Blatt, auch für die Verweise, die der Rumpf ausrechnet.
function NameListSheet<T extends NameListEntry>(props: NameListSheetProps<T>) {
  return (
    <SheetReasonScope>
      <NameListSheetBody {...props} />
    </SheetReasonScope>
  );
}

// Zwei Stellen für Getipptes: das Umbenennen einer Zeile (`renamed`) und der neue Name darunter (`added`). Während
// gespeichert wird, zählt beides nicht als ungespeichert.
function changedNames(
  rename: Rename | null,
  newName: string,
  saving: boolean,
): { readonly renamed: boolean; readonly added: boolean } {
  if (saving) return { renamed: false, added: false };
  return { renamed: rename !== null && rename.name !== rename.was, added: newName !== '' };
}

function NameListSheetBody<T extends NameListEntry>({
  entries,
  loadFailed,
  text,
  countOf,
  removeWhy,
  rowFailure,
  extraAction,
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
  initialFocusKey,
}: NameListSheetProps<T>) {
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
  const pendingFocusRef = useRef<string | null>(initialFocusKey ?? 'sheet-close');
  const goneWatchRef = useRef<GoneWatch | null>(null);
  // Der Schlüssel gilt für einen Namen: Nach unklarem Ausgang legt erneutes „Anlegen“ nicht doppelt an. Für diesen Namen
  // entscheidet dann der Server, nicht die Liste: Der Eintrag kann schon angelegt sein.
  const keyRef = useRef<{ readonly key: string; readonly name: string } | null>(null);

  const list = entries ?? [];
  // Ein Formular zu einem Eintrag, den es inzwischen nicht mehr gibt, ist vorbei.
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
    if (watch !== null && entries !== watch.list) {
      goneWatchRef.current = null;
      if (entries !== null && !entries.some((c) => c.id === watch.id)) {
        pendingFocusRef.current = null;
        find(neighbourKey(entries, watch.index))?.focus();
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

  // Während gespeichert wird, bleibt ein offenes Formular stehen.
  const cancelForm = () => {
    if (saving) {
      onBlocked(BUSY_WHY);
    } else if (rename !== null) {
      setRename(null);
      focusSoon(`cat-rename-${rename.id}`);
    } else if (ask !== null) {
      setAsk(null);
      focusSoon(`cat-remove-${ask}`);
    }
  };
  const changed = changedNames(rename, newName, saving);
  const unsaved = useUnsavedGuard({
    dirty: changed.added,
    onClose,
    step: { open: (rename ?? ask) !== null, dirty: changed.renamed, cancel: cancelForm },
  });

  const locked = why ?? (saving ? BUSY_WHY : null);
  // Im Betreiber-Zugriff (ADR 0075) ohne Befugnis zeigt das Blatt nur; das Feld für einen neuen Namen nimmt nichts an und
  // verweist auf den Grund im Kopf des Blatts.
  const readOnly = useReadOnlyField(saving, 'menu');
  const lockId = useWriteLockReasonId(useWriteLock('menu'));
  const rowLocked = locked ?? (rename !== null || ask !== null ? text.formOpenWhy : null);
  const createLocked =
    locked ??
    (entries === null && loadFailed ? text.notLoadedWhy : null) ??
    (rename !== null || ask !== null ? text.formOpenWhy : null);

  const takenBy = (name: string, except: string | null): T | undefined =>
    list.find((c) => c.id !== except && folded(c.name) === folded(name));

  // Vorab: leer oder in der Liste schon vergeben. `null`: geht hinaus.
  const nameProblem = (name: string, except: string | null): Problem | null => {
    if (name === '') return { text: NAME_ERROR, field: true };
    const refused = text.refused?.(name) ?? null;
    if (refused !== null) return { text: refused, field: true };
    const twin = takenBy(name, except);
    return twin === undefined ? null : { text: text.taken(twin.name), field: true };
  };

  const create = async () => {
    if (createLocked !== null) {
      onBlocked(createLocked);
      return;
    }
    const name = normalized(newName);
    // Für denselben Namen mit offenem Schlüssel fragt nur der Server: Kennt die Liste ihn schon, ist das vermutlich die
    // eigene Anlage mit verlorener Antwort; der Schlüssel liefert dann denselben Eintrag.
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
    const failure = problemOf(outcome, name, text);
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
      // Den Eintrag gibt es nicht mehr; die Zeile fällt mit der nächsten Lesung weg.
      setRename(null);
      focusSoon(
        neighbourKey(
          list.filter((c) => c.id !== id),
          index,
        ),
      );
      return;
    }
    const failure = problemOf(outcome, name, text);
    setRename((current) =>
      current === null || current.id !== id ? current : { ...current, problem: failure },
    );
    if (failure.field) focusSoon(RENAME_FIELD_KEY);
  };

  const move = async (entry: T, position: number, focus: string | null) => {
    setRowError(null);
    const index = list.findIndex((c) => c.id === entry.id);
    const outcome = await onMove(entry.id, position);
    if (outcome === null || outcome.status === 'session_expired') return;
    if (outcome.status === 'ok') {
      if (focus !== null) focusSoon(focus);
      return;
    }
    if (outcome.status === 'not_found') {
      focusSoon(
        neighbourKey(
          list.filter((c) => c.id !== entry.id),
          index,
        ),
      );
      return;
    }
    setRowError({ id: entry.id, text: rowFailure(outcome, entry) });
  };

  const arrow = (entry: T, index: number, direction: Direction) => {
    const edge = direction === 'up' ? index === 0 : index === list.length - 1;
    const blocked = rowLocked ?? (edge ? (direction === 'up' ? TOP_WHY : BOTTOM_WHY) : null);
    const target = direction === 'up' ? index - 1 : index + 1;
    // Der Knopf wandert mit der Zeile; kommt sie an den Rand, bleibt der Fokus auf dem anderen Pfeil.
    const arrives = direction === 'up' ? target === 0 : target === list.length - 1;
    const focus = `cat-${arrives ? (direction === 'up' ? 'down' : 'up') : direction}-${entry.id}`;
    return (
      <MoveArrow
        name={entry.name}
        entryId={entry.id}
        direction={direction}
        blocked={blocked}
        counts={guard.counts}
        onBlocked={onBlocked}
        onMove={() => void move(entry, target, focus)}
      />
    );
  };

  const endDrag = () => {
    draggedRef.current = null;
    setDragging(null);
  };

  const dropOn = (target: T) => (event: DragEvent) => {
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

  const remove = async (entry: T) => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    // Nach dem Entfernen bleibt der Fokus in der Liste, auf der Zeile, die nachrückt, sonst der davor. Ins Feld nur, wenn
    // keine mehr da ist: Dort ginge am Tablet die Tastatur auf.
    const index = list.findIndex((c) => c.id === entry.id);
    const outcome = await onRemove(entry.id);
    if (outcome === null || outcome.status === 'session_expired') return;
    setAsk(null);
    if (outcome.status === 'ok' || outcome.status === 'not_found') {
      focusSoon(
        neighbourKey(
          list.filter((c) => c.id !== entry.id),
          index,
        ),
      );
      return;
    }
    focusSoon(`cat-remove-${entry.id}`);
    setRowError({ id: entry.id, text: rowFailure(outcome, entry) });
    // Ist es doch angekommen, fehlt der Eintrag in der nächsten Lesung.
    if (outcome.status === 'unclear') {
      goneWatchRef.current = { id: entry.id, name: entry.name, index, list: entries };
    }
  };

  // Ein Ladefehler sagt sich einmal an, auch beim Öffnen; das Neuladen sagt sein Ergebnis selbst.
  const failedShown = entries === null && loadFailed;
  const failSaidRef = useRef(false);
  useEffect(() => {
    if (!failedShown) {
      failSaidRef.current = false;
      return;
    }
    if (failSaidRef.current) return;
    failSaidRef.current = true;
    onSay(text.loadFailed);
  });

  const reload = async () => {
    setReloading(true);
    const ok = await onReload();
    setReloading(false);
    if (ok) {
      focusSoon(FIRST_ROW_KEY);
      return;
    }
    focusSoon('cat-reload');
    onSay(text.reloadFailed);
  };

  // Enter im Feld schickt ab wie der Knopf daneben.
  const isEnter = (event: ReactKeyboardEvent<HTMLInputElement>): boolean => {
    // Während einer Eingabe mit Vorschlägen (IME) gehört Enter der Eingabe.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return false;
    event.preventDefault();
    return true;
  };

  const closeTap = (event: MouseEvent) => {
    if (guard.counts(event)) unsaved.close();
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

  const row = (entry: T, index: number) => {
    if (rename?.id === entry.id) {
      const errorId = `${renameId}-err`;
      const fieldProblem = rename.problem?.field === true ? rename.problem : null;
      return (
        <li key={entry.id}>
          <div className="ingform" role="group" aria-labelledby={`${renameId}-title`}>
            <h3 className="form__title" id={`${renameId}-title`}>
              {`${entry.name} umbenennen`}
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
                onPress={() => unsaved.leave(changed.renamed, cancelForm)}
              />
            </div>
          </div>
        </li>
      );
    }
    if (ask === entry.id) {
      return (
        <li key={entry.id}>
          <div className="ingform" role="group" aria-labelledby={`${baseId}-ask`}>
            <p className="form__title" id={`${baseId}-ask`}>
              {`${entry.name} entfernen?`}
            </p>
            <p className="panel__hint">{text.removeHint(entry)}</p>
            <div className="ingform__acts">
              <ActButton
                label="Entfernen"
                kind="primary"
                why={locked}
                busy={saving}
                focusKey="cat-remove-yes"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => void remove(entry)}
              />
              <ActButton
                label="Abbrechen"
                why={saving ? BUSY_WHY : null}
                focusKey="cat-remove-no"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={cancelForm}
              />
            </div>
          </div>
        </li>
      );
    }
    const count = countOf(entry);
    const error = rowError?.id === entry.id ? rowError.text : null;
    const draggable = rowLocked === null;
    return (
      <li
        key={entry.id}
        className={dragging === entry.id ? 'setrow catrow is-dragging' : 'setrow catrow'}
        draggable={draggable}
        onDragStart={(event) => {
          draggedRef.current = entry.id;
          setDragging(entry.id);
          event.dataTransfer.effectAllowed = 'move';
          // Firefox zieht nur mit Daten.
          event.dataTransfer.setData('text/plain', entry.id);
        }}
        onDragOver={(event) => {
          if (draggedRef.current !== null) event.preventDefault();
        }}
        onDrop={dropOn(entry)}
        onDragEnd={endDrag}
      >
        <span className="catrow__grip" aria-hidden="true">
          <GripIcon />
        </span>
        <div className="setrow__main">
          <b>{entry.name}</b>
          {count === null ? null : <span>{count}</span>}
          {error === null ? null : (
            <span className="is-error" role="alert">
              {error}
            </span>
          )}
        </div>
        <div className="setrow__acts">
          {arrow(entry, index, 'up')}
          {arrow(entry, index, 'down')}
          <ActButton
            label="Umbenennen"
            srLabel={entry.name}
            why={rowLocked}
            focusKey={`cat-rename-${entry.id}`}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              setRowError(null);
              setRename({ id: entry.id, was: entry.name, name: entry.name, problem: null });
              focusSoon(RENAME_FIELD_KEY);
            }}
          />
          <ActButton
            label="Entfernen"
            srLabel={entry.name}
            why={rowLocked ?? removeWhy(entry)}
            focusKey={`cat-remove-${entry.id}`}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              setRowError(null);
              setAsk(entry.id);
              focusSoon('cat-remove-no');
            }}
          />
          {extraAction?.(
            entry,
            rename !== null || ask !== null ? text.formOpenWhy : null,
            guard.counts,
            (run) => unsaved.leave(changed.added, run),
          )}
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
        inert={unsaved.asking}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetHeadRow>
          <h2 id={titleId}>{text.title}</h2>
          <button
            type="button"
            className="btn sheet__close"
            data-focus-key="sheet-close"
            onClick={closeTap}
          >
            Zurück
          </button>
        </SheetHeadRow>
        <div className="sheet__body">
          <p className="panel__hint" id={hintId}>
            {text.hint}
          </p>
          {entries === null ? (
            loadFailed && !reloading ? (
              <div className="note note--error">
                <div>
                  {/* Angesagt wird über die Statuszeile, einmal, auch beim Öffnen. */}
                  <b>{text.loadFailed}</b>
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
            <p className="panel__hint">{text.none}</p>
          ) : (
            <ol className="setrows catrows">{list.map(row)}</ol>
          )}
          <div className="catnew">
            <div className="field">
              <label className="field__label" htmlFor={newId}>
                {text.newLabel}
              </label>
              <input
                className="field__input"
                id={newId}
                data-focus-key={NEW_KEY}
                type="text"
                autoComplete="off"
                enterKeyHint="done"
                maxLength={MAX_MENU_CATEGORY_NAME_LENGTH}
                readOnly={readOnly}
                value={newName}
                aria-invalid={newFieldProblem === null ? undefined : true}
                aria-describedby={describedByOf(
                  newFieldProblem === null ? null : newErrorId,
                  lockId,
                )}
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
        <BlockedFoot why={why} />
        <p className="visually-hidden" role="status">
          {said === null ? null : <span key={said.id}>{said.text}</span>}
        </p>
      </div>
      {unsaved.question}
    </>
  );
}

const CATEGORY_TEXT: NameListText = {
  title: 'Kategorien',
  hint: 'In dieser Reihenfolge erscheinen sie auf der Karte und in der Annahme. Mit den Pfeilen verschieben oder ziehen.',
  newLabel: 'Neue Kategorie',
  none: 'Noch keine Kategorie.',
  formOpenWhy: 'Erst diese Kategorie speichern oder abbrechen.',
  notLoadedWhy: 'Die Kategorien sind nicht geladen. Erst neu laden.',
  loadFailed: 'Kategorien lassen sich gerade nicht laden.',
  reloadFailed: 'Kategorien lassen sich weiterhin nicht laden.',
  removeHint: () => 'Die Kategorie ist leer. Karte und Annahme zeigen sie danach nicht mehr.',
  taken: (name) => `${name} gibt es schon.`,
};

export function CategoriesSheet({
  categories,
  archivedCounts,
  onSizes,
  ...rest
}: Omit<
  NameListSheetProps<MaintenanceCategory>,
  'entries' | 'text' | 'countOf' | 'removeWhy' | 'rowFailure' | 'extraAction'
> & {
  readonly categories: readonly MaintenanceCategory[] | null;
  // Von der Karte genommene Artikel je Kategorie.
  readonly archivedCounts: ReadonlyMap<string, number>;
  // Öffnet das Blatt mit den Größen einer Kategorie (ADR 0054).
  readonly onSizes: (category: MaintenanceCategory) => void;
}) {
  const isFull = (category: MaintenanceCategory): boolean =>
    category.item_count === undefined
      ? (archivedCounts.get(category.id) ?? 0) > 0
      : category.item_count > 0;
  const countOf = (category: MaintenanceCategory): string | null => {
    if (category.item_count === undefined) return null;
    const off = archivedCounts.get(category.id) ?? 0;
    const on = Math.max(0, category.item_count - off);
    if (on === 0 && off === 0) return 'Leer';
    return [on > 0 ? `${on} Artikel` : '', off > 0 ? `${off} von der Karte genommen` : '']
      .filter((part) => part !== '')
      .join(' · ');
  };
  return (
    <NameListSheet
      {...rest}
      entries={categories}
      text={CATEGORY_TEXT}
      countOf={countOf}
      removeWhy={(category) => (isFull(category) ? categoryFullText(category.name) : null)}
      rowFailure={(outcome, category) => categoryFailureText(outcome, category.name)}
      extraAction={(category, locked, counts, leave) => (
        <ActButton
          // Ohne Größen in der Lesung keine erfundene Null.
          label={category.sizes === undefined ? 'Größen' : `Größen (${category.sizes.length})`}
          srLabel={category.name}
          popup
          why={locked}
          focusKey={`cat-sizes-${category.id}`}
          counts={counts}
          onBlocked={rest.onBlocked}
          onPress={() => leave(() => onSizes(category))}
        />
      )}
    />
  );
}

// Gerichte, die ohne diese Größe keinen Preis mehr hätten: Entfernen geht dann nicht (ADR 0054).
export function sizeSoleText(count: number): string {
  return `${count === 1 ? 'Ein Gericht' : `${count} Gerichte`} auf der Karte ${count === 1 ? 'hätte' : 'hätten'} dann keinen Preis mehr. Erst dort einen anderen Preis eintragen oder das Gericht von der Karte nehmen.`;
}

export function SizesSheet({
  category,
  itemName,
  ...rest
}: Omit<
  NameListSheetProps<MaintenanceSize>,
  'entries' | 'text' | 'countOf' | 'removeWhy' | 'rowFailure' | 'extraAction'
> & {
  readonly category: MaintenanceCategory;
  // Name eines Gerichts für die Meldung, dass es ohne Preis bliebe; `null`: unbekannt.
  readonly itemName: (itemId: string) => string | null;
}) {
  const text: NameListText = {
    title: `Größen: ${category.name}`,
    hint: 'Gelten für alle Gerichte der Kategorie; den Preis trägt jedes Gericht selbst ein. Eine neue Größe ist erst bestellbar, wenn ein Gericht dafür einen Preis hat.',
    newLabel: 'Neue Größe',
    none: 'Keine Größen: Jedes Gericht hat einen Preis.',
    formOpenWhy: 'Erst diese Größe speichern oder abbrechen.',
    notLoadedWhy: 'Die Größen sind nicht geladen. Erst neu laden.',
    loadFailed: 'Größen lassen sich gerade nicht laden.',
    reloadFailed: 'Größen lassen sich weiterhin nicht laden.',
    taken: (name) => `${name} gibt es in ${category.name} schon.`,
    // So heißt der Preis eines Gerichts ohne Größen; der Server lehnt den Namen ebenso ab.
    refused: (name) =>
      folded(name) === 'standard'
        ? '„Standard“ ist der Preis ohne Größen. Bitte einen anderen Namen wählen.'
        : null,
    removeHint: (size) => {
      const priced = category.sizes?.find((s) => s.id === size.id)?.priced_items ?? 0;
      return `${priced === 0 ? 'Kein Gericht hat einen Preis für diese Größe.' : `${priced} ${priced === 1 ? 'Gericht verliert' : 'Gerichte verlieren'} den Preis für diese Größe.`} Aufgenommene Bestellungen bleiben, wie sie sind.`;
    },
  };
  return (
    <NameListSheet
      {...rest}
      entries={category.sizes ?? null}
      text={text}
      countOf={(size) =>
        size.priced_items === undefined
          ? null
          : size.priced_items === 0
            ? 'Noch kein Preis, nicht bestellbar'
            : `${size.priced_items} ${size.priced_items === 1 ? 'Gericht' : 'Gerichte'} mit Preis`
      }
      removeWhy={(size) =>
        size.sole_items !== undefined && size.sole_items > 0 ? sizeSoleText(size.sole_items) : null
      }
      rowFailure={(outcome, size) => {
        if (outcome.status !== 'would_leave_item_without_price') {
          return categoryFailureText(outcome, size.name);
        }
        const first = outcome.itemIds[0];
        const name = first === undefined ? null : itemName(first);
        return name === null || outcome.itemIds.length > 1
          ? sizeSoleText(outcome.itemIds.length)
          : `${name} hätte dann keinen Preis mehr. Erst dort einen anderen Preis eintragen oder das Gericht von der Karte nehmen.`;
      }}
    />
  );
}
