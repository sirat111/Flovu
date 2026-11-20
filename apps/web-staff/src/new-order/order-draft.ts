import {
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_FLOOR_LENGTH,
  MAX_HOUSE_NUMBER_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_QUANTITY,
  MAX_POSITION_REMOVALS,
  MAX_STREET_LENGTH,
  ComboChoiceErrorSchema,
  type Cents,
  type ComboChoice,
  type ComboSuggestion,
  type CreateOrderBody,
  type OrderingMenuChoiceGroup,
  type DeliveryPlace,
  type OrderQuoteDraft,
  type OrderType,
  type RememberCustomerAnswer,
  type RememberedCustomer,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, CreateRejectionCode } from '../api/new-order';

// Entwurf einer Bestellung von Hand, bevor sie angelegt wird: Bestellart und Positionen (Artikel, Größe,
// Menge, Extras, Weggelassenes, Positionsnotiz). Bewusst ohne Preise und Summen — die rechnet nur der Server (Regel 5). Jede Eingabe ist ein
// eigener Entwurf mit eigener ID, damit mehrere Eingaben nebeneinander offen sein können. Alle
// Funktionen sind rein: jede Änderung gibt einen neuen Entwurf zurück. Die Vorschau gilt nach dem Inhalt
// des Zettels (Bestellart und Positionen, `quoteDraftOf`), nicht nach dem Objekt: Kundenangaben und der
// Stand des Anlegens ändern keinen Betrag. Erwartbares (Grenze erreicht, Zeile unbekannt) ist ein
// typisiertes Ergebnis, nichts wird geworfen.

export interface DraftLine {
  // Nur innerhalb des Entwurfs eindeutig; geht nie an den Server.
  readonly lineId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly quantity: number;
  // Pflicht-Auswahl (ADR 0055): je Wahlgruppe des Gerichts höchstens eine Option, in der Reihenfolge der Karte. Fehlt
  // eine, ist die Position offen; anlegen geht dann nicht.
  readonly choiceIds: readonly string[];
  // Beim Ändern: eingefrorene Wahl je Gruppenname, die es auf der Karte nicht mehr gibt („vorher: Penne“). Hängt an der
  // Position und den Stücken daraus, nie an neuen Stücken oder Positionen.
  readonly formerChoiceNames?: Readonly<Record<string, string>>;
  // Gewählte Extras (nur die Auswahl, nie ein Aufpreis — den rechnet der Server je Größe).
  readonly optionIds: readonly string[];
  // „Ohne“: nur die Auswahl, nie ein Ausgleich — den rechnet der Server (ADR 0049).
  readonly removedIngredientIds: readonly string[];
  // Positionsnotiz so, wie sie getippt ist; abgeschnitten wird erst im Body.
  readonly note: string;
  // Beim Ändern: Die Zeile stammt aus dieser gespeicherten Kombi-Gruppe (ADR 0065, Nachtrag 2026-11-19), auch wenn die
  // Kombi inzwischen aufgelöst ist; Stücke daraus erben es. Solche Stücke werden nie mit anderen Zeilen gebündelt, sonst
  // erbte eines den eingefrorenen Preis einer gleichen übernommenen Position oder nähme ihr den ihren. Geht nie hinaus.
  readonly comboGroupNo?: number;
}

// Ausdrücklich gewählte Kombi (ADR 0065 Punkt 6, Nachtrag 2026-11-19): nur das Angebot und die gebundenen Zeilen,
// nie ein Betrag. Die Wahl hängt an Zeilen, nicht an Stellen: Die Stellen der Positionen entstehen erst für Vorschau
// und Body aus genau dem Stand, der hinausgeht, und folgen so jedem Aufrücken. Jede gebundene Zeile hat Menge 1 und
// gehört zu genau einer Kombi; dieselbe Kombi darf mehrmals auf getrennten Zeilen stehen. `comboId` ist nur im
// Entwurf eindeutig und geht nie an den Server.
export interface DraftCombo {
  readonly comboId: string;
  readonly offerId: string;
  // Name des Vorschlags beim Wählen, nur zum Anzeigen, solange der Server die Gruppe nicht nennt (etwa bei einer
  // abgelehnten Wahl); geht nie hinaus.
  readonly name?: string;
  // Die gebundenen Zeilen. Ihre Reihenfolge hat keine Bedeutung: Die Stellen entstehen beim Senden aufsteigend.
  readonly lineIds: readonly string[];
  // Beim Ändern: die gespeicherte Gruppe der Bestellung (ihre Nummer in der Fassung), aus der die Kombi stammt. Sie
  // geht als Verweise auf ihre Positionen hinaus, nie als neue Wahl in `combos` (ADR 0065, Nachtrag 2026-11-19).
  readonly carriedGroupNo?: number;
}

// Warum eine Wahl weggefallen ist: Eine gebundene Zeile ist weg, oder ihre Menge hat sich geändert (jeder Bestandteil
// ist genau ein Stück). Beim Ändern dazu: Eine Position einer übernommenen Gruppe wurde geändert, oder die Annahme hat
// die Kombi gelöst; der Hinweis bleibt dann stehen, weil die Preise nicht mehr wie bestellt gelten. `gone`: Eine
// Position der Gruppe steht nicht mehr auf der Karte, die Gruppe geht darum nicht mit.
export type ComboDropReason = 'line_removed' | 'quantity_changed' | 'changed' | 'released' | 'gone';

export interface DroppedCombo {
  readonly offerId: string;
  readonly reason: ComboDropReason;
  readonly name?: string;
}

// Kundenangaben so, wie sie getippt sind; abgeschnitten und weggelassen wird erst im Body.
export interface DraftCustomer {
  readonly name: string;
  readonly phone: string;
  readonly note: string;
}

export type CustomerField = keyof DraftCustomer;

export const CUSTOMER_FIELD_LIMIT: Readonly<Record<CustomerField, number>> = {
  name: MAX_CONTACT_NAME_LENGTH,
  phone: MAX_CONTACT_PHONE_LENGTH,
  note: MAX_NOTE_LENGTH,
};

// Die gewählte Lieferzone im Entwurf (ADR 0053): die Zone aus der Auswahl und der Ortsteil, den die Bestellung mit der
// PLZ der Zone schickt — bei einer Zone der Auswahl ihr Name. Nur beim Ändern einer alten Bestellung, deren Adresse
// in keiner Zone der Auswahl steht, bleibt der gespeicherte Ortsteil (auch keiner). Eine Zonen-ID geht nie hinaus;
// welche Zone gilt, bestimmt der Server.
export type DraftPlace = DeliveryPlace & { readonly district: string | null };

export function draftPlaceOf(place: DeliveryPlace): DraftPlace {
  return { ...place, district: place.name };
}

// Lieferadresse so, wie sie getippt ist, mit der gewählten Zone (`null`: keine gewählt). Für Zone und Beträge zählen
// nur PLZ und Ortsteil; Straße, Hausnummer und Stockwerk ändern keinen Betrag. Abgeschnitten und weggelassen wird
// erst im Body.
export interface DraftAddress {
  readonly street: string;
  readonly houseNumber: string;
  readonly floor: string;
  readonly place: DraftPlace | null;
}

export type AddressField = 'street' | 'houseNumber' | 'floor';

// Ein Feld der Lieferadresse, an dem eine Meldung stehen kann (dazu der Ort).
export type AddressErrorField = AddressField | 'place';

export const ADDRESS_FIELD_LIMIT: Readonly<Record<AddressField, number>> = {
  street: MAX_STREET_LENGTH,
  houseNumber: MAX_HOUSE_NUMBER_LENGTH,
  floor: MAX_FLOOR_LENGTH,
};

// Zeit, so wie die Annahme sie gewählt hat (FA-05 Schritt 5 und 1c), nie eine Rechnung. `when`: `null`, solange
// nichts gewählt ist; dann entscheidet die Seite (geschlossen: Vorbestellung). `minutes`: die eigene Wahl aus dem
// Raster; ohne sie gilt der Wert, den der Server vorauswählt. So bleibt eine frühere Umstellung nicht hängen. Datum
// und Uhrzeit stehen, wie die Felder sie liefern; `''` heißt leer. Das Datum ist der Kalendertag des Restaurants.
export type DraftWhen = 'minutes' | 'preorder';

export interface DraftTime {
  readonly when: DraftWhen | null;
  readonly minutes: number | null;
  readonly date: string;
  readonly clock: string;
}

export type PreorderField = 'date' | 'clock';

export interface CreatedOrder {
  readonly orderId: string;
  readonly orderNumber: string;
}

// Letzte sichere Ablehnung: nur Code und Feldpfade, nie Werte.
export interface DraftRejection {
  readonly error: CreateRejectionCode;
  readonly paths: readonly string[];
  readonly formatPaths?: readonly string[];
}

// Warum ein abgeschickter Entwurf gesperrt bleibt:
//  - `unclear`: keine sichere Antwort — ob die Bestellung entstand, ist offen.
//  - `replay_rejected`: nach einem unklaren Ausgang lehnt der Server die Wiederholung ab. Das ist keine
//    sichere Ablehnung: die erste Anfrage kann angelegt haben oder noch laufen.
//  - `session_expired`: 401 ohne vorherigen unklaren Ausgang — sicher nicht angelegt; derselbe Body geht
//    nach der neuen Anmeldung noch einmal hinaus.
//  - `rejected`: sicher abgelehnt, aber über den Tageswechsel mitgenommen — eine Bestellung vom Vortag
//    wird nicht mehr geändert oder gesendet, nur noch verworfen.
export type LockReason = 'unclear' | 'replay_rejected' | 'session_expired' | 'rejected';

// Offen, ob die Bestellung entstand (im Gegensatz zu „sicher nicht angelegt“).
export function isUnclearLock(reason: LockReason): boolean {
  return reason === 'unclear' || reason === 'replay_rejected';
}

// Stand des Anlegens; lebt im Entwurf, damit er das Aushängen der Seite und eine neue Anmeldung
// übersteht. `attempt` zählt die Schlüssel des Entwurfs: nur eine sichere Ablehnung gibt einen
// neuen. `sending` und `locked` tragen den abgeschickten Body: der Server prüft beim Replay den
// Body nicht, deshalb geht genau dieser Body noch einmal hinaus und nichts am Entwurf ist änderbar.
// `previous`: der Sperrgrund vor dieser Wiederholung (`null` beim ersten Senden). `submittedTotal`:
// zahlbarer Betrag der Vorschau beim Absenden, für den Abgleich in der Bestätigung. `sends`: wie oft
// dieser Body hinausging (je Versuch), damit ein erneuter unklarer Ausgang als neuer Stand erkennbar ist.
// Nach dem Anlegen bleiben nur ID, Nummer und diese Summe und die letzten drei Ziffern der
// Rufnummer (für Kopf und Ansage) — Kundenangaben und Body werden verworfen.
export type DraftSubmission =
  | {
      readonly kind: 'editing';
      readonly attempt: number;
      readonly rejection: DraftRejection | null;
    }
  | {
      readonly kind: 'sending';
      readonly attempt: number;
      readonly sends: number;
      readonly body: CreateOrderBody;
      readonly submittedTotal: Cents | null;
      readonly previous: LockReason | null;
    }
  | {
      readonly kind: 'locked';
      readonly attempt: number;
      readonly sends: number;
      readonly body: CreateOrderBody;
      readonly submittedTotal: Cents | null;
      readonly reason: LockReason;
    }
  | {
      readonly kind: 'created';
      readonly order: CreatedOrder;
      readonly submittedTotal: Cents | null;
      // Letzte drei Ziffern der gesendeten Rufnummer, nie mehr; `null` ohne Rufnummer.
      readonly phoneTail: string | null;
    };

// Antwort auf „Adresse merken?“ (ADR 0066), so wie die Annahme sie gegeben hat; „nicht gefragt“ ist keine Wahl,
// sondern das Fehlen einer Antwort.
export type RememberChoice = Exclude<RememberCustomerAnswer, 'not_asked'>;

