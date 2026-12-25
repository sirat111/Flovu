import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  MAX_CHOICE_GROUPS,
  MAX_CHOICES_PER_GROUP,
  MAX_MENU_CHOICE_NAME_LENGTH,
  type Cents,
  type CreateMenuChoiceBody,
  type CreateMenuChoiceGroupBody,
  type OrderingMenuChoiceGroup,
  type OrderingMenuItem,
  type UpdateMenuChoiceBody,
} from '@fluvo/schemas';
import type {
  ChoiceCommandOutcome,
  CopyChoiceGroupsOutcome,
  CreateChoiceGroupOutcome,
  CreateChoiceOutcome,
} from '../api/owner-menu';
import { DisclosureIcon, PlusIcon, TickIcon } from '../icons';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import type { SheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { formatCents } from '../orders/format';
import { ActButton } from './ActButton';
import { ingredientFailureText } from './IngredientsSheet';
import { BUSY_WHY, NEXT_CALL } from './menu-text';
import { useInnerForm } from './use-unsaved-guard';

// Abschnitt „Pflicht-Auswahl“ im Blatt eines Gerichts (Prototyp inhaber-speisekarte, ADR 0055): Wahlgruppen wie
// „Nudelsorte“ mit ihren Optionen und dem pauschalen Aufpreis; anlegen, umbenennen, Aufpreis ändern, entfernen und von
// einem anderen Gericht übernehmen. Jede Änderung gilt für sich ab ihrem Speichern; ein Formular zur Zeit. Beträge werden
// hier nur vom Text in Cent gewandelt; ob etwas gilt, sagt der Server, und was danach dasteht, kommt aus der Karte
// (Regel 5).

export const CHOICE_FORM_WHY = 'Erst dieses Formular speichern oder abbrechen.';
export const LAST_CHOICE_WHY =
  'Die letzte Option bleibt. Ohne Optionen erst die ganze Gruppe entfernen.';
const GROUPS_FULL = `Höchstens ${MAX_CHOICE_GROUPS} Wahlgruppen je Gericht.`;
const CHOICES_FULL = `Höchstens ${MAX_CHOICES_PER_GROUP} Optionen je Gruppe.`;
const NAME_ERROR = 'Bitte einen Namen eingeben.';
const SURCHARGE_ERROR = 'Bitte den Aufpreis eingeben, auch 0,00.';
const NO_CHOICE_ERROR = 'Mindestens eine Option eintragen.';
const PICK_FIRST = 'Erst ein Gericht wählen.';

const ADD_KEY = 'choice-group-add';
const COPY_KEY = 'choice-copy';
const NAME_KEY = 'choice-name';
const PRICE_KEY = 'choice-price';
const SAVE_KEY = 'choice-save';
const CANCEL_KEY = 'choice-cancel';
const RENAME_KEY = (id: string) => `choice-rename-${id}`;
const REMOVE_GROUP_KEY = (id: string) => `choice-remove-group-${id}`;
const ADD_CHOICE_KEY = (id: string) => `choice-add-${id}`;
const EDIT_KEY = (id: string) => `choice-edit-${id}`;
const REMOVE_KEY = (id: string) => `choice-remove-${id}`;
const ROW_KEY = (n: number) => `choice-row-${n}`;
const ROW_PRICE_KEY = (n: number) => `choice-row-price-${n}`;
const SOURCE_KEY = (id: string) => `choice-from-${id}`;

// Ein anderes Gericht mit Wahlgruppen, von dem sich „Übernehmen von“ bedienen kann.
export interface ChoiceSource {
  readonly id: string;
  readonly name: string;
  readonly groups: readonly OrderingMenuChoiceGroup[];
}

export type ChoiceChange =
  | { readonly kind: 'create-group'; readonly body: CreateMenuChoiceGroupBody }
  | { readonly kind: 'rename-group'; readonly groupId: string; readonly name: string }
  // `retry`: Die letzte Antwort auf dieses Entfernen war unklar.
  | {
      readonly kind: 'remove-group';
      readonly groupId: string;
      readonly name: string;
      readonly retry: boolean;
    }
  | {
      readonly kind: 'create-choice';
      readonly groupId: string;
      readonly body: CreateMenuChoiceBody;
    }
  | {
      readonly kind: 'update-choice';
      readonly choiceId: string;
      readonly name: string;
      readonly body: UpdateMenuChoiceBody;
    }
  | {
      readonly kind: 'remove-choice';
      readonly choiceId: string;
      readonly name: string;
      readonly retry: boolean;
    }
  | { readonly kind: 'copy'; readonly from: ChoiceSource; readonly key: string };

// Ausgang einer Änderung mit den Wahlgruppen des Gerichts aus der neuen Karte; `groups: null`: Die Karte kam nicht.
export interface ChoiceResult {
  readonly outcome: ChoiceOutcome;
  readonly groups: readonly OrderingMenuChoiceGroup[] | null;
}

export const SAVED_WITHOUT_RELOAD = 'Gespeichert. Die Karte ließ sich nicht neu laden.';
const GONE_TEXT = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';

export type ChoiceOutcome =
  CreateChoiceGroupOutcome | CreateChoiceOutcome | ChoiceCommandOutcome | CopyChoiceGroupsOutcome;

// Wie der Server (`MenuChoiceNameSchema`): Rand weg, innen ein Leerzeichen, Umlaute zusammengesetzt; verglichen ohne
// Groß/klein.
function normalized(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ');
}
function sameName(a: string, b: string): boolean {
  return normalized(a).toLowerCase() === normalized(b).toLowerCase();
}

export function surchargeText(cents: Cents): string {
  return cents === 0 ? 'ohne Aufpreis' : `+${formatCents(cents)}`;
}

// Entfernen mit verlorener Antwort: Fehlt das Ziel in der neuen Karte, ist es entfernt. Ebenso, wenn ein Wiederholen
// nach unklarer Antwort `not_found` bekommt: Das erste Entfernen ist angekommen.
export function removedAfterAll(
  change: ChoiceChange,
  outcome: ChoiceOutcome,
  groups: readonly OrderingMenuChoiceGroup[] | null,
): ChoiceOutcome {
  const removal = change.kind === 'remove-group' || change.kind === 'remove-choice';
  if (removal && change.retry && outcome.status === 'not_found') {
    return { status: 'ok', changed: true };
  }
  if (outcome.status !== 'unclear' || groups === null) return outcome;
  const gone =
    (change.kind === 'remove-group' && !groups.some((g) => g.id === change.groupId)) ||
    (change.kind === 'remove-choice' &&
      !groups.some((g) => g.choices.some((c) => c.id === change.choiceId)));
  return gone ? { status: 'ok', changed: true } : outcome;
}

// Ansage nach dem Speichern, mit den Namen aus der neuen Karte: Nach einem Wiederholen mit demselben Schlüssel zählt,
// was der Server gespeichert hat, nicht die zuletzt getippte Eingabe.
export function choiceSavedText(
  change: ChoiceChange,
  outcome: Extract<ChoiceOutcome, { readonly status: 'ok' }>,
  groups: readonly OrderingMenuChoiceGroup[],
): string {
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name;
  const choiceName = (id: string) =>
    groups.flatMap((g) => g.choices).find((c) => c.id === id)?.name;
  switch (change.kind) {
    case 'create-group': {
      const name =
        ('groupId' in outcome ? groupName(outcome.groupId) : undefined) ?? change.body.name;
      return `${name} angelegt. ${NEXT_CALL}`;
    }
    case 'rename-group':
      return `Wahlgruppe heißt jetzt ${groupName(change.groupId) ?? change.name}. ${NEXT_CALL}`;
    case 'create-choice': {
      const name =
        ('choiceId' in outcome ? choiceName(outcome.choiceId) : undefined) ?? change.body.name;
      return `${name} angelegt. ${NEXT_CALL}`;
    }
    case 'update-choice':
      return `${choiceName(change.choiceId) ?? change.name} gespeichert. ${NEXT_CALL}`;
    case 'remove-group':
    case 'remove-choice':
      return `${change.name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`;
    case 'copy':
      return `Wahlgruppen von ${change.from.name} übernommen. ${NEXT_CALL}`;
  }
}

// Meldung einer Ablehnung des Servers, die zu keinem Feld gehört. Nie ein Wert aus der Eingabe.
export function choiceFailureText(
  outcome: Exclude<ChoiceOutcome, { readonly status: 'ok' }>,
): string {
  switch (outcome.status) {
    case 'too_many_groups':
      return GROUPS_FULL;
    case 'too_many_choices':
      return CHOICES_FULL;
    case 'last_choice':
      return LAST_CHOICE_WHY;
    case 'nothing_to_copy':
      return 'Dieses Gericht hat keine Wahlgruppe mehr. Die Liste ist neu geladen.';
    case 'name_taken':
      return 'Diesen Namen gibt es hier schon.';
    case 'not_found':
      return 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
    case 'invalid':
      return 'So lässt sich das nicht speichern. Namen und Aufpreise prüfen.';
    default:
      return ingredientFailureText(outcome);
  }
}

interface Row {
  readonly name: string;
  readonly price: string;
}

// `key`: Idempotenz-Schlüssel der Anlage bzw. Kopie; nach einer unklaren Antwort bleibt er, nach
// `idempotency_key_reused` kommt ein neuer. `retry`: Die letzte Antwort war unklar; die neue Karte zeigt dann womöglich
// schon das Ergebnis, darum prüft die Seite Namen und Grenze nicht selbst, sondern fragt mit demselben Schlüssel nach.
// `tried` (Rückfrage zum Entfernen): Die letzte Antwort war unklar; fehlt das Ziel danach, ist es entfernt.
type FormBody =
  | {
      readonly kind: 'new';
      readonly key: string;
      readonly retry: boolean;
      readonly name: string;
      readonly rows: readonly Row[];
      readonly nameError: string | null;
      readonly rowErrors: Readonly<Record<number, string>>;
      readonly priceErrors: ReadonlySet<number>;
      readonly formError: string | null;
    }
  | {
      readonly kind: 'rename';
      readonly groupId: string;
      readonly was: string;
      readonly name: string;
      readonly nameError: string | null;
      readonly formError: string | null;
    }
  | {
      readonly kind: 'new-choice';
      readonly groupId: string;
      readonly key: string;
      readonly retry: boolean;
      readonly name: string;
      readonly price: string;
      readonly nameError: string | null;
      readonly priceError: string | null;
      readonly formError: string | null;
    }
  | {
      readonly kind: 'edit-choice';
      readonly groupId: string;
      readonly choiceId: string;
      readonly was: string;
      readonly name: string;
      readonly price: string;
      readonly nameError: string | null;
      readonly priceError: string | null;
      readonly formError: string | null;
    }
  | {
      readonly kind: 'ask-group';
      readonly groupId: string;
      readonly name: string;
      readonly tried: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: 'ask-choice';
      readonly groupId: string;
      readonly choiceId: string;
      readonly name: string;
      readonly tried: boolean;
      readonly error: string | null;
    }
  | {
      readonly kind: 'copy';
      readonly from: string | null;
      readonly key: string;
      readonly retry: boolean;
      readonly error: string | null;
    };

// Jedes geöffnete Formular hat seine ID: Ein spätes Ergebnis gilt nur für das Formular, mit dem gesendet wurde. `atFirst`
// ist die Eingabe beim Öffnen; weicht sie ab, ist etwas geändert.
type Form = FormBody & { readonly formId: string; readonly atFirst: string };

function opened(body: FormBody): Form {
  return { ...body, formId: crypto.randomUUID(), atFirst: enteredIn(body) };
}

// Was der Inhaber in dem Formular eingetragen oder gewählt hat, als vergleichbarer Text; leere Zeilen zählen nicht.
function enteredIn(f: FormBody): string {
  switch (f.kind) {
    case 'new':
      return JSON.stringify([
        f.name,
        f.rows.filter((row) => row.name !== '' || row.price !== emptyRow().price),
      ]);
    case 'rename':
      return f.name;
    case 'new-choice':
    case 'edit-choice':
      return JSON.stringify([f.name, f.price]);
    case 'copy':
      return f.from ?? '';
    case 'ask-group':
    case 'ask-choice':
      return '';
  }
}

// Solange gesendet wird, zählt nichts als geändert.
function isChanged(form: Form | null, sending: boolean): boolean {
  return form !== null && !sending && enteredIn(form) !== form.atFirst;
}

// Das offene Formular gehört noch zu dem, mit dem gesendet wurde.
function sameForm<F extends Form>(current: Form | null, sent: F): current is F {
  return current !== null && current.formId === sent.formId && current.kind === sent.kind;
}

// Neuer Schlüssel nur, wenn der alte schon einer anderen Änderung gehört; sonst bleibt er für das Wiederholen.
function nextKey(key: string, status: string): string {
  return status === 'idempotency_key_reused' ? crypto.randomUUID() : key;
}

const emptyRow = (): Row => ({ name: '', price: euroInputText(0) });

function newGroupForm(): Form {
  return opened({
    kind: 'new',
    key: crypto.randomUUID(),
    retry: false,
    name: '',
    rows: [emptyRow(), emptyRow()],
    nameError: null,
    rowErrors: {},
    priceErrors: new Set(),
    formError: null,
  });
}

// Gibt es das Ziel eines Formulars in diesen Gruppen noch?
function targetExists(f: Form, list: readonly OrderingMenuChoiceGroup[]): boolean {
  switch (f.kind) {
    case 'new':
    case 'copy':
      return true;
    case 'rename':
    case 'ask-group':
    case 'new-choice':
      return list.some((g) => g.id === f.groupId);
    case 'edit-choice':
    case 'ask-choice':
      return list.some((g) => g.id === f.groupId && g.choices.some((c) => c.id === f.choiceId));
  }
}

// Wohin der Fokus geht, wenn das Ziel eines Formulars fehlt: an „Option anlegen“ seiner Gruppe, sonst an „Wahlgruppe
// anlegen“.
function fallbackKey(f: Form, list: readonly OrderingMenuChoiceGroup[]): string {
  return 'groupId' in f && list.some((g) => g.id === f.groupId)
    ? ADD_CHOICE_KEY(f.groupId)
    : ADD_KEY;
}

export interface ChoicesSectionProps {
  readonly item: OrderingMenuItem;
  // Andere Gerichte mit Wahlgruppen für „Übernehmen von“.
  readonly sources: readonly ChoiceSource[];
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly blockedReason: string | null;
  // Läuft gerade eine Änderung (irgendeine): Dann wartet auch hier alles.
  readonly anyBusy: boolean;
  readonly guard: SheetTapGuard;
  readonly onBlocked: (why: string) => void;
  // `null`: Es läuft schon eine Änderung, dieser Tipp zählt nicht.
  readonly onChoice: (change: ChoiceChange) => Promise<ChoiceResult | null>;
  // Ein Formular ist offen: Das Blatt zeigt dann kein eigenes „Speichern“.
  readonly onFormChange: (open: boolean) => void;
  // Grund, warum gerade kein Formular hier aufgehen kann, weil ein anderes des Blatts offen ist.
  readonly otherFormWhy: string | null;
}

function Field({
  id,
  label,
  value,
  error,
  decimal = false,
  hint,
  readOnly,
  onChange,
  onEnter,
}: {
  readonly id: string;
  readonly label: ReactNode;
  readonly value: string;
  readonly error: string | null;
  readonly decimal?: boolean;
  readonly hint?: string;
  // Während des Sendens: lesbar, aber nicht änderbar; das Ergebnis gilt für genau diese Eingabe.
  readonly readOnly: boolean;
  readonly onChange: (text: string) => void;
  readonly onEnter: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}) {
  const described = [hint === undefined ? null : `${id}-hint`, error === null ? null : `${id}-err`]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="field__input"
        id={id}
        data-focus-key={id}
        type="text"
        autoComplete="off"
        enterKeyHint="done"
        {...(decimal
          ? { inputMode: 'decimal' as const }
          : { maxLength: MAX_MENU_CHOICE_NAME_LENGTH })}
        value={value}
        readOnly={readOnly}
        aria-readonly={readOnly ? true : undefined}
        aria-invalid={error === null ? undefined : true}
        aria-describedby={described === '' ? undefined : described}
        onChange={(event) => {
          if (!readOnly) onChange(event.target.value);
        }}
        onKeyDown={onEnter}
      />
      {hint === undefined ? null : (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {/* Kein role="alert": Der Fokus geht ins Feld, und das nennt die Meldung über aria-describedby. */}
      {error === null ? null : (
        <p className="field__error" id={`${id}-err`}>
          {error}
        </p>
      )}
    </div>
  );
}

// Die Gerichte, von denen Wahlgruppen übernommen werden können.
function SourceChips({
  sources,
  chosen,
  sending,
  onPick,
}: {
  readonly sources: ChoicesSectionProps['sources'];
  readonly chosen: string | null;
  readonly sending: boolean;
  readonly onPick: (id: string) => void;
}) {
  return (
    <div className="chips" role="group" aria-label="Gericht">
      {sources.map((source) => (
        <button
          key={source.id}
          type="button"
          className="btn"
          data-focus-key={SOURCE_KEY(source.id)}
          aria-pressed={source.id === chosen}
          aria-disabled={sending ? true : undefined}
          onClick={() => onPick(source.id)}
        >
          {source.id === chosen ? <TickIcon /> : null}
          {source.name}
          {sending ? <span className="visually-hidden">. Gesperrt. {BUSY_WHY}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function ChoicesSection({
  item,
  sources,
  open,
  onToggle,
  blockedReason,
  anyBusy,
  guard,
  onBlocked,
  onChoice,
  onFormChange,
  otherFormWhy,
}: ChoicesSectionProps) {
  const baseId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [rawForm, setRawForm] = useState<Form | null>(null);
  // Das Formular, sofort lesbar: Ein spätes Ergebnis prüft daran, ob es noch zu ihm gehört.
  const formRef = useRef<Form | null>(null);
  const put = (next: Form | null) => {
    formRef.current = next;
    setRawForm(next);
  };
  // Dieses Formular wartet auf seine Antwort (samt neuer Karte).
  const [awaiting, setAwaiting] = useState(false);
  // `guarded`: Der Wunsch kommt aus einer Antwort, nicht aus einem Tipp; er gilt nur, wenn der Fokus noch im Abschnitt
  // oder auf dem Dokument liegt.
  const pendingFocusRef = useRef<{ readonly key: string; readonly guarded: boolean } | null>(null);
  const focusSoon = (key: string) => {
    pendingFocusRef.current = { key, guarded: false };
  };
  const focusAfter = (key: string) => {
    pendingFocusRef.current = { key, guarded: true };
  };
  const groups = item.choice_groups;
  // Die Gruppen der zuletzt gezeichneten Karte; ein spätes Ergebnis ohne eigene Karte liest sie hier.
  const groupsRef = useRef(groups);
  useEffect(() => {
    groupsRef.current = groups;
  });
  // Ein Formular, dessen Ziel die Karte nicht mehr hat (von woanders entfernt, durch irgendein Neuladen), gälte sonst
  // unsichtbar weiter und sperrte alles. Es zählt als geschlossen, außer solange es auf seine eigene Antwort wartet.
  const form = rawForm !== null && (awaiting || targetExists(rawForm, groups)) ? rawForm : null;
  const vanished = rawForm !== null && form === null ? rawForm : null;
  // Während des Sendens bleiben Eingaben, Abbrechen und Quellwahl stehen: Das Ergebnis gilt für genau das Gesendete.
  const sending = awaiting || anyBusy;
  const locked = blockedReason ?? (anyBusy ? BUSY_WHY : null);
  const rowLocked = locked ?? (form === null ? otherFormWhy : CHOICE_FORM_WHY);
  const titleId = `${baseId}-title`;
  const hintId = `${baseId}-hint`;
  const fieldId = (key: string) => `${baseId}-${key}`;

  const formOpen = form !== null;
  useEffect(() => {
    onFormChange(formOpen);
  }, [formOpen, onFormChange]);

  // Ein Formular ohne Ziel schließt sich einmal sichtbar: Ansage und Fokus auf ein Ersatzziel. Nach einem eigenen
  // Entfernen mit unklarer Antwort heißt das: entfernt. Im Layout-Effekt, damit der Effekt darunter das Ziel schon kennt.
  const announcedRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (vanished === null || announcedRef.current === vanished.formId) return;
    announcedRef.current = vanished.formId;
    formRef.current = null;
    pendingFocusRef.current = { key: fallbackKey(vanished, groups), guarded: true };
    const removed =
      (vanished.kind === 'ask-group' || vanished.kind === 'ask-choice') && vanished.tried;
    onBlocked(
      removed
        ? `${vanished.name} entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.`
        : GONE_TEXT,
    );
  });

  // Ein Fokuswunsch gilt nur für das nächste Zeichnen, damit der Fokus nie später woandershin springt. Fehlt sein Ziel
  // (etwa weil die neue Karte nicht kam), geht er auf „Wahlgruppe anlegen“ statt ins Leere. Versetzt wird er nur, wenn
  // er in diesem Abschnitt lag (auch im verschwundenen Formular) oder auf dem Dokument: Ein Feld, das der Inhaber
  // inzwischen selbst angetippt hat, behält ihn.
  // Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen und verbrauchte das Ziel,
  // bevor es dasteht.
  useLayoutEffect(() => {
    const wish = pendingFocusRef.current;
    if (wish === null) return;
    pendingFocusRef.current = null;
    const active = document.activeElement;
    const ours =
      active === null || active === document.body || rootRef.current?.contains(active) === true;
    if (wish.guarded && !ours) return;
    const key = wish.key;
    const find = (k: string) =>
      rootRef.current?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(k)}"]`) ?? null;
    (find(key) ?? find(ADD_KEY))?.focus();
  });

  // Wohin der Fokus nach dem Schließen eines Formulars zurückgeht.
  const backKey = (f: Form): string => {
    switch (f.kind) {
      case 'new':
        return ADD_KEY;
      case 'copy':
        return sources.length > 0 ? COPY_KEY : ADD_KEY;
      case 'rename':
        return RENAME_KEY(f.groupId);
      case 'ask-group':
        return REMOVE_GROUP_KEY(f.groupId);
      case 'new-choice':
        return ADD_CHOICE_KEY(f.groupId);
      case 'edit-choice':
        return EDIT_KEY(f.choiceId);
      case 'ask-choice':
        return REMOVE_KEY(f.choiceId);
    }
  };

  const cancel = useInnerForm({
    open: formOpen,
    dirty: isChanged(form, sending),
    cancel: () => {
      if (form === null) return;
      if (sending) {
        onBlocked(BUSY_WHY);
        return;
      }
      put(null);
      focusSoon(backKey(form));
    },
  });

  // Ausgang einer Änderung. Gehört das Ergebnis nicht mehr zum offenen Formular (abgebrochen oder ein anderes), ändert
  // es hier nichts mehr. `ok` schließt das Formular; ebenso `not_found` und ein Ziel, das die neue Karte nicht mehr hat,
  // denn ein Formular ohne seine Zeile wäre unsichtbar. Sonst bleibt es mit der Meldung offen.
  const settle = <F extends Form>(
    sent: F,
    result: ChoiceResult | null,
    onOk: () => string,
    onFail: (text: string, status: string, current: F) => void,
  ) => {
    if (result === null || result.outcome.status === 'session_expired') return;
    const current = formRef.current;
    if (!sameForm(current, sent)) return;
    const { outcome } = result;
    const list = result.groups ?? groupsRef.current;
    if (outcome.status === 'ok') {
      put(null);
      focusAfter(onOk());
      return;
    }
    if (outcome.status === 'not_found' || !targetExists(sent, list)) {
      put(null);
      focusAfter(fallbackKey(sent, list));
      if (outcome.status !== 'not_found') onBlocked(GONE_TEXT);
      return;
    }
    onFail(choiceFailureText(outcome), outcome.status, current);
  };

  // Sendet und hält das Formular fest, bis die Antwort samt neuer Karte da ist.
  const send = async (change: ChoiceChange): Promise<ChoiceResult | null> => {
    setAwaiting(true);
    try {
      return await onChoice(change);
    } finally {
      setAwaiting(false);
    }
  };

  const saveNewGroup = async (f: Extract<Form, { kind: 'new' }>) => {
    const name = normalized(f.name);
    const rowErrors: Record<number, string> = {};
    const priceErrors = new Set<number>();
    const choices: { name: string; surcharge_cents: Cents }[] = [];
    f.rows.forEach((row, n) => {
      const rowName = normalized(row.name);
      if (rowName === '') {
        // Ein Aufpreis ohne Namen ist eine angefangene Zeile, keine leere: nicht still verwerfen.
        if (row.price.trim() !== '' && parseEuroInput(row.price) !== 0) rowErrors[n] = NAME_ERROR;
        return;
      }
      if (choices.some((c) => sameName(c.name, rowName))) {
        rowErrors[n] = `${rowName} steht schon darüber.`;
        return;
      }
      const cents = parseEuroInput(row.price);
      if (cents === null) priceErrors.add(n);
      else choices.push({ name: rowName, surcharge_cents: cents });
    });
    const twin = f.retry ? undefined : groups.find((g) => sameName(g.name, name));
    const nameError =
      name === ''
        ? NAME_ERROR
        : twin === undefined
          ? null
          : `${twin.name} gibt es bei diesem Gericht schon.`;
    const formError =
      choices.length === 0 && priceErrors.size === 0 && Object.keys(rowErrors).length === 0
        ? NO_CHOICE_ERROR
        : null;
    if (
      nameError !== null ||
      formError !== null ||
      priceErrors.size > 0 ||
      Object.keys(rowErrors).length > 0
    ) {
      put({ ...f, nameError, rowErrors, priceErrors, formError });
      const firstRow = f.rows.findIndex((_, n) => rowErrors[n] !== undefined || priceErrors.has(n));
      focusSoon(
        fieldId(
          nameError !== null
            ? NAME_KEY
            : formError !== null || firstRow < 0
              ? ROW_KEY(0)
              : rowErrors[firstRow] !== undefined
                ? ROW_KEY(firstRow)
                : ROW_PRICE_KEY(firstRow),
        ),
      );
      return;
    }
    const sent = {
      ...f,
      nameError: null,
      rowErrors: {},
      priceErrors: new Set<number>(),
      formError: null,
    };
    put(sent);
    const result = await send({
      kind: 'create-group',
      body: { name, choices, idempotency_key: f.key },
    });
    settle(
      sent,
      result,
      () => ADD_KEY,
      (text, status, base) => {
        if (status === 'name_taken') {
          put({
            ...base,
            retry: false,
            nameError: `${name} gibt es bei diesem Gericht schon.`,
          });
          focusAfter(fieldId(NAME_KEY));
          return;
        }
        put({
          ...base,
          key: nextKey(base.key, status),
          retry: status === 'unclear',
          formError: text,
        });
        focusAfter(fieldId(NAME_KEY));
      },
    );
  };

  const saveRename = async (f: Extract<Form, { kind: 'rename' }>) => {
    const name = normalized(f.name);
    const twin = groups.find((g) => g.id !== f.groupId && sameName(g.name, name));
    const nameError =
      name === ''
        ? NAME_ERROR
        : twin === undefined
          ? null
          : `${twin.name} gibt es bei diesem Gericht schon.`;
    if (nameError !== null) {
      put({ ...f, nameError, formError: null });
      focusSoon(fieldId(NAME_KEY));
      return;
    }
    if (name === f.was) {
      put(null);
      focusSoon(RENAME_KEY(f.groupId));
      return;
    }
    const sent = { ...f, nameError: null, formError: null };
    put(sent);
    const result = await send({ kind: 'rename-group', groupId: f.groupId, name });
    settle(
      sent,
      result,
      () => RENAME_KEY(f.groupId),
      (text, status, base) => {
        put(
          status === 'name_taken'
            ? { ...base, nameError: `${name} gibt es bei diesem Gericht schon.` }
            : { ...base, formError: text },
        );
        focusAfter(fieldId(NAME_KEY));
      },
    );
  };

  const saveChoice = async (f: Extract<Form, { kind: 'new-choice' | 'edit-choice' }>) => {
    const group = groups.find((g) => g.id === f.groupId);
    const name = normalized(f.name);
    const own = f.kind === 'edit-choice' ? f.choiceId : null;
    const twin =
      f.kind === 'new-choice' && f.retry
        ? undefined
        : group?.choices.find((c) => c.id !== own && sameName(c.name, name));
    const nameError =
      name === ''
        ? NAME_ERROR
        : twin === undefined
          ? null
          : `${twin.name} gibt es in ${group?.name ?? 'dieser Gruppe'} schon.`;
    const cents = parseEuroInput(f.price);
    const priceError = cents === null ? SURCHARGE_ERROR : null;
    if (nameError !== null || cents === null) {
      put({ ...f, nameError, priceError, formError: null });
      focusSoon(fieldId(nameError !== null ? NAME_KEY : PRICE_KEY));
      return;
    }
    const sent = { ...f, nameError: null, priceError: null, formError: null };
    put(sent);
    const onFail = (text: string, status: string, base: typeof sent) => {
      if (status === 'name_taken') {
        put({
          ...(base.kind === 'new-choice' ? { ...base, retry: false } : base),
          nameError: `${name} gibt es in ${group?.name ?? 'dieser Gruppe'} schon.`,
        });
        focusAfter(fieldId(NAME_KEY));
        return;
      }
      put(
        base.kind === 'new-choice'
          ? {
              ...base,
              key: nextKey(base.key, status),
              retry: status === 'unclear',
              formError: text,
            }
          : { ...base, formError: text },
      );
      focusAfter(fieldId(NAME_KEY));
    };
    if (f.kind === 'new-choice') {
      const result = await send({
        kind: 'create-choice',
        groupId: f.groupId,
        body: { name, surcharge_cents: cents, idempotency_key: f.key },
      });
      settle(sent, result, () => ADD_CHOICE_KEY(f.groupId), onFail);
      return;
    }
    const before = group?.choices.find((c) => c.id === f.choiceId);
    const body: UpdateMenuChoiceBody = {
      ...(before !== undefined && before.name === name ? {} : { name }),
      ...(before !== undefined && before.surcharge_cents === cents
        ? {}
        : { surcharge_cents: cents }),
    };
    if (body.name === undefined && body.surcharge_cents === undefined) {
      put(null);
      focusSoon(EDIT_KEY(f.choiceId));
      return;
    }
    const result = await send({ kind: 'update-choice', choiceId: f.choiceId, name, body });
    settle(sent, result, () => EDIT_KEY(f.choiceId), onFail);
  };

  const remove = async (f: Extract<Form, { kind: 'ask-group' | 'ask-choice' }>) => {
    const result =
      f.kind === 'ask-group'
        ? await send({ kind: 'remove-group', groupId: f.groupId, name: f.name, retry: f.tried })
        : await send({
            kind: 'remove-choice',
            choiceId: f.choiceId,
            name: f.name,
            retry: f.tried,
          });
    settle(
      f,
      result,
      () => (f.kind === 'ask-group' ? ADD_KEY : ADD_CHOICE_KEY(f.groupId)),
      (text, status, base) => put({ ...base, tried: status === 'unclear', error: text }),
    );
  };

  const copy = async (f: Extract<Form, { kind: 'copy' }>) => {
    const from = sources.find((s) => s.id === f.from);
    if (from === undefined) {
      onBlocked(PICK_FIRST);
      return;
    }
    if (!f.retry) {
      const twin = from.groups.find((g) => groups.some((own) => sameName(own.name, g.name)));
      if (twin !== undefined) {
        put({
          ...f,
          error: `${twin.name} gibt es bei diesem Gericht schon. Erst hier umbenennen oder entfernen, dann übernehmen.`,
        });
        return;
      }
      if (groups.length + from.groups.length > MAX_CHOICE_GROUPS) {
        put({ ...f, error: GROUPS_FULL });
        return;
      }
    }
    const sent = { ...f, error: null };
    put(sent);
    const result = await send({ kind: 'copy', from, key: f.key });
    settle(
      sent,
      result,
      () => ADD_KEY,
      (text, status, base) =>
        put({
          ...base,
          key: nextKey(base.key, status),
          retry: status === 'unclear',
          error:
            status === 'name_taken'
              ? 'Ein Name dieser Wahlgruppen gibt es bei diesem Gericht schon. Erst hier umbenennen oder entfernen, dann übernehmen.'
              : text,
        }),
    );
  };

  const press = (run: () => Promise<void>) => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    void run();
  };

  const saveForm = () => {
    if (form === null) return;
    switch (form.kind) {
      case 'new':
        press(() => saveNewGroup(form));
        return;
      case 'rename':
        press(() => saveRename(form));
        return;
      case 'new-choice':
      case 'edit-choice':
        press(() => saveChoice(form));
        return;
      case 'ask-group':
      case 'ask-choice':
        press(() => remove(form));
        return;
      case 'copy':
        press(() => copy(form));
        return;
    }
  };

  // Enter in einem Feld speichert dieses Formular, nicht das ganze Blatt.
  const onEnter = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    saveForm();
  };

  const acts = (save: string, describedBy?: string) => (
    <div className="ingform__acts">
      <ActButton
        label={save}
        kind="primary"
        why={locked}
        focusKey={SAVE_KEY}
        counts={guard.counts}
        onBlocked={onBlocked}
        onPress={saveForm}
        {...(describedBy === undefined ? {} : { describedBy })}
      />
      <ActButton
        label="Abbrechen"
        why={sending ? BUSY_WHY : null}
        focusKey={CANCEL_KEY}
        counts={guard.counts}
        onBlocked={onBlocked}
        onPress={cancel}
      />
    </div>
  );

  const formError = (text: string | null) =>
    text === null ? null : (
      <p className="blocked" role="alert">
        {text}
      </p>
    );

  const askForm = (f: Extract<Form, { kind: 'ask-group' | 'ask-choice' }>) => (
    <div className="ingform" role="group" aria-labelledby={titleId} aria-describedby={hintId}>
      <p className="form__title" id={titleId}>
        {f.name} entfernen?
      </p>
      <p className="panel__hint" id={hintId}>
        {f.kind === 'ask-group'
          ? 'Die Annahme fragt dann nicht mehr danach.'
          : 'Die Annahme bietet die Option dann nicht mehr an.'}{' '}
        Aufgenommene Bestellungen ändern sich nicht.
      </p>
      {formError(f.error)}
      {acts('Entfernen', hintId)}
    </div>
  );

  const renameForm = (f: Extract<Form, { kind: 'rename' }>) => (
    <div className="ingform" role="group" aria-labelledby={titleId}>
      <h3 className="form__title" id={titleId}>
        {f.was} umbenennen
      </h3>
      <Field
        id={fieldId(NAME_KEY)}
        label="Name der Wahlgruppe"
        value={f.name}
        error={f.nameError}
        onChange={(text) => put({ ...f, name: text, nameError: null, formError: null })}
        onEnter={onEnter}
        readOnly={sending}
      />
      {formError(f.formError)}
      {acts('Speichern')}
    </div>
  );

  const choiceForm = (
    f: Extract<Form, { kind: 'new-choice' | 'edit-choice' }>,
    groupName: string,
  ) => (
    <div className="ingform" role="group" aria-labelledby={titleId}>
      <h3 className="form__title" id={titleId}>
        {f.kind === 'new-choice' ? `Neue Option in ${groupName}` : `${f.was} ändern`}
      </h3>
      <div className="sheet__row">
        <Field
          id={fieldId(NAME_KEY)}
          label="Name"
          value={f.name}
          error={f.nameError}
          onChange={(text) => put({ ...f, name: text, nameError: null, formError: null })}
          onEnter={onEnter}
          readOnly={sending}
        />
        <Field
          id={fieldId(PRICE_KEY)}
          label="Aufpreis in €"
          value={f.price}
          error={f.priceError}
          decimal
          onChange={(text) => put({ ...f, price: text, priceError: null, formError: null })}
          onEnter={onEnter}
          readOnly={sending}
        />
      </div>
      {formError(f.formError)}
      {acts('Option speichern')}
    </div>
  );

  const newGroupFormView = (f: Extract<Form, { kind: 'new' }>) => (
    <div className="ingform" role="group" aria-labelledby={titleId}>
      <h3 className="form__title" id={titleId}>
        Neue Wahlgruppe
      </h3>
      <Field
        id={fieldId(NAME_KEY)}
        label="Name der Wahlgruppe"
        hint="Zum Beispiel Nudelsorte"
        value={f.name}
        error={f.nameError}
        onChange={(text) => put({ ...f, name: text, nameError: null, formError: null })}
        onEnter={onEnter}
        readOnly={sending}
      />
      {f.rows.map((row, n) => {
        const setRow = (next: Partial<Row>) => {
          const priceErrors = new Set(f.priceErrors);
          if (next.price !== undefined) priceErrors.delete(n);
          const rowErrors = { ...f.rowErrors };
          if (next.name !== undefined) delete rowErrors[n];
          put({
            ...f,
            rows: f.rows.map((r, m) => (m === n ? { ...r, ...next } : r)),
            priceErrors,
            rowErrors,
            formError: null,
          });
        };
        return (
          <div className="sheet__row" key={n}>
            <Field
              id={fieldId(ROW_KEY(n))}
              label={`Option ${n + 1}`}
              value={row.name}
              error={f.rowErrors[n] ?? null}
              onChange={(text) => setRow({ name: text })}
              onEnter={onEnter}
              readOnly={sending}
            />
            <Field
              id={fieldId(ROW_PRICE_KEY(n))}
              label={
                <>
                  Aufpreis in €<span className="visually-hidden">: Option {n + 1}</span>
                </>
              }
              value={row.price}
              error={f.priceErrors.has(n) ? SURCHARGE_ERROR : null}
              decimal
              onChange={(text) => setRow({ price: text })}
              onEnter={onEnter}
              readOnly={sending}
            />
          </div>
        );
      })}
      {formError(f.formError)}
      <div>
        <ActButton
          label="Weitere Option"
          icon={<PlusIcon />}
          why={locked ?? (f.rows.length >= MAX_CHOICES_PER_GROUP ? CHOICES_FULL : null)}
          focusKey="choice-more-rows"
          counts={guard.counts}
          onBlocked={onBlocked}
          onPress={() => {
            put({ ...f, rows: [...f.rows, emptyRow()] });
            focusSoon(fieldId(ROW_KEY(f.rows.length)));
          }}
        />
      </div>
      {acts('Gruppe speichern')}
    </div>
  );

  const copyForm = (f: Extract<Form, { kind: 'copy' }>) => {
    const from = sources.find((s) => s.id === f.from);
    return (
      <div className="ingform" role="group" aria-labelledby={titleId}>
        <h3 className="form__title" id={titleId}>
          Wahlgruppen übernehmen von
        </h3>
        <SourceChips
          sources={sources}
          chosen={f.from}
          sending={sending}
          onPick={(id) => {
            if (sending) onBlocked(BUSY_WHY);
            else if (id !== f.from) {
              put({ ...f, from: id, key: crypto.randomUUID(), retry: false, error: null });
            }
          }}
        />
        {from === undefined ? null : (
          <>
            <ul className="consequences">
              {from.groups.map((g) => (
                <li key={g.id}>
                  {g.name}: {g.choices.map((c) => c.name).join(', ')}
                </li>
              ))}
            </ul>
            <p className="panel__hint">Eine Kopie: Spätere Änderungen dort ändern hier nichts.</p>
          </>
        )}
        {formError(f.error)}
        <div className="ingform__acts">
          <ActButton
            label="Übernehmen"
            kind="primary"
            why={locked ?? (from === undefined ? PICK_FIRST : null)}
            focusKey={SAVE_KEY}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={saveForm}
          />
          <ActButton
            label="Abbrechen"
            why={sending ? BUSY_WHY : null}
            focusKey={CANCEL_KEY}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={cancel}
          />
        </div>
      </div>
    );
  };

  const groupView = (group: OrderingMenuChoiceGroup) => {
    if (
      form !== null &&
      (form.kind === 'rename' || form.kind === 'ask-group') &&
      form.groupId === group.id
    ) {
      if (form.kind === 'rename')
        return (
          <div className="sheet__group" key={group.id}>
            {renameForm(form)}
          </div>
        );
      if (form.kind === 'ask-group')
        return (
          <div className="sheet__group" key={group.id}>
            {askForm(form)}
          </div>
        );
    }
    const headingId = `${baseId}-g-${group.id}`;
    const last = group.choices.length <= 1;
    const full = group.choices.length >= MAX_CHOICES_PER_GROUP ? CHOICES_FULL : null;
    return (
      <div className="sheet__group" role="group" aria-labelledby={headingId} key={group.id}>
        <div className="extra__head">
          <h3 id={headingId}>{group.name}</h3>
          <div className="setrow__acts">
            <ActButton
              label="Umbenennen"
              srLabel={group.name}
              why={rowLocked}
              focusKey={RENAME_KEY(group.id)}
              counts={guard.counts}
              onBlocked={onBlocked}
              onPress={() => {
                put(
                  opened({
                    kind: 'rename',
                    groupId: group.id,
                    was: group.name,
                    name: group.name,
                    nameError: null,
                    formError: null,
                  }),
                );
                focusSoon(fieldId(NAME_KEY));
              }}
            />
            <ActButton
              label="Entfernen"
              srLabel={group.name}
              why={rowLocked}
              focusKey={REMOVE_GROUP_KEY(group.id)}
              counts={guard.counts}
              onBlocked={onBlocked}
              onPress={() => {
                put(
                  opened({
                    kind: 'ask-group',
                    groupId: group.id,
                    name: group.name,
                    tried: false,
                    error: null,
                  }),
                );
                focusSoon(CANCEL_KEY);
              }}
            />
          </div>
        </div>
        <ul className="ings__list">
          {group.choices.map((choice) => {
            if (
              form !== null &&
              (form.kind === 'edit-choice' || form.kind === 'ask-choice') &&
              form.choiceId === choice.id
            ) {
              if (form.kind === 'edit-choice')
                return <li key={choice.id}>{choiceForm(form, group.name)}</li>;
              if (form.kind === 'ask-choice') return <li key={choice.id}>{askForm(form)}</li>;
            }
            return (
              <li className="setrow choicerow" key={choice.id}>
                <div className="setrow__main">
                  <b>{choice.name}</b>
                  <span>{surchargeText(choice.surcharge_cents)}</span>
                </div>
                <div className="setrow__acts">
                  <ActButton
                    label="Ändern"
                    srLabel={choice.name}
                    why={rowLocked}
                    focusKey={EDIT_KEY(choice.id)}
                    counts={guard.counts}
                    onBlocked={onBlocked}
                    onPress={() => {
                      put(
                        opened({
                          kind: 'edit-choice',
                          groupId: group.id,
                          choiceId: choice.id,
                          was: choice.name,
                          name: choice.name,
                          price: euroInputText(choice.surcharge_cents),
                          nameError: null,
                          priceError: null,
                          formError: null,
                        }),
                      );
                      focusSoon(fieldId(NAME_KEY));
                    }}
                  />
                  <ActButton
                    label="Entfernen"
                    srLabel={choice.name}
                    why={rowLocked ?? (last ? LAST_CHOICE_WHY : null)}
                    focusKey={REMOVE_KEY(choice.id)}
                    counts={guard.counts}
                    onBlocked={onBlocked}
                    onPress={() => {
                      put(
                        opened({
                          kind: 'ask-choice',
                          groupId: group.id,
                          choiceId: choice.id,
                          name: choice.name,
                          tried: false,
                          error: null,
                        }),
                      );
                      focusSoon(CANCEL_KEY);
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
        {form?.kind === 'new-choice' && form.groupId === group.id ? (
          choiceForm(form, group.name)
        ) : (
          <ActButton
            label="Option anlegen"
            srLabel={group.name}
            icon={<PlusIcon />}
            why={rowLocked ?? full}
            focusKey={ADD_CHOICE_KEY(group.id)}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              put(
                opened({
                  kind: 'new-choice',
                  groupId: group.id,
                  key: crypto.randomUUID(),
                  retry: false,
                  name: '',
                  price: euroInputText(0),
                  nameError: null,
                  priceError: null,
                  formError: null,
                }),
              );
              focusSoon(fieldId(NAME_KEY));
            }}
          />
        )}
      </div>
    );
  };

  const groupsFull = groups.length >= MAX_CHOICE_GROUPS ? GROUPS_FULL : null;
  const bottomForm =
    form?.kind === 'new' ? newGroupFormView(form) : form?.kind === 'copy' ? copyForm(form) : null;

  return (
    <details className="more" open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
      <summary
        onClick={(event) => {
          // Ein offenes Formular bleibt sichtbar: zuklappen erst nach Speichern oder Abbrechen.
          if (form === null) return;
          event.preventDefault();
          onBlocked(CHOICE_FORM_WHY);
        }}
      >
        <DisclosureIcon />
        Pflicht-Auswahl ({groups.length})
      </summary>
      <div className="more__body ings" ref={rootRef}>
        <p className="panel__hint">
          Die Annahme muss je Gruppe genau eine Option wählen. Der Aufpreis gilt pauschal, in jeder
          Größe.
        </p>
        {groups.length === 0 ? (
          <p className="panel__hint">Noch keine Wahlgruppe. Die Annahme wählt dann nichts aus.</p>
        ) : null}
        {groups.map(groupView)}
        {bottomForm}
        {bottomForm !== null ? null : (
          <div className="ingform__acts">
            <ActButton
              label="Wahlgruppe anlegen"
              icon={<PlusIcon />}
              why={rowLocked ?? groupsFull}
              focusKey={ADD_KEY}
              counts={guard.counts}
              onBlocked={onBlocked}
              onPress={() => {
                put(newGroupForm());
                focusSoon(fieldId(NAME_KEY));
              }}
            />
            {sources.length === 0 ? null : (
              <ActButton
                label="Übernehmen von …"
                why={rowLocked ?? groupsFull}
                focusKey={COPY_KEY}
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => {
                  const first = sources[0];
                  put(
                    opened({
                      kind: 'copy',
                      from: null,
                      key: crypto.randomUUID(),
                      retry: false,
                      error: null,
                    }),
                  );
                  if (first !== undefined) focusSoon(SOURCE_KEY(first.id));
                }}
              />
            )}
          </div>
        )}
      </div>
    </details>
  );
}