// Schritt der Eingabe wie im Prototyp: „Artikel“ (Karte und Zettel) oder „Kunde“ (Name, Zahlung, Notiz,
// Anlegen). Die Rufnummer steht im Zettel und gehört zu keinem Schritt.
export type DraftStep = 'items' | 'customer';

export interface OrderDraft {
  readonly id: string;
  readonly orderType: OrderType;
  readonly step: DraftStep;
  readonly lines: readonly DraftLine[];
  readonly nextLineNo: number;
  readonly customer: DraftCustomer;
  readonly address: DraftAddress;
  readonly submission: DraftSubmission;
  // Geschäftstag, von dem ein gesperrter oder sendender Entwurf über einen Tageswechsel mitgenommen wurde;
  // `null` für einen Entwurf von heute.
  readonly carriedFrom: string | null;
  // Gesamtpreis von Hand (ADR 0048), nur der getippte Betrag; ob er gilt und was berechnet ist, sagt der
  // Server. Bleibt bei Änderungen am Zettel stehen. `null`: nicht gesetzt.
  readonly manualTotalCents: Cents | null;
  readonly time: DraftTime;
  // Antwort auf „Adresse merken?“; `null`: nicht gefragt. Bleibt beim Wechsel der Bestellart stehen, geht aber nur
  // mit, solange die Frage dasteht (`rememberAsked`).
  readonly remember: RememberChoice | null;
  // Ein gemerkter Kunde ist übernommen; gilt, bis sich die Rufnummer ändert. Nur ein Merker, keine Kennung und
  // keine Angabe aus dem Eintrag.
  readonly knownCustomer: boolean;
  // Gewählte Kombis in der Reihenfolge der Wahl; der Server nummeriert seine Gruppen ebenso.
  readonly combos: readonly DraftCombo[];
  readonly nextComboNo: number;
  // Die zuletzt ohne „Kombi lösen“ weggefallene Wahl, für einen Hinweis; die nächste Wahl oder ein Lösen nimmt ihn
  // zurück. `null`: keine.
  readonly droppedCombo: DroppedCombo | null;
}

export type DraftEditFailure =
  | 'position_limit'
  | 'quantity_limit'
  | 'option_limit'
  | 'removal_limit'
  | 'unknown_line'
  | 'field_limit'
  | 'locked';

export type DraftEdit =
  | { readonly ok: true; readonly draft: OrderDraft }
  | { readonly ok: false; readonly reason: DraftEditFailure };

const EMPTY_CUSTOMER: DraftCustomer = { name: '', phone: '', note: '' };
const EMPTY_ADDRESS: DraftAddress = { street: '', houseNumber: '', floor: '', place: null };
const EMPTY_TIME: DraftTime = { when: null, minutes: null, date: '', clock: '' };

export function createDraft(id: string, orderType: OrderType): OrderDraft {
  return {
    id,
    orderType,
    step: 'items',
    lines: [],
    nextLineNo: 1,
    customer: EMPTY_CUSTOMER,
    address: EMPTY_ADDRESS,
    submission: { kind: 'editing', attempt: 1, rejection: null },
    carriedFrom: null,
    manualTotalCents: null,
    time: EMPTY_TIME,
    remember: null,
    knownCustomer: false,
    combos: [],
    nextComboNo: 1,
    droppedCombo: null,
  };
}

// Abgeschickt (läuft, Ausgang offen) oder angelegt: dann ist nichts am Entwurf änderbar.
export function isLocked(draft: OrderDraft): boolean {
  return draft.submission.kind !== 'editing';
}

const LOCKED: { readonly ok: false; readonly reason: DraftEditFailure } = {
  ok: false,
  reason: 'locked',
};

// Geänderte Zeilen; eine Ablehnung, die diese Position betraf, ist damit erledigt (`index`: ihre Stelle,
// `removed`: die Zeile ist weg und die folgenden rücken auf).
function withLines(
  draft: OrderDraft,
  lines: readonly DraftLine[],
  index: number,
  removed: boolean,
): DraftEdit {
  const { submission } = draft;
  if (submission.kind !== 'editing') return { ok: true, draft: { ...draft, lines } };
  const rejection = withoutLine(submission.rejection, index, removed);
  return { ok: true, draft: { ...draft, lines, submission: { ...submission, rejection } } };
}

const LINE_PATH = /^items\.(\d+)(\..*)?$/;

// Wie `withoutField` für Positionen: der Pfad der geänderten Position fällt weg, bei einer entfernten
// rücken die Pfade dahinter auf. Eine Ablehnung einer Position ohne Stelle (Artikel aus, unbekannt, ohne
// Preis) ist mit jeder Änderung einer Position erledigt — welche gemeint war, sagt erst die Vorschau.
// Ebenso „unter dem Mindestbestellwert“: ob er jetzt erreicht ist, sagt die Vorschau.
function withoutLine(
  rejection: DraftRejection | null,
  index: number,
  removed: boolean,
): DraftRejection | null {
  if (rejection === null) return null;
  const { error } = rejection;
  if (isLineError(error) || error === 'below_minimum_order') {
    return null;
  }
  return remapPaths(rejection, (path) => {
    const match = LINE_PATH.exec(path);
    if (match === null) return path;
    const at = Number(match[1]);
    if (at === index) return null;
    return removed && at > index ? `items.${at - 1}${match[2] ?? ''}` : path;
  });
}

// Bildet die beanstandeten Pfade ab (null = erledigt). Die Zeichen-Pfade folgen derselben Abbildung, damit
// eine Meldung nie an einer anderen Stelle stehen bleibt als ihr Pfad. Ohne Änderung bleibt das Objekt gleich.
function remapPaths(
  rejection: DraftRejection,
  map: (path: string) => string | null,
): DraftRejection | null {
  const mapAll = (list: readonly string[]): string[] =>
    list.flatMap((path) => {
      const next = map(path);
      return next === null ? [] : [next];
    });
  const paths = mapAll(rejection.paths);
  const formatPaths = rejection.formatPaths === undefined ? [] : mapAll(rejection.formatPaths);
  const unchanged = (before: readonly string[], after: readonly string[]): boolean =>
    before.length === after.length && after.every((p, i) => p === before[i]);
  if (unchanged(rejection.paths, paths) && unchanged(rejection.formatPaths ?? [], formatPaths)) {
    return rejection;
  }
  if (paths.length === 0) return null;
  return formatPaths.length === 0
    ? { error: rejection.error, paths }
    : { error: rejection.error, paths, formatPaths };
}

function isPlain(line: DraftLine): boolean {
  return (
    line.choiceIds.length === 0 &&
    line.optionIds.length === 0 &&
    line.removedIngredientIds.length === 0 &&
    line.note.trim() === ''
  );
}

// Die erste Wahlgruppe des Gerichts ohne Wahl in dieser Position; `null`: Die Position ist bestimmt (ADR 0055).
export function missingChoiceGroup(
  line: DraftLine,
  groups: readonly OrderingMenuChoiceGroup[],
): OrderingMenuChoiceGroup | null {
  return (
    groups.find((group) => !group.choices.some((choice) => line.choiceIds.includes(choice.id))) ??
    null
  );
}

// Gleicher Artikel in gleicher Größe ohne Extras, Weggelassenes und Notiz erhöht die Menge statt einer neuen
// Zeile (wie im Prototyp); eine Zeile mit einem davon bleibt, wie sie ist, ebenso eine Zeile in einer Kombi (sie hat
// immer Menge 1). `needsChoice`: Das Gericht hat eine Pflicht-Auswahl; dann entsteht immer eine neue Zeile, deren
// Wahl im Blatt getroffen wird (ADR 0055).
export function addItem(
  draft: OrderDraft,
  itemId: string,
  variantId: string,
  needsChoice = false,
): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const same = needsChoice
    ? undefined
    : draft.lines.find(
        (line) =>
          line.itemId === itemId &&
          line.variantId === variantId &&
          isPlain(line) &&
          comboOfLine(draft, line.lineId) === null,
      );
  if (same !== undefined) return changeQuantity(draft, same.lineId, 1);
  if (draft.lines.length >= MAX_ORDER_POSITIONS) return { ok: false, reason: 'position_limit' };
  const line: DraftLine = {
    lineId: `p${draft.nextLineNo}`,
    itemId,
    variantId,
    quantity: 1,
    choiceIds: [],
    optionIds: [],
    removedIngredientIds: [],
    note: '',
  };
  const next = { ...draft, lines: [...draft.lines, line], nextLineNo: draft.nextLineNo + 1 };
  const { submission } = next;
  if (submission.kind !== 'editing' || submission.rejection?.error !== 'below_minimum_order') {
    return { ok: true, draft: next };
  }
  return { ok: true, draft: { ...next, submission: { ...submission, rejection: null } } };
}

// Unter 1 fällt die Zeile weg (der Minus-Knopf heißt dann „Entfernen“). Eine andere Menge an einer Zeile in einer
// Kombi lässt die Wahl wegfallen.
export function changeQuantity(draft: OrderDraft, lineId: string, delta: 1 | -1): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const line = draft.lines.find((candidate) => candidate.lineId === lineId);
  if (line === undefined) return { ok: false, reason: 'unknown_line' };
  const quantity = line.quantity + delta;
  if (quantity > MAX_POSITION_QUANTITY) return { ok: false, reason: 'quantity_limit' };
  if (quantity < 1) return removeLine(draft, lineId);
  const edit = withLines(
    draft,
    draft.lines.map((candidate) =>
      candidate.lineId === lineId ? { ...candidate, quantity } : candidate,
    ),
    draft.lines.indexOf(line),
    false,
  );
  return edit.ok
    ? { ok: true, draft: withoutComboOf(edit.draft, lineId, 'quantity_changed') }
    : edit;
}

// Ist die Zeile Teil einer Kombi, fällt die Wahl weg; die übrigen Zeilen bleiben, wie sie sind.
export function removeLine(draft: OrderDraft, lineId: string): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const index = draft.lines.findIndex((line) => line.lineId === lineId);
  if (index < 0) return { ok: false, reason: 'unknown_line' };
  const edit = withLines(
    draft,
    draft.lines.filter((line) => line.lineId !== lineId),
    index,
    true,
  );
  return edit.ok ? { ok: true, draft: withoutComboOf(edit.draft, lineId, 'line_removed') } : edit;
}

// Ein Extra aufnehmen; ein schon gewähltes bleibt einmal (das Schema lehnt Doppelte ab). `cardOrder`:
// die IDs der Extras in der Reihenfolge der Karte — danach geordnet, damit Zettel und Bon gleich lesen.
function withOption(
  line: DraftLine,
  optionId: string,
  cardOrder: readonly string[],
): DraftLine | DraftEditFailure {
  if (line.optionIds.includes(optionId)) return line;
  if (line.optionIds.length >= MAX_POSITION_OPTIONS) return 'option_limit';
  const rank = (id: string) => {
    const at = cardOrder.indexOf(id);
    return at < 0 ? cardOrder.length : at;
  };
  const optionIds = [...line.optionIds, optionId].sort((a, b) => rank(a) - rank(b));
  return { ...line, optionIds };
}

function withoutOption(line: DraftLine, optionId: string): DraftLine {
  return line.optionIds.includes(optionId)
    ? { ...line, optionIds: line.optionIds.filter((id) => id !== optionId) }
    : line;
}

// Wie bei den Extras: einmal je Zutat, geordnet nach der Karte, damit Zettel und Beleg gleich lesen.
function withRemoval(
  line: DraftLine,
  ingredientId: string,
  cardOrder: readonly string[],
): DraftLine | DraftEditFailure {
  if (line.removedIngredientIds.includes(ingredientId)) return line;
  if (line.removedIngredientIds.length >= MAX_POSITION_REMOVALS) return 'removal_limit';
  const rank = (id: string) => {
    const at = cardOrder.indexOf(id);
    return at < 0 ? cardOrder.length : at;
  };
  const removedIngredientIds = [...line.removedIngredientIds, ingredientId].sort(
    (a, b) => rank(a) - rank(b),
  );
  return { ...line, removedIngredientIds };
}

function withoutRemoval(line: DraftLine, ingredientId: string): DraftLine {
  return line.removedIngredientIds.includes(ingredientId)
    ? {
        ...line,
        removedIngredientIds: line.removedIngredientIds.filter((id) => id !== ingredientId),
      }
    : line;
}

// Grenze am rohen Wert: das Feld trägt dieselbe Grenze als `maxLength`.
function withNote(line: DraftLine, note: string): DraftLine | DraftEditFailure {
  if (note.length > MAX_POSITION_NOTE_LENGTH) return 'field_limit';
  return line.note === note ? line : { ...line, note };
}

// Andere Größe; gleiche Größe: dieselbe Zeile, also keine neue Vorschau. Extras ohne Aufpreis in der neuen
// Größe fallen weg, der Server lehnte sie sonst ab. Weggelassenes bleibt, es hängt nicht an der Größe. `pricedOptionIds`: die IDs der Extras mit Aufpreis für
// diese Größe aus der Karte — der Entwurf kennt die Karte nicht.
function withVariant(
  line: DraftLine,
  variantId: string,
  pricedOptionIds: readonly string[],
): DraftLine {
  if (line.variantId === variantId) return line;
  return {
    ...line,
    variantId,
    optionIds: line.optionIds.filter((id) => pricedOptionIds.includes(id)),
  };
}

// Gleich heißt: dasselbe Gericht in derselben Größe, Extras und Weggelassenes als Menge, Notiz ohne
// Rand-Leerraum (`sameLine` im Prototyp). Die Menge zählt nicht mit.
export function sameLine(a: DraftLine, b: DraftLine): boolean {
  return (
    a.itemId === b.itemId &&
    a.variantId === b.variantId &&
    a.note.trim() === b.note.trim() &&
    a.choiceIds.length === b.choiceIds.length &&
    a.choiceIds.every((id) => b.choiceIds.includes(id)) &&
    a.optionIds.length === b.optionIds.length &&
    a.optionIds.every((id) => b.optionIds.includes(id)) &&
    a.removedIngredientIds.length === b.removedIngredientIds.length &&
    a.removedIngredientIds.every((id) => b.removedIngredientIds.includes(id)) &&
    a.comboGroupNo === b.comboGroupNo
  );
}

// --- Stücke im Positionsblatt ------------------------------------------------------------------------

// Arbeitsstand des Positionsblatts (`openPieces` im Prototyp): alle Positionen eines Gerichts als einzelne
// Stücke mit Menge 1, in ihrer Reihenfolge. Er lebt beim Blatt, nicht im Entwurf: Öffnen und Schließen ohne
// Änderung lassen den Entwurf also unberührt, Zettel und Summe flackern nicht, und es geht keine Anfrage
// hinaus. Jede Änderung schreibt die Stücke sofort gebündelt in den Entwurf zurück. Der Zettel steht damit
// hinter dem Blatt schon so da wie nach dem Schließen, auch wenn die Seite mit offenem Blatt aushängt, und
// viele einzelne Stücke brechen nie die Grenze der Positionen. Die Stücke im Blatt behalten dabei
// Reihenfolge und Nummer. `pieces` hält die Notiz, wie sie getippt ist; im Entwurf steht sie ohne
// Rand-Leerraum. `selected`: das gewählte Stück, `null` für „Alle“. `nextLineNo`: nächste freie Kennung; der
// Entwurf übernimmt sie erst mit einer Änderung, ein Öffnen allein ändert ihn nicht. `comboId`: Die Stücke sind Teil
// dieser Kombi (wie im Prototyp eine eigene Gruppe neben den freien Stücken desselben Gerichts); fehlt es, sind es
// die freien Stücke.
export interface PieceGroup {
  readonly itemId: string;
  readonly pieces: readonly DraftLine[];
  readonly selected: string | null;
  readonly nextLineNo: number;
  readonly comboId?: string;
}

// `piece`: Nummer des Stücks, an dem die Änderung scheiterte.
export type PieceEdit =
  | { readonly ok: true; readonly draft: OrderDraft; readonly group: PieceGroup }
  | { readonly ok: false; readonly reason: DraftEditFailure; readonly piece?: number };

export type PieceOpening =
  | { readonly ok: true; readonly group: PieceGroup }
  | { readonly ok: false; readonly reason: DraftEditFailure };

// `group`: `null`, wenn kein Stück mehr da ist; die Position ist dann weg und das Blatt schließt.
export type PieceRemoval =
  | {
      readonly ok: true;
      readonly draft: OrderDraft;
      readonly group: PieceGroup | null;
    }
  | { readonly ok: false; readonly reason: DraftEditFailure };

// Die Zeilen der Gruppe: dasselbe Gericht und dieselbe Kombi (oder beide frei).
function groupLinesOf(
  draft: OrderDraft,
  group: Pick<PieceGroup, 'itemId' | 'comboId'>,
): readonly DraftLine[] {
  return draft.lines.filter((line) => inGroup(draft, group, line));
}

function inGroup(
  draft: OrderDraft,
  group: Pick<PieceGroup, 'itemId' | 'comboId'>,
  line: DraftLine,
): boolean {
  return line.itemId === group.itemId && comboOfLine(draft, line.lineId)?.comboId === group.comboId;
}

// Das erste Stück der angetippten Position ist gewählt, auch bei mehreren gleichen (wie im Prototyp).
export function openPieces(draft: OrderDraft, lineId: string): PieceOpening {
  if (isLocked(draft)) return LOCKED;
  const line = draft.lines.find((candidate) => candidate.lineId === lineId);
  if (line === undefined) return { ok: false, reason: 'unknown_line' };
  const comboId = comboOfLine(draft, lineId)?.comboId;
  const bond = comboId === undefined ? {} : { comboId };
  let nextLineNo = draft.nextLineNo;
  const pieces = groupLinesOf(draft, { itemId: line.itemId, ...bond }).flatMap((candidate) =>
    Array.from({ length: candidate.quantity }, (_, index): DraftLine => {
      const pieceId = index === 0 ? candidate.lineId : `p${nextLineNo++}`;
      return { ...candidate, lineId: pieceId, quantity: 1 };
    }),
  );
  return {
    ok: true,
    group: { itemId: line.itemId, pieces, selected: lineId, nextLineNo, ...bond },
  };
}

// Bei „Alle“ die Werte des ersten Stücks; `undefined` nur, wenn das gewählte nicht mehr da ist.
export function shownPieceOf(group: PieceGroup): DraftLine | undefined {
  if (group.selected === null) return group.pieces[0];
  return group.pieces.find((piece) => piece.lineId === group.selected);
}

export function selectPiece(group: PieceGroup, selected: string | null): PieceGroup {
  if (group.selected === selected) return group;
  if (selected !== null && !group.pieces.some((piece) => piece.lineId === selected)) return group;
  return { ...group, selected };
}

// Das gewählte Stück oder bei „Alle“ jedes.
export function targetPiecesOf(group: PieceGroup): readonly DraftLine[] {
  return group.pieces.filter((piece) => group.selected === null || group.selected === piece.lineId);
}

// Gleiche Stücke werden eine Position in der Reihenfolge ihres ersten Stücks und mit dessen Kennung. Über der
// Höchstmenge wird nichts abgeschnitten: Der Rest bleibt eine eigene Zeile. Stücke einer Kombi (`bound`) bleiben
// einzeln: Jeder Bestandteil ist eine eigene Position mit Menge 1.
function bundlePieces(pieces: readonly DraftLine[], bound: boolean): readonly DraftLine[] {
  const lines: DraftLine[] = [];
  for (const piece of pieces) {
    const at = bound
      ? -1
      : lines.findIndex((line) => sameLine(line, piece) && line.quantity < MAX_POSITION_QUANTITY);
    const twin = lines[at];
    if (twin === undefined) lines.push({ ...piece, note: piece.note.trim(), quantity: 1 });
    else lines[at] = { ...twin, quantity: twin.quantity + 1 };
  }
  return lines;
}

function sameBundle(a: readonly DraftLine[], b: readonly DraftLine[]): boolean {
  return (
    a.length === b.length &&
    a.every((line, index) => {
      const other = b[index];
      return other !== undefined && other.quantity === line.quantity && sameLine(other, line);
    })
  );
}

// Wie `withoutLine`, für Zeilen, die nicht nur aufrücken: Der Pfad einer ersetzten Zeile fällt weg, der einer
// gebliebenen folgt ihrer neuen Stelle.
function withMovedLines(
  rejection: DraftRejection | null,
  before: readonly DraftLine[],
  after: readonly DraftLine[],
): DraftRejection | null {
  if (rejection === null) return null;
  const { error } = rejection;
  if (isLineError(error) || error === 'below_minimum_order') return null;
  return remapPaths(rejection, (path) => {
    const match = LINE_PATH.exec(path);
    if (match === null) return path;
    const line = before[Number(match[1])];
    const moved = line === undefined ? -1 : after.indexOf(line);
    return moved < 0 ? null : `items.${moved}${match[2] ?? ''}`;
  });
}

// Neue Zeilen mit denselben Kennungen, wo sie bleiben: Die Pfade einer Ablehnung folgen ihnen.
function withMovedLineList(draft: OrderDraft, lines: readonly DraftLine[]): OrderDraft {
  const next = { ...draft, lines };
  const { submission } = draft;
  if (submission.kind !== 'editing') return next;
  const rejection = withMovedLines(submission.rejection, draft.lines, lines);
  return { ...next, submission: { ...submission, rejection } };
}

// Die Zeilen eines Gerichts (frei oder in derselben Kombi) neu: Sie stehen zusammen an der Stelle der ersten (wie im
// Prototyp), die übrigen Positionen rücken nach. Eine Ablehnung dieses Gerichts ist erledigt, die Pfade der anderen
// folgen ihnen.
function withGroupLines(
  draft: OrderDraft,
  group: PieceGroup,
  grouped: readonly DraftLine[],
  nextLineNo: number,
): OrderDraft {
  const at = draft.lines.findIndex((line) => inGroup(draft, group, line));
  const before = draft.lines.slice(0, at);
  const after = draft.lines.slice(at).filter((line) => !inGroup(draft, group, line));
  const moved = withMovedLineList(draft, [...before, ...grouped, ...after]);
  return { ...moved, nextLineNo: Math.max(draft.nextLineNo, nextLineNo) };
}

// Neue Stücke schreiben: Der Entwurf bleibt derselbe (keine neue Fassung), solange der Zettel nichts
// anderes sagt, etwa beim Tippen von Rand-Leerraum.
function withPieces(draft: OrderDraft, group: PieceGroup, next: PieceGroup): PieceEdit {
  if (isLocked(draft)) return LOCKED;
  const current = groupLinesOf(draft, group);
  if (current.length === 0) return { ok: false, reason: 'unknown_line' };
  const grouped = bundlePieces(next.pieces, group.comboId !== undefined);
  if (sameBundle(current, grouped)) return { ok: true, draft, group: next };
  const positions = draft.lines.length - current.length + grouped.length;
  if (positions > MAX_ORDER_POSITIONS) return { ok: false, reason: 'position_limit' };
  return {
    ok: true,
    draft: withGroupLines(draft, group, grouped, next.nextLineNo),
    group: next,
  };
}

// Ein Stück mehr oder weniger in einer Kombi: Die Wahl fällt weg (jeder Bestandteil ist genau ein Stück), und das
// Blatt arbeitet mit den nun freien Stücken des Gerichts weiter, gewählt ist `lineId`. `null`: Die Kombi oder das
// Stück gibt es nicht mehr.
function freedGroup(
  draft: OrderDraft,
  group: PieceGroup,
  lineId: string,
  reason: ComboDropReason,
): { readonly draft: OrderDraft; readonly group: PieceGroup } | null {
  const combo = draft.combos.find((candidate) => candidate.comboId === group.comboId);
  if (combo === undefined || !combo.lineIds.includes(lineId)) return null;
  const freed = {
    ...dropCombo(draft, combo, droppedOf(combo, reason)),
    nextLineNo: Math.max(draft.nextLineNo, group.nextLineNo),
  };
  const opening = openPieces(freed, lineId);
  return opening.ok ? { draft: freed, group: opening.group } : null;
}

// Je Ziel (das gewählte Stück oder alle) eine Änderung, alles oder nichts: Scheitert sie an einem Stück, ändert
// sich keines. Übersprungen stünde das Stück sonst still anders da, als die Ansage sagt, und die Küche machte
// es falsch.
function editTargets(
  draft: OrderDraft,
  group: PieceGroup,
  change: (piece: DraftLine) => DraftLine | DraftEditFailure,
): PieceEdit {
  if (isLocked(draft)) return LOCKED;
  const targets = new Set(targetPiecesOf(group));
  const pieces: DraftLine[] = [];
  for (const [index, piece] of group.pieces.entries()) {
    const next = targets.has(piece) ? change(piece) : piece;
    if (typeof next === 'string') return { ok: false, reason: next, piece: index + 1 };
    pieces.push(next);
  }
  return withPieces(draft, group, { ...group, pieces });
}

export function changePieceVariant(
  draft: OrderDraft,
  group: PieceGroup,
  variantId: string,
  pricedOptionIds: readonly string[],
): PieceEdit {
  return editTargets(draft, group, (piece) => withVariant(piece, variantId, pricedOptionIds));
}

// Die Wahl einer Gruppe: ersetzt die bisherige Option derselben Gruppe. `groupChoiceIds`: die Optionen dieser Gruppe,
// `cardOrder`: alle Optionen des Gerichts in der Reihenfolge der Karte — der Entwurf kennt die Karte nicht.
function withChoice(
  line: DraftLine,
  choiceId: string,
  groupChoiceIds: readonly string[],
  cardOrder: readonly string[],
): DraftLine {
  const rank = (id: string) => cardOrder.indexOf(id);
  // Was nicht mehr auf der Karte steht (entfernte Option oder Gruppe), fällt dabei weg.
  const choiceIds = [
    ...line.choiceIds.filter((id) => !groupChoiceIds.includes(id) && cardOrder.includes(id)),
    choiceId,
  ].sort((a, b) => rank(a) - rank(b));
  return { ...line, choiceIds };
}

// Nach jedem Laden der Karte: Wahlen, deren Option oder Gruppe es nicht mehr gibt, fallen weg; die Position ist dann
// wieder offen (ADR 0055). `known`: die Optionen des Gerichts der Zeile auf der Karte, `undefined`: Gericht unbekannt,
// dann bleibt die Zeile, wie sie ist. Ohne Änderung derselbe Entwurf.
export function withKnownChoices(
  draft: OrderDraft,
  known: (line: DraftLine) => readonly string[] | undefined,
): OrderDraft {
  let changed = false;
  const lines = draft.lines.map((line) => {
    const ids = known(line);
    if (ids === undefined) return line;
    const kept = line.choiceIds.filter((id) => ids.includes(id));
    if (kept.length === line.choiceIds.length) return line;
    changed = true;
    return { ...line, choiceIds: kept };
  });
  return changed ? { ...draft, lines } : draft;
}

export function setPieceChoice(
  draft: OrderDraft,
  group: PieceGroup,
  choiceId: string,
  groupChoiceIds: readonly string[],
  cardOrder: readonly string[],
): PieceEdit {
  return editTargets(draft, group, (piece) =>
    withChoice(piece, choiceId, groupChoiceIds, cardOrder),
  );
}

export function addPieceOption(
  draft: OrderDraft,
  group: PieceGroup,
  optionId: string,
  cardOrder: readonly string[],
): PieceEdit {
  return editTargets(draft, group, (piece) => withOption(piece, optionId, cardOrder));
}

export function removePieceOption(
  draft: OrderDraft,
  group: PieceGroup,
  optionId: string,
): PieceEdit {
  return editTargets(draft, group, (piece) => withoutOption(piece, optionId));
}

export function addPieceRemoval(
  draft: OrderDraft,
  group: PieceGroup,
  ingredientId: string,
  cardOrder: readonly string[],
): PieceEdit {
  return editTargets(draft, group, (piece) => withRemoval(piece, ingredientId, cardOrder));
}

export function removePieceRemoval(
  draft: OrderDraft,
  group: PieceGroup,
  ingredientId: string,
): PieceEdit {
  return editTargets(draft, group, (piece) => withoutRemoval(piece, ingredientId));
}

export function setPieceNote(draft: OrderDraft, group: PieceGroup, note: string): PieceEdit {
  return editTargets(draft, group, (piece) => withNote(piece, note));
}

// Neues Stück wie das gezeigte, aber ohne Wahl, Extras, Weggelassenes und Notiz („normal“); es steht hinten und ist gewählt. Die
// Grenze zählt alle Stücke des Gerichts wie im Prototyp, auch wenn sie auf mehreren Positionen liegen. In einer Kombi
// fällt die Wahl weg, und das Stück kommt zu den freien Stücken des Gerichts.
export function addPiece(draft: OrderDraft, group: PieceGroup): PieceEdit {
  if (isLocked(draft)) return LOCKED;
  const shown = shownPieceOf(group);
  if (shown === undefined) return { ok: false, reason: 'unknown_line' };
  if (group.comboId !== undefined) {
    const freed = freedGroup(draft, group, shown.lineId, 'quantity_changed');
    return freed === null
      ? { ok: false, reason: 'unknown_line' }
      : addPiece(freed.draft, freed.group);
  }
  if (group.pieces.length >= MAX_POSITION_QUANTITY) return { ok: false, reason: 'quantity_limit' };
  const { formerChoiceNames: _former, ...fresh } = shown;
  const piece: DraftLine = {
    ...fresh,
    lineId: `p${group.nextLineNo}`,
    // Die Wahl erbt das neue Stück nicht: Sie wird für jedes Stück getroffen (ADR 0055).
    choiceIds: [],
    optionIds: [],
    removedIngredientIds: [],
    note: '',
  };
  return withPieces(draft, group, {
    ...group,
    pieces: [...group.pieces, piece],
    selected: piece.lineId,
    nextLineNo: group.nextLineNo + 1,
  });
}

// In einer Kombi fällt die Wahl weg, und das Blatt zeigt danach die freien Stücke des Gerichts.
export function removePiece(draft: OrderDraft, group: PieceGroup, pieceId: string): PieceRemoval {
  if (isLocked(draft)) return LOCKED;
  if (!group.pieces.some((piece) => piece.lineId === pieceId)) {
    return { ok: false, reason: 'unknown_line' };
  }
  if (group.comboId !== undefined) {
    const freed = freedGroup(draft, group, pieceId, 'line_removed');
    if (freed === null) return { ok: false, reason: 'unknown_line' };
    return removePiece(freed.draft, freed.group, pieceId);
  }
  const pieces = group.pieces.filter((piece) => piece.lineId !== pieceId);
  const first = pieces[0];
  if (first === undefined) {
    const edit = removeAllPieces(draft, group);
    return edit.ok ? { ok: true, draft: edit.draft, group: null } : edit;
  }
  const keeps = group.selected !== pieceId && pieces.length > 1;
  return withPieces(draft, group, {
    ...group,
    pieces,
    selected: keeps ? group.selected : first.lineId,
  });
}

// Nur die Stücke der Gruppe; in einer Kombi fällt die Wahl weg.
export function removeAllPieces(draft: OrderDraft, group: PieceGroup): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const first = groupLinesOf(draft, group)[0];
  if (first === undefined) return { ok: false, reason: 'unknown_line' };
  const removed = withGroupLines(draft, group, [], group.nextLineNo);
  return { ok: true, draft: withoutComboOf(removed, first.lineId, 'line_removed') };
}

// Blatt zu: Gleiche Stücke sind gebündelt, auch was beim Öffnen schon gleich dastand. Ohne Änderung derselbe
// Entwurf: Getrennt stehende Positionen eines Gerichts bleiben dann, wo sie stehen.
export function closePieces(draft: OrderDraft, group: PieceGroup): DraftEdit {
  const edit = withPieces(draft, group, group);
  return edit.ok ? { ok: true, draft: edit.draft } : edit;
}

// --- Kombi (ADR 0065 Punkt 6, Nachtrag 2026-11-19) -------------------------------------------------------

// `null`: Die Zeile ist frei.
export function comboOfLine(draft: OrderDraft, lineId: string): DraftCombo | null {
  return draft.combos.find((combo) => combo.lineIds.includes(lineId)) ?? null;
}

function isComboError(error: CreateRejectionCode): boolean {
  return ComboChoiceErrorSchema.safeParse(error).success;
}

// Eine andere Wahl erledigt eine Ablehnung der Wahl; ob die neue gilt, sagt die Vorschau.
function withoutComboRejection(draft: OrderDraft): OrderDraft {
  const { submission } = draft;
  if (submission.kind !== 'editing' || submission.rejection === null) return draft;
  if (!isComboError(submission.rejection.error)) return draft;
  return { ...draft, submission: { ...submission, rejection: null } };
}

// Die Wahl fällt weg; die Zeilen bleiben, wie sie sind. `dropped`: der Hinweis dazu, `null` beim Lösen.
function dropCombo(draft: OrderDraft, combo: DraftCombo, dropped: DroppedCombo | null): OrderDraft {
  return withoutComboRejection({
    ...draft,
    combos: draft.combos.filter((candidate) => candidate !== combo),
    droppedCombo: dropped,
  });
}

function droppedOf(combo: DraftCombo, reason: ComboDropReason): DroppedCombo {
  return {
    offerId: combo.offerId,
    reason,
    ...(combo.name === undefined ? {} : { name: combo.name }),
  };
}

function withoutComboOf(draft: OrderDraft, lineId: string, reason: ComboDropReason): OrderDraft {
  const combo = comboOfLine(draft, lineId);
  return combo === null ? draft : dropCombo(draft, combo, droppedOf(combo, reason));
}

// `stale`: Der Vorschlag gehört nicht (mehr) zu diesem Stand des Zettels.
export type ComboPickFailure = 'locked' | 'stale' | 'position_limit';

export type ComboPick =
  | { readonly ok: true; readonly draft: OrderDraft; readonly comboId: string }
  | { readonly ok: false; readonly reason: ComboPickFailure };

// Je freie Zeile, wie viele Stücke der Vorschlag von ihr nimmt. Seine Stellen zählen in der Vorschau, deren Fassung
// `basisKey` ist; sie gelten nur, wenn der Zettel noch genau diese Fassung ergibt. Sonst — auch wenn eine Stelle keine
// freie Position trifft oder mehr Stücke nimmt, als sie hat — `null`: lieber verworfen als falsch angewendet.
function piecesTaken(
  draft: OrderDraft,
  indexes: readonly number[],
  basisKey: string,
): ReadonlyMap<string, number> | null {
  if (basisKey === '' || quoteKeyOf(draft) !== basisKey) return null;
  const taken = new Map<string, number>();
  for (const index of indexes) {
    const line = draft.lines[index];
    if (line === undefined || comboOfLine(draft, line.lineId) !== null) return null;
    const count = (taken.get(line.lineId) ?? 0) + 1;
    if (count > line.quantity) return null;
    taken.set(line.lineId, count);
  }
  return taken;
}

// „Wählen“ (wie im Prototyp): Eine Position, von der die Kombi nicht alle Stücke nimmt, behält den
// Rest an ihrer Stelle; die Stücke der Kombi stehen als eigene Zeilen mit Menge 1 direkt dahinter. Nimmt die Kombi
// alle Stücke, wird die Position zu diesen Zeilen, die erste behält ihre Kennung. Eine Ablehnung der Wahl ist damit
// erledigt, ebenso der Hinweis auf eine weggefallene Kombi. `basisKey`: `quoteKeyOf` des Stands, zu dem die Vorschau
// mit diesem Vorschlag gefragt wurde — der Schlüssel ihrer Fassung im Vorschau-Hook, nie der Schlüssel des Zettels
// beim Tippen auf „Wählen“; sonst prüfte der Vergleich nichts.
export function chooseComboSuggestion(
  draft: OrderDraft,
  suggestion: Pick<ComboSuggestion, 'offer_id' | 'item_indexes'> &
    Partial<Pick<ComboSuggestion, 'name'>>,
  basisKey: string,
): ComboPick {
  if (isLocked(draft)) return { ok: false, reason: 'locked' };
  const taken = piecesTaken(draft, suggestion.item_indexes, basisKey);
  if (taken === null || taken.size === 0) return { ok: false, reason: 'stale' };
  let nextLineNo = draft.nextLineNo;
  const bound: string[] = [];
  const lines = draft.lines.flatMap((line): DraftLine[] => {
    const count = taken.get(line.lineId) ?? 0;
    if (count === 0) return [line];
    const rest = line.quantity - count;
    const pieces = Array.from({ length: count }, (_, index): DraftLine => {
      if (rest === 0 && index === 0) return line.quantity === 1 ? line : { ...line, quantity: 1 };
      return { ...line, lineId: `p${nextLineNo++}`, quantity: 1 };
    });
    bound.push(...pieces.map((piece) => piece.lineId));
    return rest === 0 ? pieces : [{ ...line, quantity: rest }, ...pieces];
  });
  if (lines.length > MAX_ORDER_POSITIONS) return { ok: false, reason: 'position_limit' };
  const comboId = `k${draft.nextComboNo}`;
  const combo: DraftCombo = {
    comboId,
    offerId: suggestion.offer_id,
    ...(suggestion.name === undefined ? {} : { name: suggestion.name }),
    lineIds: bound,
  };
  const moved = withMovedLineList(draft, lines);
  const next = withoutComboRejection({
    ...moved,
    nextLineNo,
    combos: [...draft.combos, combo],
    nextComboNo: draft.nextComboNo + 1,
    droppedCombo: null,
  });
  return { ok: true, draft: next, comboId };
}

// Gleiche freie Zeilen gehen zusammen auf die erste (wie `mergeTwins` im Prototyp), sobald eine der beiden gelöst
// wurde: eine gelöste auf eine gleiche davor, ebenso eine gleiche dahinter auf eine gelöste. Nur ganze Zeilen und nur
// bis zur Höchstmenge; was nicht mehr passt, bleibt für sich, kein Stück geht verloren. Zeilen, die mit keiner gelösten
// zu tun haben, bleiben, wie sie stehen.
function rejoinedLines(draft: OrderDraft, released: readonly string[]): readonly DraftLine[] {
  const lines: DraftLine[] = [];
  // Stellen in `lines`, die gelöst sind oder eine gelöste aufgenommen haben.
  const touched = new Set<number>();
  for (const line of draft.lines) {
    const own = released.includes(line.lineId);
    const free = comboOfLine(draft, line.lineId) === null;
    const at = free
      ? lines.findIndex(
          (twin, index) =>
            (own || touched.has(index)) &&
            comboOfLine(draft, twin.lineId) === null &&
            sameLine(twin, line) &&
            twin.quantity + line.quantity <= MAX_POSITION_QUANTITY,
        )
      : -1;
    const twin = lines[at];
    if (twin === undefined) {
      if (own) touched.add(lines.length);
      lines.push(line);
    } else {
      lines[at] = { ...twin, quantity: twin.quantity + line.quantity };
      touched.add(at);
    }
  }
  return lines;
}

// `unknown_combo`: Die Kombi ist nicht (mehr) gewählt.
export type ComboRelease =
  | { readonly ok: true; readonly draft: OrderDraft }
  | { readonly ok: false; readonly reason: 'locked' | 'unknown_combo' };

// „Kombi lösen“: Die Teile rechnen wieder nach Karte. Ohne Hinweis, die Annahme hat es selbst getan.
export function releaseCombo(draft: OrderDraft, comboId: string): ComboRelease {
  if (isLocked(draft)) return { ok: false, reason: 'locked' };
  const combo = draft.combos.find((candidate) => candidate.comboId === comboId);
  if (combo === undefined) return { ok: false, reason: 'unknown_combo' };
  const freed = dropCombo(draft, combo, null);
  return { ok: true, draft: withMovedLineList(freed, rejoinedLines(freed, combo.lineIds)) };
}

// Die Wahl ohne Zusammenlegen: Die Zeilen bleiben, wie sie stehen, mit dem Hinweis `reason`. Beim Ändern rechnen die
// Teile einer übernommenen Gruppe so je für sich frisch; zusammengelegt erbte ein Teil sonst womöglich den eingefrorenen
// Preis einer gleichen übernommenen Position.
export function dropComboChoice(
  draft: OrderDraft,
  comboId: string,
  reason: ComboDropReason,
): ComboRelease {
  if (isLocked(draft)) return { ok: false, reason: 'locked' };
  const combo = draft.combos.find((candidate) => candidate.comboId === comboId);
  if (combo === undefined) return { ok: false, reason: 'unknown_combo' };
  return { ok: true, draft: dropCombo(draft, combo, droppedOf(combo, reason)) };
}

// Die Wahl für Vorschau und Body: je neu gewählter Kombi das Angebot und die Stellen ihrer Zeilen im gesendeten Stand,
// aufsteigend; nie ein Betrag. Eine übernommene Gruppe zählt nicht dazu, sie geht über ihre Verweise. Ohne Wahl kein
// Feld. Fehlt eine gebundene Zeile, ist die Regel verletzt, dass jedes Entfernen die Wahl wegfallen lässt. Das ist ein
// Fehler im Code, kein erwartbarer Fall: Gekürzt hinausgeschickt rechnete der Server
// eine andere Kombi, als auf dem Zettel steht, und ganz weggelassen fiele sie unbemerkt weg — darum abbrechen.
export function combosOf(draft: OrderDraft): { readonly combos?: readonly ComboChoice[] } {
  const chosen = draft.combos.filter((combo) => combo.carriedGroupNo === undefined);
  if (chosen.length === 0) return {};
  const indexOf = new Map(draft.lines.map((line, index) => [line.lineId, index]));
  const combos = chosen.map((combo): ComboChoice => ({
    offer_id: combo.offerId,
    item_indexes: combo.lineIds
      .map((lineId) => {
        const index = indexOf.get(lineId);
        if (index === undefined) throw new Error('combosOf: combo line missing from the draft');
        return index;
      })
      .sort((a, b) => a - b),
  }));
  return { combos };
}

// --- Bestellart ----------------------------------------------------------------------------------------

// Gleiche Bestellart oder gesperrter Entwurf: derselbe Entwurf, also keine neue Fassung und keine
// neue Vorschau. Mitnehmen ist der Gast am Tresen, kein Anruf: eine getippte Rufnummer fällt weg,
// damit sie weder im Kopf steht noch beim Zurückwechseln unbemerkt wieder mitgeht. Weg von
// Lieferung: eine Ablehnung, die an Ort, Adresse oder Mindestbestellwert hing, gilt nicht mehr. Zu
// Mitnehmen: es gibt keine Rufnummer, also auch keine Ablehnung an ihr.
export function setOrderType(draft: OrderDraft, orderType: OrderType): OrderDraft {
  if (draft.orderType === orderType || isLocked(draft)) return draft;
  // Das Raster einer anderen Bestellart hat andere Werte: Die eigene Wahl gilt nicht mehr.
  const moved = { ...draft, time: { ...draft.time, minutes: null } };
  const left = draft.orderType === 'delivery' ? withoutDeliveryRejection(moved) : moved;
  if (orderType !== 'takeaway') return { ...left, orderType };
  const { submission } = left;
  const cleared =
    submission.kind === 'editing'
      ? {
          ...left,
          submission: { ...submission, rejection: withoutField(submission.rejection, 'phone') },
        }
      : left;
  if (cleared.customer.phone === '' && !cleared.knownCustomer) return { ...cleared, orderType };
  return {
    ...cleared,
    orderType,
    customer: { ...cleared.customer, phone: '' },
    knownCustomer: false,
  };
}

// Kennung einer offenen sicheren Ablehnung (jede bekommt einen neuen Versuch), `null` ohne.
export function openRejectionKey(draft: OrderDraft): string | null {
  const { submission } = draft;
  return submission.kind === 'editing' && submission.rejection !== null
    ? `rejected:${submission.attempt}`
    : null;
}

// Runde der Vorschau: Teil ihrer Fassung. `attempt` steigt nur mit einer sicheren Ablehnung (nicht
// beim Senden), also trifft danach nie eine Antwort oder ein gemerkter Eintrag von davor — auch
// nicht nach erneutem Senden und Umschalten. Senden selbst und das Korrigieren eines Feldes lassen
// die Runde gleich und fragen nicht neu. Die Ablehnung vom Vortag und die abgelehnte Wiederholung
// nach unklarem Ausgang erhöhen `attempt` nicht, deshalb eigens markiert.
export function previewRoundOf(draft: OrderDraft): string {
  const { submission } = draft;
  if (submission.kind === 'created') return 'created';
  // Ohne Anstieg von `attempt` abgelehnt: vom Vortag oder die Wiederholung nach unklarem Ausgang.
  if (submission.kind === 'locked' && submission.reason === 'rejected') {
    return `${submission.attempt}|rejected`;
  }
  if (submission.kind === 'locked' && submission.reason === 'replay_rejected') {
    return `${submission.attempt}|replay`;
  }
  return String(submission.attempt);
}

function withoutDeliveryRejection(draft: OrderDraft): OrderDraft {
  const { submission } = draft;
  if (submission.kind !== 'editing' || submission.rejection === null) return draft;
  const { rejection } = submission;
  if (clearsOnPlaceChange(rejection.error)) {
    return { ...draft, submission: { ...submission, rejection: null } };
  }
  const next = remapPaths(rejection, (path) =>
    addressFieldOfPath(path) === undefined ? path : null,
  );
  if (next === rejection) return draft;
  return { ...draft, submission: { ...submission, rejection: next } };
}

const PHONE_TAIL_DIGITS = 3;

// Die letzten drei Ziffern einer Rufnummer (nur Ziffern zählen); `null`, wenn es weniger sind.
export function phoneTailOf(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= PHONE_TAIL_DIGITS ? digits.slice(-PHONE_TAIL_DIGITS) : null;
}

// Schrittwechsel ändert nichts, was gerechnet oder geschickt wird; er ist auch im gesperrten Entwurf
// erlaubt (die Seite zeigt dann ohnehin den Schritt mit dem Hinweis).
export function setStep(draft: OrderDraft, step: DraftStep): OrderDraft {
  return draft.step === step ? draft : { ...draft, step };
}

// Grenze am rohen Wert: das Eingabefeld trägt dieselbe Grenze als `maxLength`.
export function setCustomerField(
  draft: OrderDraft,
  field: CustomerField,
  value: string,
): DraftEdit {
  const { submission } = draft;
  if (submission.kind !== 'editing') return LOCKED;
  if (value.length > CUSTOMER_FIELD_LIMIT[field]) return { ok: false, reason: 'field_limit' };
  // Eine andere Rufnummer ist nicht mehr der übernommene Kunde.
  const knownCustomer =
    draft.knownCustomer && (field !== 'phone' || value === draft.customer.phone);
  return {
    ok: true,
    draft: {
      ...draft,
      customer: { ...draft.customer, [field]: value },
      submission: { ...submission, rejection: withoutField(submission.rejection, field) },
      knownCustomer,
    },
  };
}

const PATH_OF_FIELD: Readonly<Record<CustomerField, string>> = {
  name: 'contact_name',
  phone: 'contact_phone',
  note: 'note',
};

// Ein geändertes Feld ist nicht mehr beanstandet. Bleibt von einer Feld-Ablehnung kein Pfad übrig, ist
// sie erledigt; eine Ablehnung ohne Feldbezug bleibt stehen.
function withoutField(
  rejection: DraftRejection | null,
  field: CustomerField,
): DraftRejection | null {
  return withoutPath(rejection, PATH_OF_FIELD[field]);
}

// Feldpfade des Servers je Feld der Lieferadresse; PLZ und Ortsteil bestimmt der Ort. Die eine
// Tabelle für beide Richtungen.
export const ADDRESS_FIELD_PATHS: Readonly<Record<AddressErrorField, readonly string[]>> = {
  street: ['delivery_address.street'],
  houseNumber: ['delivery_address.house_number'],
  floor: ['delivery_address.floor'],
  place: ['delivery_address.postal_code', 'delivery_address.city_district'],
};

const ADDRESS_ERROR_FIELDS: readonly AddressErrorField[] = [
  'street',
  'houseNumber',
  'floor',
  'place',
];

// `Map` statt Objekt: ein Pfad wie `constructor` darf nie auf etwas Geerbtes treffen.
const FIELD_OF_ADDRESS_PATH: ReadonlyMap<string, AddressErrorField> = new Map(
  ADDRESS_ERROR_FIELDS.flatMap((field) =>
    ADDRESS_FIELD_PATHS[field].map((path): [string, AddressErrorField] => [path, field]),
  ),
);

export function addressFieldOfPath(path: string): AddressErrorField | undefined {
  return FIELD_OF_ADDRESS_PATH.get(path);
}

function withoutPaths(
  rejection: DraftRejection | null,
  paths: readonly string[],
): DraftRejection | null {
  let next = rejection;
  for (const path of paths) next = withoutPath(next, path);
  return next;
}

function withoutPath(rejection: DraftRejection | null, path: string): DraftRejection | null {
  if (rejection === null || !rejection.paths.includes(path)) return rejection;
  return remapPaths(rejection, (candidate) => (candidate === path ? null : candidate));
}

// Grenze am rohen Wert: das Feld trägt dieselbe Grenze als `maxLength`.
export function setAddressField(draft: OrderDraft, field: AddressField, value: string): DraftEdit {
  const { submission } = draft;
  if (submission.kind !== 'editing') return LOCKED;
  if (value.length > ADDRESS_FIELD_LIMIT[field]) return { ok: false, reason: 'field_limit' };
  return {
    ok: true,
    draft: {
      ...draft,
      address: { ...draft.address, [field]: value },
      submission: {
        ...submission,
        rejection: withoutPaths(submission.rejection, ADDRESS_FIELD_PATHS[field]),
      },
    },
  };
}

// Abgelehnt wegen des Ortes (außerhalb, nicht eingerichtet).
export function isPlaceError(error: CreateRejectionCode): boolean {
  return error === 'outside_delivery_area' || error === 'delivery_unavailable';
}

// Erledigt ein anderer Ort (oder der Wechsel weg von Lieferung) die Ablehnung? Am Ort, und ebenso
// „unter dem Mindestbestellwert“ — der andere Ort kann eine andere Zone sein.
function clearsOnPlaceChange(error: CreateRejectionCode): boolean {
  return isPlaceError(error) || error === 'below_minimum_order';
}

// Eine Position ist abgelehnt (momentan aus, nicht mehr auf der Karte, ohne Preis); welche, sagt
// die Vorschau, wenn die Antwort keinen Pfad nennt.
export function isLineError(error: CreateRejectionCode): boolean {
  return error === 'item_unavailable' || error === 'not_found' || error === 'price_missing';
}

export function setPlace(draft: OrderDraft, chosen: DeliveryPlace | null): DraftEdit {
  const place = chosen === null ? null : draftPlaceOf(chosen);
  const { submission } = draft;
  if (submission.kind !== 'editing') return LOCKED;
  let { rejection } = submission;
  if (rejection !== null && clearsOnPlaceChange(rejection.error)) rejection = null;
  rejection = withoutPaths(rejection, ADDRESS_FIELD_PATHS.place);
  return {
    ok: true,
    draft: {
      ...draft,
      address: { ...draft.address, place },
      submission: { ...submission, rejection },
      // Vorausgewählt ist immer der Wert der Zone; eine frühere Umstellung bleibt nicht hängen (FA-05-T18).
      time: { ...draft.time, minutes: null },
    },
  };
}

// Neu geladene Zonen: Der Entwurf übernimmt Name und PLZ seiner Zone (gleiche ID), damit Anzeige und Sendung
// übereinstimmen. Ohne Zone, mit unveränderter oder nicht mehr gelisteter Zone und nach dem Absenden (der Body
// bleibt für die Wiederholung gleich) bleibt der Entwurf derselbe.
export function withListedPlace(draft: OrderDraft, places: readonly DeliveryPlace[]): OrderDraft {
  const { place } = draft.address;
  if (place === null || draft.submission.kind !== 'editing') return draft;
  const listed = places.find((candidate) => candidate.zone_id === place.zone_id);
  if (
    listed === undefined ||
    (listed.name === place.name &&
      listed.postal_code === place.postal_code &&
      place.district === listed.name)
  ) {
    return draft;
  }
  return { ...draft, address: { ...draft.address, place: draftPlaceOf(listed) } };
}

// Was die Übernahme eines Straßenvorschlags mit dem Ort gemacht hat: gesetzt (vorher keiner), geändert
// (vorher ein anderer), behalten (derselbe, ein schon gewählter bei mehrdeutiger Straße oder ohne
// geladene Ortsliste), fehlend (kein Ort gewählt und die Straße gehört zu keinem eindeutigen Ort — die
// Annahme wählt ihn selbst), nicht angeboten (der eindeutige Ort steht nicht in der Ortsliste; der Ort
// bleibt unverändert und ist zu prüfen) oder Ortsliste nicht geladen (kein Ort gewählt; über
// Eindeutigkeit lässt sich nichts sagen).
export type StreetPlaceOutcome =
  'set' | 'changed' | 'kept' | 'missing' | 'unlisted' | 'places_unavailable';

export type StreetPick =
  | { readonly ok: true; readonly draft: OrderDraft; readonly place: StreetPlaceOutcome }
  | { readonly ok: false; readonly reason: DraftEditFailure };

// Übernimmt aus dem Vorschlag nur den Straßennamen und, wenn die Straße eindeutig zu einem Ort gehört,
// den Ort aus der geladenen Ortsliste. PLZ und Ortsteil des Vorschlags werden nie übernommen; sie kommen
// mit dem Ort (ADR 0029: die Liste schlägt nur vor). `places`: die geladene Ortsliste, `null` solange
// sie nicht geladen ist.
export function pickStreetSuggestion(
  draft: OrderDraft,
  suggestion: StreetSuggestion,
  places: readonly DeliveryPlace[] | null,
): StreetPick {
  const withStreet = setAddressField(draft, 'street', suggestion.street);
  if (!withStreet.ok) return withStreet;
  const current = draft.address.place;
  const keepPlace = (absent: StreetPlaceOutcome): StreetPick => ({
    ok: true,
    draft: withStreet.draft,
    place: current === null ? absent : 'kept',
  });
  if (suggestion.zone_id === null) return keepPlace('missing');
  if (places === null) return keepPlace('places_unavailable');
  const listed = places.find((candidate) => candidate.zone_id === suggestion.zone_id);
  if (listed === undefined) return { ok: true, draft: withStreet.draft, place: 'unlisted' };
  if (current !== null && current.zone_id === listed.zone_id) {
    return { ok: true, draft: withStreet.draft, place: 'kept' };
  }
  const withPlace = setPlace(withStreet.draft, listed);
  if (!withPlace.ok) return withPlace;
  return { ok: true, draft: withPlace.draft, place: current === null ? 'set' : 'changed' };
}

// --- „Adresse merken?“ und gemerkter Kunde (ADR 0066) ------------------------------------------------

// Steht die Frage da? Nur bei einer Lieferung und nur mit Straße: ohne Straße gibt es nichts zu merken (Prototyp).
export function rememberAsked(draft: OrderDraft): boolean {
  return draft.orderType === 'delivery' && draft.address.street.trim() !== '';
}

export function setRemember(draft: OrderDraft, answer: RememberChoice): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  return { ok: true, draft: draft.remember === answer ? draft : { ...draft, remember: answer } };
}

// Die Zone eines gemerkten Kunden aus der geladenen Ortsliste, so wie ein Straßenvorschlag sie bestimmt: nur eine
// gelistete, nur eindeutig. Gemerkt sind PLZ und Ortsteil, den die Bestellung mit dem Namen der Zone schickt; unter
// der PLZ zählt zuerst die Zone mit diesem Namen, sonst die einzige der PLZ (die Zone kann inzwischen anders heißen).
export function rememberedPlaceOf(
  customer: RememberedCustomer,
  places: readonly DeliveryPlace[],
): DeliveryPlace | null {
  const onCode = places.filter((place) => place.postal_code === customer.postal_code);
  const named = onCode.find((place) => place.name === customer.city_district);
  if (named !== undefined) return named;
  return onCode.length === 1 ? (onCode[0] ?? null) : null;
}

// Ausgang der Übernahme; `place` ist bei Abholung `null` (es gibt keine Adresse).
export type CustomerTakeOver =
  | { readonly ok: true; readonly draft: OrderDraft; readonly place: StreetPlaceOutcome | null }
  | { readonly ok: false; readonly reason: DraftEditFailure };

// Übernimmt einen gemerkten Kunden: den Namen (ohne gemerkten Namen bleibt der getippte), bei Lieferung die Adresse
// als Ganzes und die Zone, die sich daraus eindeutig ergibt — sonst keine, auch keine vorher gewählte, denn sie
// gehörte zur alten Adresse. Die Lieferzeit wird neu aus der Zone vorausgewählt. „Adresse merken?“ steht danach auf
// Ja, weil der Eintrag schon besteht (ADR 0066, umstellbar). Die getippte Rufnummer bleibt; sie ergab den Treffer.
export function takeOverCustomer(
  draft: OrderDraft,
  customer: RememberedCustomer,
  places: readonly DeliveryPlace[] | null,
): CustomerTakeOver {
  if (isLocked(draft)) return LOCKED;
  let next = draft;
  if (customer.name !== null) {
    const named = setCustomerField(next, 'name', customer.name);
    if (!named.ok) return named;
    next = named.draft;
  }
  if (draft.orderType !== 'delivery') {
    return { ok: true, draft: { ...next, knownCustomer: true }, place: null };
  }
  const fields: readonly [AddressField, string | null][] = [
    ['street', customer.street],
    ['houseNumber', customer.house_number],
    ['floor', customer.floor],
  ];
  for (const [field, value] of fields) {
    const edit = setAddressField(next, field, value ?? '');
    if (!edit.ok) return edit;
    next = edit.draft;
  }
  const current = draft.address.place;
  const listed = places === null ? null : rememberedPlaceOf(customer, places);
  const placed = setPlace(next, listed);
  if (!placed.ok) return placed;
  const outcome: StreetPlaceOutcome =
    places === null
      ? 'places_unavailable'
      : listed === null
        ? 'missing'
        : current === null
          ? 'set'
          : current.zone_id === listed.zone_id
            ? 'kept'
            : 'changed';
  return {
    ok: true,
    draft: { ...placed.draft, remember: 'yes', knownCustomer: true },
    place: outcome,
  };
}

// --- Gesamtpreis von Hand ----------------------------------------------------------------------------

// Setzen und Zurücknehmen nur am änderbaren Entwurf von heute; gleicher Stand → derselbe Entwurf (keine
// neue Fassung der Vorschau).
function withManualTotal(draft: OrderDraft, cents: Cents | null): DraftEdit {
  if (isLocked(draft) || draft.carriedFrom !== null) return LOCKED;
  if (draft.manualTotalCents === cents) return { ok: true, draft };
  return { ok: true, draft: { ...draft, manualTotalCents: cents } };
}

export function setManualTotal(draft: OrderDraft, cents: Cents): DraftEdit {
  return withManualTotal(draft, cents);
}

export function clearManualTotal(draft: OrderDraft): DraftEdit {
  return withManualTotal(draft, null);
}

// --- Zeit --------------------------------------------------------------------------------------------

export function chooseMinutes(draft: OrderDraft, minutes: number): DraftEdit {
  if (draft.submission.kind !== 'editing') return LOCKED;
  return { ok: true, draft: { ...draft, time: { ...draft.time, when: 'minutes', minutes } } };
}

// Bei der Vorbestellung steht das Datum zuerst auf heute (FA-05 1c), die Uhrzeit wählt die Annahme bewusst.
// Eine einmal gewählte Angabe bleibt beim Hin- und Herschalten stehen.
export function chooseWhen(draft: OrderDraft, when: DraftWhen, today: string): DraftEdit {
  const { submission, time } = draft;
  if (submission.kind !== 'editing') return LOCKED;
  const date =
    when === 'preorder' && time.when !== 'preorder' && time.date === '' ? today : time.date;
  return {
    ok: true,
    draft: {
      ...draft,
      time: { ...time, when, date },
      submission: { ...submission, rejection: withoutTimeRejection(submission.rejection) },
    },
  };
}

export function setPreorderField(
  draft: OrderDraft,
  field: PreorderField,
  value: string,
): DraftEdit {
  const { submission } = draft;
  if (submission.kind !== 'editing') return LOCKED;
  return {
    ok: true,
    draft: {
      ...draft,
      time: { ...draft.time, when: 'preorder', [field]: value },
      submission: { ...submission, rejection: withoutTimeRejection(submission.rejection) },
    },
  };
}

// Eine andere Zeit erledigt, was an der Zeit hing.
function withoutTimeRejection(rejection: DraftRejection | null): DraftRejection | null {
  if (rejection?.error === 'closed' || rejection?.error === 'requested_time_past') return null;
  return withoutPaths(rejection, ['confirmed_minutes', 'requested_time']);
}

// --- Anlegen -----------------------------------------------------------------------------------------

// `sending`: es läuft schon eine Anfrage für diesen Entwurf — nie zwei zugleich. `carried`: vom Vortag
// mitgenommen; eine Bestellung von gestern gehört nicht in den neuen Tag.
// `address`: bei Lieferung fehlt der Ort. `time`: bei einer Vorbestellung fehlt Datum oder Uhrzeit.
export type SubmitFailure = 'no_items' | 'address' | 'time' | 'sending' | 'created' | 'carried';

export type DraftSubmit =
  | { readonly ok: true; readonly draft: OrderDraft; readonly body: CreateOrderBody }
  | { readonly ok: false; readonly reason: SubmitFailure };

// Ein Schlüssel je Entwurf und Versuch: aus der Entwurfs-ID abgeleitet, ohne Kundenangaben.
function idempotencyKeyOf(draft: OrderDraft, attempt: number): string {
  return `${draft.id}.${attempt}`;
}

// Ausnahme vom Mindestbestellwert (FA-05 Ausnahme 4b): erst nach der Bestätigung „Trotzdem anlegen“,
// nur bei Lieferung. Wer sie geben darf, prüft der Server am Akteur der Sitzung.
export interface SubmitOptions {
  readonly waiveMinimumOrder?: true;
  // Der Wert, den der Server vorauswählt; er geht mit, wenn die Annahme nichts anderes gewählt hat.
  readonly preselectedMinutes?: number;
}

// Die Ausnahme anbieten nur, solange ein neuer Body entstehen kann: änderbar, Lieferung, von heute. Ein
// abgeschickter Entwurf schickt seinen Body unverändert (ADR 0043).
export function canWaiveMinimum(draft: OrderDraft): boolean {
  return (
    draft.submission.kind === 'editing' &&
    draft.orderType === 'delivery' &&
    draft.carriedFrom === null
  );
}

// Eine Dauer oder eine Wunschzeit, nie beides; `null`, wenn bei einer Vorbestellung etwas fehlt.
function timeBodyOf(
  time: DraftTime,
  preselected: number | undefined,
): Pick<CreateOrderBody, 'confirmed_minutes' | 'requested_time'> | null {
  if (time.when === 'preorder') {
    if (time.date === '' || time.clock === '') return null;
    return { requested_time: { date: time.date, time: time.clock } };
  }
  const minutes = time.minutes ?? preselected;
  return minutes === undefined ? {} : { confirmed_minutes: minutes };
}

function bodyOf(
  draft: OrderDraft,
  attempt: number,
  options: SubmitOptions,
): CreateOrderBody | SubmitFailure {
  if (draft.lines.length === 0) return 'no_items';
  const name = draft.customer.name.trim();
  // Mitnehmen: Gast am Tresen, kein Anruf — eine bei Abholung getippte Rufnummer geht nicht mit.
  const phone = draft.orderType === 'takeaway' ? '' : draft.customer.phone.trim();
  const note = draft.customer.note.trim();
  const time = timeBodyOf(draft.time, options.preselectedMinutes);
  if (time === null) return 'time';
  const common = {
    idempotency_key: idempotencyKeyOf(draft, attempt),
    items: draft.lines.map((line) => {
      const lineNote = line.note.trim();
      return { ...quoteItemOf(line), ...(lineNote === '' ? {} : { note: lineNote }) };
    }),
    ...(name === '' ? {} : { contact_name: name }),
    ...(phone === '' ? {} : { contact_phone: phone }),
    ...(note === '' ? {} : { note }),
    ...manualTotalOf(draft),
    ...combosOf(draft),
    ...time,
  };
  switch (draft.orderType) {
    case 'pickup':
      return { ...common, order_type: 'pickup' };
    case 'takeaway':
      return { ...common, order_type: 'takeaway' };
    case 'delivery': {
      // Eine Adresse, die bei Abholung stehen blieb, geht nur bei Lieferung mit.
      const address = deliveryAddressOf(draft.address);
      if (address === null) return 'address';
      return {
        ...common,
        order_type: 'delivery',
        delivery_address: address,
        ...(options.waiveMinimumOrder === true ? { waive_minimum_order: true } : {}),
        remember_customer: rememberAnswerOf(draft),
      };
    }
  }
}

// Was eine Lieferung auf „Adresse merken?“ schickt: die gegebene Antwort, solange die Frage dasteht, sonst
// `not_asked`. Abholung und Mitnehmen schicken nichts (fehlend heißt beim Server ebenso „nicht gefragt“).
function rememberAnswerOf(draft: OrderDraft): RememberCustomerAnswer {
  return rememberAsked(draft) ? (draft.remember ?? 'not_asked') : 'not_asked';
}

// Was beim Anlegen fehlen darf; die Bestellung trägt dann „Adresse nachtragen“ (ADR 0040, Nachtrag
// 2026-11-04). Der Ort gehört nicht dazu: Zone, Gebühr und Summe hängen an ihm.
export type AddressGapField = 'street' | 'houseNumber';

// In der Reihenfolge des Formulars; leer heißt: nichts fehlt.
export function addressGaps(address: DraftAddress): readonly AddressGapField[] {
  return [
    ...(address.street.trim() === '' ? (['street'] as const) : []),
    ...(address.houseNumber.trim() === '' ? (['houseNumber'] as const) : []),
  ];
}

type DeliveryBodyAddress = Extract<
  CreateOrderBody,
  { readonly order_type: 'delivery' }
>['delivery_address'];

// Adresse für den Body: PLZ und Ortsteil der Zone (nie ihre ID), der Rest getrimmt; was leer ist, fällt weg. `null`
// ohne Zone.
function deliveryAddressOf(address: DraftAddress): DeliveryBodyAddress | null {
  const { place } = address;
  if (place === null) return null;
  const street = address.street.trim();
  const houseNumber = address.houseNumber.trim();
  const floor = address.floor.trim();
  return {
    ...(street === '' ? {} : { street }),
    ...(houseNumber === '' ? {} : { house_number: houseNumber }),
    postal_code: place.postal_code,
    ...(place.district === null ? {} : { city_district: place.district }),
    ...(floor === '' ? {} : { floor }),
  };
}

// Body für `POST /api/orders`; der Entwurf geht in `sending`. Im gesperrten Entwurf derselbe Body
// (dasselbe Objekt) und dieselbe Summe der Vorschau: „Erneut versuchen“ schickt genau ihn. Leeres fällt
// weg, Rand-Leerraum wird abgeschnitten; Kanal, Akteur und Quittierung setzt der Server. `options`
// gilt nur für einen neuen Body, nie für die Wiederholung eines abgeschickten.
export function submitDraft(
  draft: OrderDraft,
  submittedTotal: Cents | null,
  options: SubmitOptions = {},
): DraftSubmit {
  const { submission } = draft;
  if (draft.carriedFrom !== null) return { ok: false, reason: 'carried' };
  switch (submission.kind) {
    case 'created':
      return { ok: false, reason: 'created' };
    case 'sending':
      return { ok: false, reason: 'sending' };
    case 'locked': {
      const { attempt, body, reason } = submission;
      const sending: DraftSubmission = {
        kind: 'sending',
        attempt,
        sends: submission.sends + 1,
        body,
        submittedTotal: submission.submittedTotal,
        previous: reason,
      };
      return { ok: true, draft: { ...draft, submission: sending }, body };
    }
    case 'editing': {
      const body = bodyOf(draft, submission.attempt, options);
      if (typeof body === 'string') return { ok: false, reason: body };
      const sending: DraftSubmission = {
        kind: 'sending',
        attempt: submission.attempt,
        sends: 1,
        body,
        submittedTotal,
        previous: null,
      };
      // Abholung und Mitnehmen: eine vom Wechsel stehengebliebene Adresse hat nach dem Absenden keinen
      // Zweck mehr und bleibt nicht auf dem Tablet (Absenden ist bewusst; den Schutz vor Fehltipps hat
      // nur der Umschalter der Bestellart).
      const address = draft.orderType === 'delivery' ? draft.address : EMPTY_ADDRESS;
      return { ok: true, draft: { ...draft, address, submission: sending }, body };
    }
  }
}

// Nach einem unklaren Ausgang (auch über eine abgelaufene Sitzung hinweg) ist keine Antwort mehr sicher.
function isUncertain(previous: LockReason | null): boolean {
  return previous === 'unclear' || previous === 'replay_rejected';
}

function locked(
  draft: OrderDraft,
  sending: Extract<DraftSubmission, { readonly kind: 'sending' }>,
  reason: LockReason,
): OrderDraft {
  const { attempt, sends, body, submittedTotal } = sending;
  return {
    ...draft,
    submission: { kind: 'locked', attempt, sends, body, submittedTotal, reason },
  };
}

// Angelegt wird nur aus dem Sendestand. Kundenangaben und Body werden verworfen: die Bestätigung braucht
// nur ID, Nummer und Summe, der Kopf die letzten Ziffern der gesendeten Rufnummer.
function completeSubmission(
  draft: OrderDraft,
  sending: Extract<DraftSubmission, { readonly kind: 'sending' }>,
  order: CreatedOrder,
): OrderDraft {
  return {
    ...draft,
    customer: EMPTY_CUSTOMER,
    address: EMPTY_ADDRESS,
    knownCustomer: false,
    submission: {
      kind: 'created',
      order,
      submittedTotal: sending.submittedTotal,
      phoneTail: phoneTailOf(sending.body.contact_phone ?? ''),
    },
  };
}

// Ausgang einer Anfrage, nur wenn der Entwurf noch genau in ihrem Sendestand ist (derselbe Body); sonst
// bleibt er unverändert — eine späte Antwort überschreibt nie einen neueren Stand, ein angelegter
// Entwurf wird nie überschrieben. Sicher ist eine Ablehnung nur beim ersten Senden.
export function applySendOutcome(
  draft: OrderDraft,
  body: CreateOrderBody,
  outcome: CreateOrderOutcome,
): OrderDraft {
  const { submission } = draft;
  if (submission.kind !== 'sending' || submission.body !== body) return draft;
  const uncertain = isUncertain(submission.previous);
  switch (outcome.status) {
    case 'created':
      return completeSubmission(draft, submission, {
        orderId: outcome.orderId,
        orderNumber: outcome.orderNumber,
      });
    case 'unclear':
      return locked(draft, submission, 'unclear');
    case 'session_expired':
      return locked(
        draft,
        submission,
        uncertain ? (submission.previous ?? 'unclear') : 'session_expired',
      );
    case 'rejected':
      if (uncertain) return locked(draft, submission, 'replay_rejected');
      // Vom Vortag mitgenommen: sicher nicht angelegt, aber nicht wieder änderbar.
      if (draft.carriedFrom !== null) return locked(draft, submission, 'rejected');
      return {
        ...draft,
        step: stepFor(outcome.error, outcome.paths, draft.step),
        submission: {
          kind: 'editing',
          attempt: submission.attempt + 1,
          rejection:
            outcome.formatPaths === undefined
              ? { error: outcome.error, paths: outcome.paths }
              : { error: outcome.error, paths: outcome.paths, formatPaths: outcome.formatPaths },
        },
      };
  }
}

// Wohin eine sichere Ablehnung führt: zum Feld (Schritt „Kunde“, bei Lieferung auch Adresse und
// Ort; die Rufnummer steht in beiden), zur Position oder unter dem Mindestbestellwert zu den
// Artikeln (Schritt „Artikel“); sonst bleibt der Schritt.
function stepFor(
  error: CreateRejectionCode,
  paths: readonly string[],
  current: DraftStep,
): DraftStep {
  if (isLineError(error) || error === 'below_minimum_order') return 'items';
  if (isPlaceError(error) || error === 'requested_time_past') return 'customer';
  const path = paths[0];
  if (path === undefined) return current;
  if (path.startsWith('items.')) return 'items';
  if (path === 'contact_name' || path === 'note' || path.startsWith('delivery_address.')) {
    return 'customer';
  }
  if (path === 'confirmed_minutes' || path.startsWith('requested_time')) return 'customer';
  return current;
}

// Gesetzter Gesamtpreis für Body und Vorschau, auch 0; nicht gesetzt → kein Feld.
function manualTotalOf(draft: OrderDraft): { readonly manual_total_cents?: Cents } {
  return draft.manualTotalCents === null ? {} : { manual_total_cents: draft.manualTotalCents };
}

// Position ohne Notiz, so wie die Vorschau rechnet; keine Extras oder Weggelassenes → kein Feld.
function quoteItemOf(line: DraftLine) {
  return {
    item_id: line.itemId,
    variant_id: line.variantId,
    quantity: line.quantity,
    ...(line.choiceIds.length === 0 ? {} : { choice_ids: line.choiceIds }),
    ...(line.optionIds.length === 0 ? {} : { option_ids: line.optionIds }),
    ...(line.removedIngredientIds.length === 0
      ? {}
      : { removed_ingredient_ids: line.removedIngredientIds }),
  };
}

// Body für `POST /api/orders/preview`. `null`, wenn es nichts zu rechnen gibt: ohne Position. Von der
// Adresse nur PLZ und Ortsteil des Ortes; ohne Ort fehlt sie, dann nennt der Server den Warenwert (ADR
// 0040, Nachtrag 2026-11-03). Die Positionsnotiz geht nie in die Vorschau: sie ändert keinen Betrag, und
// das Schema kennt sie nicht.
export function quoteDraftOf(draft: OrderDraft): OrderQuoteDraft | null {
  // Angelegt: die Bestätigung nennt die Summe des Servers; es gibt nichts mehr zu rechnen.
  if (draft.lines.length === 0 || draft.submission.kind === 'created') return null;
  const items = draft.lines.map(quoteItemOf);
  const { time } = draft;
  // Nur eine Vorbestellung mit Datum fragt nach der Wunschzeit. Die Dauer ändert keinen Betrag.
  const manual = {
    ...manualTotalOf(draft),
    ...combosOf(draft),
    ...(time.when === 'preorder' && time.date !== ''
      ? { requested_time: { date: time.date, time: time.clock === '' ? null : time.clock } }
      : {}),
  };
  if (draft.orderType === 'pickup') return { order_type: 'pickup', items, ...manual };
  if (draft.orderType === 'takeaway') return { order_type: 'takeaway', items, ...manual };
  const { place } = draft.address;
  if (place === null) return { order_type: 'delivery', items, ...manual };
  return {
    order_type: 'delivery',
    items,
    ...manual,
    delivery_address: {
      postal_code: place.postal_code,
      ...(place.district === null ? {} : { city_district: place.district }),
    },
  };
}

// Schlüssel der Fassung, zu der die Vorschau rechnet: der Body von `quoteDraftOf` und die Runde (`previewRoundOf`);
// `''`, wenn es nichts zu rechnen gibt. Der Vorschau-Hook führt seine Fassungen danach, und eine Kombi-Wahl prüft
// damit, ob ein Vorschlag noch zum Zettel gehört — beide mit demselben Schlüssel.
export function quoteKeyOf(draft: OrderDraft): string {
  const body = quoteDraftOf(draft);
  return body === null ? '' : `${JSON.stringify(body)}|${previewRoundOf(draft)}`;
}

// --- Mehrere Entwürfe ------------------------------------------------------------------------------

// Mehrere Entwürfe nebeneinander (Prototyp annahme-bestellung): am Tresen laufen Anrufe parallel (zweiter
// Anruf, Gast am Tresen), und jede Eingabe braucht ihre eigene, stabile ID — sie wird beim Anlegen der
// Idempotenz-Schlüssel, damit dieselbe Eingabe genau eine Bestellung ergibt, auch nach einer Wiederholung.
// Höchstens `MAX_DRAFTS`: der Umschalter im Kopf trägt nicht mehr, und mehr Anrufe parallel führt niemand.
// Angelegte und gesperrte Eingaben zählen mit, solange sie im Kopf stehen.
export const MAX_DRAFTS = 3;

// `businessDay`: der zuletzt vom Server gemeldete Geschäftstag (`null`, solange keiner bekannt ist).
// `dayDiscards`: wie viele Eingaben mit Inhalt beim Tageswechsel verworfen wurden — die Hülle sagt es an.
export interface DraftsState {
  readonly drafts: readonly OrderDraft[];
  readonly activeId: string | null;
  readonly businessDay: string | null;
  readonly dayDiscards: number;
}

export function emptyDrafts(): DraftsState {
  return { drafts: [], activeId: null, businessDay: null, dayDiscards: 0 };
}

// Hat der Entwurf etwas, das beim Verwerfen verloren ginge (Position oder Kundenangabe)?
export function hasContent(draft: OrderDraft): boolean {
  const { name, phone, note } = draft.customer;
  const { street, houseNumber, floor, place } = draft.address;
  return (
    draft.lines.length > 0 ||
    [name, phone, note, street, houseNumber, floor].some((value) => value !== '') ||
    place !== null
  );
}

// Leer: nichts aufgenommen, nichts getippt, nicht abgeschickt — kann ohne Verlust weiterverwendet oder
// ohne Rückfrage verworfen werden.
export function isEmptyDraft(draft: OrderDraft): boolean {
  return draft.submission.kind === 'editing' && !hasContent(draft);
}

// Verlöre ein Neuladen hier etwas (ADR 0042)? Auch eine angelegte Eingabe: ihre Bestätigung nennt die
// Bestellnummer, und im Hintergrund angelegt hat sie noch niemand gesehen.
export function draftHoldsWork(draft: OrderDraft): boolean {
  return !isEmptyDraft(draft);
}

export function canOpenDraft(state: DraftsState): boolean {
  return state.drafts.length < MAX_DRAFTS;
}

// An der Grenze bleibt der Zustand derselbe; ob Platz ist, sagt vorher `canOpenDraft`.
export function openDraft(state: DraftsState, id: string, orderType: OrderType): DraftsState {
  if (!canOpenDraft(state)) return state;
  return { ...state, drafts: [...state.drafts, createDraft(id, orderType)], activeId: id };
}

// Umschalten ändert nur, welche Eingabe zu sehen ist.
export function selectDraft(state: DraftsState, id: string): DraftsState {
  if (state.activeId === id || !state.drafts.some((draft) => draft.id === id)) return state;
  return { ...state, activeId: id };
}

export function activeDraft(state: DraftsState): OrderDraft | null {
  return state.drafts.find((draft) => draft.id === state.activeId) ?? null;
}

// Bestätigt oder verworfen: der Entwurf verschwindet. War er offen, rückt die zuletzt geöffnete übrige
// Eingabe nach (wie im Prototyp); ist keine mehr da, ist keine offen.
export function closeDraft(state: DraftsState, id: string): DraftsState {
  const drafts = state.drafts.filter((draft) => draft.id !== id);
  const activeId = state.activeId === id ? (drafts[drafts.length - 1]?.id ?? null) : state.activeId;
  return { ...state, drafts, activeId };
}

// Eine Eingabe mit Kundenangaben bleibt höchstens bis zum Ende des Geschäftstags auf dem Tablet. Den Tag
// meldet der Server (Sitzung); der Client hat keine eigene Uhr dafür. Beim Wechsel fallen änderbare
// Entwürfe weg. Gesperrte und sendende bleiben — sie verschwinden nur über „Eingabe verwerfen“, weil offen
// ist, ob die Bestellung entstand — und tragen danach den Tag, von dem sie stammen. Ein angelegter
// Entwurf bleibt, bis seine Bestätigung erledigt ist (er hat keine Kundenangaben mehr).
export function observeBusinessDay(state: DraftsState, day: string): DraftsState {
  const previous = state.businessDay;
  if (previous === day) return state;
  if (previous === null) return { ...state, businessDay: day };
  const kept: OrderDraft[] = [];
  let discarded = 0;
  for (const draft of state.drafts) {
    const { kind } = draft.submission;
    if (kind === 'editing') {
      if (hasContent(draft)) discarded += 1;
      continue;
    }
    const carry = (kind === 'sending' || kind === 'locked') && draft.carriedFrom === null;
    kept.push(carry ? { ...draft, carriedFrom: previous } : draft);
  }
  return {
    drafts: kept,
    activeId: kept.some((draft) => draft.id === state.activeId) ? state.activeId : null,
    businessDay: day,
    dayDiscards: state.dayDiscards + discarded,
  };
}

export function updateDraft(
  state: DraftsState,
  id: string,
  update: (draft: OrderDraft) => OrderDraft,
): DraftsState {
  const current = state.drafts.find((draft) => draft.id === id);
  if (current === undefined) return state;
  const next = update(current);
  if (next === current) return state;
  return {
    ...state,
    drafts: state.drafts.map((draft) => (draft.id === id ? next : draft)),
  };
}

// --- ID eines Entwurfs -----------------------------------------------------------------------------

// `randomUUID` gibt es nur im sicheren Kontext (HTTPS, localhost); `getRandomValues` überall. Ohne
// `randomUUID` entsteht eine UUID v4 aus 16 Zufallsbytes, damit das Öffnen einer Eingabe nie scheitert.
export interface RandomSource {
  getRandomValues(array: Uint8Array<ArrayBuffer>): Uint8Array;
  readonly randomUUID?: (() => string) | undefined;
}

export function newDraftId(source: RandomSource = crypto): string {
  if (typeof source.randomUUID === 'function') return source.randomUUID();
  const bytes = source.getRandomValues(new Uint8Array(16));
  // Version 4 und Variante 10xx nach RFC 9562.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
