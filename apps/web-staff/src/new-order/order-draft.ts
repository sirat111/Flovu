import {
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_PHONE_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_QUANTITY,
  type Cents,
  type CreateOrderBody,
  type OrderQuoteDraft,
  type OrderType,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, CreateRejectionCode } from '../api/new-order';

// Entwurf einer Bestellung von Hand, bevor sie angelegt wird: Bestellart und Positionen (Artikel, Größe,
// Menge, Extras, Positionsnotiz). Bewusst ohne Preise und Summen — die rechnet nur der Server (Regel 5). Jede Eingabe ist ein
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
  // Gewählte Extras (nur die Auswahl, nie ein Aufpreis — den rechnet der Server je Größe).
  readonly optionIds: readonly string[];
  // Positionsnotiz so, wie sie getippt ist; abgeschnitten wird erst im Body.
  readonly note: string;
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

export interface CreatedOrder {
  readonly orderId: string;
  readonly orderNumber: string;
}

// Letzte sichere Ablehnung: nur Code und Feldpfade, nie Werte.
export interface DraftRejection {
  readonly error: CreateRejectionCode;
  readonly paths: readonly string[];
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
// übersteht. `attempt` zählt die Schlüssel des Entwurfs: nur eine sichere Ablehnung gibt einen neuen.
// `sending` und `locked` tragen den abgeschickten Body: der Server prüft beim Replay den Body nicht,
// deshalb geht genau dieser Body noch einmal hinaus und nichts am Entwurf ist änderbar. `previous`: der
// Sperrgrund vor dieser Wiederholung (`null` beim ersten Senden). `submittedTotal`: Summe der Vorschau
// beim Absenden, für den Abgleich in der Bestätigung. Nach dem Anlegen bleiben nur ID, Nummer und diese
// Summe und die letzten drei Ziffern der Rufnummer (für Kopf und Ansage) — Kundenangaben und Body werden
// verworfen.
export type DraftSubmission =
  | {
      readonly kind: 'editing';
      readonly attempt: number;
      readonly rejection: DraftRejection | null;
    }
  | {
      readonly kind: 'sending';
      readonly attempt: number;
      readonly body: CreateOrderBody;
      readonly submittedTotal: Cents | null;
      readonly previous: LockReason | null;
    }
  | {
      readonly kind: 'locked';
      readonly attempt: number;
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
  readonly submission: DraftSubmission;
  // Geschäftstag, von dem ein gesperrter oder sendender Entwurf über einen Tageswechsel mitgenommen wurde;
  // `null` für einen Entwurf von heute.
  readonly carriedFrom: string | null;
}

export type DraftEditFailure =
  'position_limit' | 'quantity_limit' | 'option_limit' | 'unknown_line' | 'field_limit' | 'locked';

export type DraftEdit =
  | { readonly ok: true; readonly draft: OrderDraft }
  | { readonly ok: false; readonly reason: DraftEditFailure };

const EMPTY_CUSTOMER: DraftCustomer = { name: '', phone: '', note: '' };

export function createDraft(id: string, orderType: OrderType): OrderDraft {
  return {
    id,
    orderType,
    step: 'items',
    lines: [],
    nextLineNo: 1,
    customer: EMPTY_CUSTOMER,
    submission: { kind: 'editing', attempt: 1, rejection: null },
    carriedFrom: null,
  };
}

// Abgeschickt (läuft, Ausgang offen) oder angelegt: dann ist nichts am Entwurf änderbar.
export function isLocked(draft: OrderDraft): boolean {
  return draft.submission.kind !== 'editing';
}

const LOCKED: DraftEdit = { ok: false, reason: 'locked' };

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
function withoutLine(
  rejection: DraftRejection | null,
  index: number,
  removed: boolean,
): DraftRejection | null {
  if (rejection === null) return null;
  const { error } = rejection;
  if (error === 'item_unavailable' || error === 'not_found' || error === 'price_missing') {
    return null;
  }
  const paths: string[] = [];
  for (const path of rejection.paths) {
    const match = LINE_PATH.exec(path);
    if (match === null) {
      paths.push(path);
      continue;
    }
    const at = Number(match[1]);
    if (at === index) continue;
    paths.push(removed && at > index ? `items.${at - 1}${match[2] ?? ''}` : path);
  }
  if (paths.length === rejection.paths.length && paths.every((p, i) => p === rejection.paths[i])) {
    return rejection;
  }
  return paths.length === 0 ? null : { ...rejection, paths };
}

function isPlain(line: DraftLine): boolean {
  return line.optionIds.length === 0 && line.note.trim() === '';
}

// Gleicher Artikel in gleicher Größe ohne Extras und Notiz erhöht die Menge statt einer neuen Zeile (wie
// im Prototyp); eine Zeile mit Extras oder Notiz bleibt, wie sie ist.
export function addItem(draft: OrderDraft, itemId: string, variantId: string): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const same = draft.lines.find(
    (line) => line.itemId === itemId && line.variantId === variantId && isPlain(line),
  );
  if (same !== undefined) return changeQuantity(draft, same.lineId, 1);
  if (draft.lines.length >= MAX_ORDER_POSITIONS) return { ok: false, reason: 'position_limit' };
  const line: DraftLine = {
    lineId: `p${draft.nextLineNo}`,
    itemId,
    variantId,
    quantity: 1,
    optionIds: [],
    note: '',
  };
  return {
    ok: true,
    draft: { ...draft, lines: [...draft.lines, line], nextLineNo: draft.nextLineNo + 1 },
  };
}

// Unter 1 fällt die Zeile weg (der Minus-Knopf heißt dann „Entfernen“).
export function changeQuantity(draft: OrderDraft, lineId: string, delta: 1 | -1): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const line = draft.lines.find((candidate) => candidate.lineId === lineId);
  if (line === undefined) return { ok: false, reason: 'unknown_line' };
  const quantity = line.quantity + delta;
  if (quantity > MAX_POSITION_QUANTITY) return { ok: false, reason: 'quantity_limit' };
  if (quantity < 1) return removeLine(draft, lineId);
  return withLines(
    draft,
    draft.lines.map((candidate) =>
      candidate.lineId === lineId ? { ...candidate, quantity } : candidate,
    ),
    draft.lines.indexOf(line),
    false,
  );
}

export function removeLine(draft: OrderDraft, lineId: string): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const index = draft.lines.findIndex((line) => line.lineId === lineId);
  if (index < 0) return { ok: false, reason: 'unknown_line' };
  return withLines(
    draft,
    draft.lines.filter((line) => line.lineId !== lineId),
    index,
    true,
  );
}

// Eine Zeile ersetzen (Extras, Notiz); eine Ablehnung dieser Position ist damit erledigt.
function editLine(
  draft: OrderDraft,
  lineId: string,
  change: (line: DraftLine) => DraftLine | DraftEditFailure,
): DraftEdit {
  if (isLocked(draft)) return LOCKED;
  const index = draft.lines.findIndex((line) => line.lineId === lineId);
  const line = draft.lines[index];
  if (line === undefined) return { ok: false, reason: 'unknown_line' };
  const next = change(line);
  if (typeof next === 'string') return { ok: false, reason: next };
  if (next === line) return { ok: true, draft };
  return withLines(
    draft,
    draft.lines.map((candidate) => (candidate === line ? next : candidate)),
    index,
    false,
  );
}

// Ein Extra aufnehmen; ein schon gewähltes bleibt einmal (das Schema lehnt Doppelte ab). `cardOrder`:
// die IDs der Extras in der Reihenfolge der Karte — danach geordnet, damit Zettel und Bon gleich lesen.
export function addOption(
  draft: OrderDraft,
  lineId: string,
  optionId: string,
  cardOrder: readonly string[],
): DraftEdit {
  return editLine(draft, lineId, (line) => {
    if (line.optionIds.includes(optionId)) return line;
    if (line.optionIds.length >= MAX_POSITION_OPTIONS) return 'option_limit';
    const rank = (id: string) => {
      const at = cardOrder.indexOf(id);
      return at < 0 ? cardOrder.length : at;
    };
    const optionIds = [...line.optionIds, optionId].sort((a, b) => rank(a) - rank(b));
    return { ...line, optionIds };
  });
}

export function removeOption(draft: OrderDraft, lineId: string, optionId: string): DraftEdit {
  return editLine(draft, lineId, (line) =>
    line.optionIds.includes(optionId)
      ? { ...line, optionIds: line.optionIds.filter((id) => id !== optionId) }
      : line,
  );
}

// Grenze am rohen Wert: das Feld trägt dieselbe Grenze als `maxLength`.
export function setLineNote(draft: OrderDraft, lineId: string, note: string): DraftEdit {
  return editLine(draft, lineId, (line) => {
    if (note.length > MAX_POSITION_NOTE_LENGTH) return 'field_limit';
    return line.note === note ? line : { ...line, note };
  });
}

function sameLine(a: DraftLine, b: DraftLine): boolean {
  return (
    a.itemId === b.itemId &&
    a.variantId === b.variantId &&
    a.note.trim() === b.note.trim() &&
    a.optionIds.length === b.optionIds.length &&
    a.optionIds.every((id) => b.optionIds.includes(id))
  );
}

// Ist die Position einer anderen gleich (gleiche Extras, gleiche Notiz ohne Rand-Leerraum), werden beide
// zu einer zusammengefasst (`twin` im Prototyp): die vordere bleibt und trägt beide Mengen. Über die
// Höchstmenge wird nicht zusammengefasst — es ginge Menge verloren. Ohne Wirkung derselbe Entwurf.
export function mergeTwins(draft: OrderDraft, lineId: string): OrderDraft {
  if (isLocked(draft)) return draft;
  const index = draft.lines.findIndex((line) => line.lineId === lineId);
  const line = draft.lines[index];
  if (line === undefined) return draft;
  const twinIndex = draft.lines.findIndex(
    (candidate, at) => at !== index && sameLine(candidate, line),
  );
  const twin = draft.lines[twinIndex];
  if (twin === undefined) return draft;
  const quantity = line.quantity + twin.quantity;
  if (quantity > MAX_POSITION_QUANTITY) return draft;
  const keptIndex = Math.min(index, twinIndex);
  const goneIndex = Math.max(index, twinIndex);
  const lines = draft.lines
    .map((candidate, at) => (at === keptIndex ? { ...candidate, quantity } : candidate))
    .filter((_, at) => at !== goneIndex);
  const { submission } = draft;
  // Gesperrt ist hier ausgeschlossen (oben); der Typ verlangt die Prüfung trotzdem.
  if (submission.kind !== 'editing') return draft;
  // Beide Positionen sind geändert: eine Ablehnung, die eine von ihnen betraf, ist erledigt.
  const rejection = withoutLine(
    withoutLine(submission.rejection, keptIndex, false),
    goneIndex,
    true,
  );
  return { ...draft, lines, submission: { ...submission, rejection } };
}

// Gleiche Bestellart oder gesperrter Entwurf: derselbe Entwurf, also keine neue Fassung und keine neue
// Vorschau. Mitnehmen ist der Gast am Tresen, kein Anruf: eine getippte Rufnummer fällt weg, damit sie
// weder im Kopf steht noch beim Zurückwechseln unbemerkt wieder mitgeht.
export function setOrderType(draft: OrderDraft, orderType: OrderType): OrderDraft {
  if (draft.orderType === orderType || isLocked(draft)) return draft;
  if (orderType !== 'takeaway' || draft.customer.phone === '') return { ...draft, orderType };
  return { ...draft, orderType, customer: { ...draft.customer, phone: '' } };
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
  return {
    ok: true,
    draft: {
      ...draft,
      customer: { ...draft.customer, [field]: value },
      submission: { ...submission, rejection: withoutField(submission.rejection, field) },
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
  if (rejection === null) return null;
  const path = PATH_OF_FIELD[field];
  if (!rejection.paths.includes(path)) return rejection;
  const paths = rejection.paths.filter((candidate) => candidate !== path);
  return paths.length === 0 ? null : { ...rejection, paths };
}

// --- Anlegen -----------------------------------------------------------------------------------------

// `sending`: es läuft schon eine Anfrage für diesen Entwurf — nie zwei zugleich. `carried`: vom Vortag
// mitgenommen; eine Bestellung von gestern gehört nicht in den neuen Tag.
export type SubmitFailure = 'no_items' | 'delivery' | 'sending' | 'created' | 'carried';

export type DraftSubmit =
  | { readonly ok: true; readonly draft: OrderDraft; readonly body: CreateOrderBody }
  | { readonly ok: false; readonly reason: SubmitFailure };

// Ein Schlüssel je Entwurf und Versuch: aus der Entwurfs-ID abgeleitet, ohne Kundenangaben.
function idempotencyKeyOf(draft: OrderDraft, attempt: number): string {
  return `${draft.id}.${attempt}`;
}

function bodyOf(draft: OrderDraft, attempt: number): CreateOrderBody | SubmitFailure {
  if (draft.lines.length === 0) return 'no_items';
  if (draft.orderType === 'delivery') return 'delivery';
  const name = draft.customer.name.trim();
  // Mitnehmen: Gast am Tresen, kein Anruf — eine bei Abholung getippte Rufnummer geht nicht mit.
  const phone = draft.orderType === 'takeaway' ? '' : draft.customer.phone.trim();
  const note = draft.customer.note.trim();
  return {
    order_type: draft.orderType,
    idempotency_key: idempotencyKeyOf(draft, attempt),
    items: draft.lines.map((line) => {
      const lineNote = line.note.trim();
      return { ...quoteItemOf(line), ...(lineNote === '' ? {} : { note: lineNote }) };
    }),
    ...(name === '' ? {} : { contact_name: name }),
    ...(phone === '' ? {} : { contact_phone: phone }),
    ...(note === '' ? {} : { note }),
  };
}

// Body für `POST /api/orders`; der Entwurf geht in `sending`. Im gesperrten Entwurf derselbe Body
// (dasselbe Objekt) und dieselbe Summe der Vorschau: „Erneut versuchen“ schickt genau ihn. Leeres fällt
// weg, Rand-Leerraum wird abgeschnitten; Kanal, Akteur und Quittierung setzt der Server.
export function submitDraft(draft: OrderDraft, submittedTotal: Cents | null): DraftSubmit {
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
        body,
        submittedTotal: submission.submittedTotal,
        previous: reason,
      };
      return { ok: true, draft: { ...draft, submission: sending }, body };
    }
    case 'editing': {
      const body = bodyOf(draft, submission.attempt);
      if (typeof body === 'string') return { ok: false, reason: body };
      const sending: DraftSubmission = {
        kind: 'sending',
        attempt: submission.attempt,
        body,
        submittedTotal,
        previous: null,
      };
      return { ok: true, draft: { ...draft, submission: sending }, body };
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
  const { attempt, body, submittedTotal } = sending;
  return { ...draft, submission: { kind: 'locked', attempt, body, submittedTotal, reason } };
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
          rejection: { error: outcome.error, paths: outcome.paths },
        },
      };
  }
}

// Wohin eine sichere Ablehnung führt: zum Feld (Schritt „Kunde“; die Rufnummer steht in beiden) oder zur
// Position (Schritt „Artikel“); sonst bleibt der Schritt.
function stepFor(
  error: CreateRejectionCode,
  paths: readonly string[],
  current: DraftStep,
): DraftStep {
  if (error === 'item_unavailable' || error === 'not_found' || error === 'price_missing') {
    return 'items';
  }
  const path = paths[0];
  if (path === undefined) return current;
  if (path.startsWith('items.')) return 'items';
  if (path === 'contact_name' || path === 'note') return 'customer';
  return current;
}

// Body für `POST /api/orders/preview`. `null`, wenn es nichts zu rechnen gibt: ohne Position, und bei
// Lieferung, solange kein Ort gewählt werden kann (Beträge erst mit dem Ort).
// Position ohne Notiz, so wie die Vorschau rechnet; keine Extras → kein Feld.
function quoteItemOf(line: DraftLine) {
  return {
    item_id: line.itemId,
    variant_id: line.variantId,
    quantity: line.quantity,
    ...(line.optionIds.length === 0 ? {} : { option_ids: line.optionIds }),
  };
}

// Die Positionsnotiz geht nie in die Vorschau: sie ändert keinen Betrag, und das Schema kennt sie nicht.
export function quoteDraftOf(draft: OrderDraft): OrderQuoteDraft | null {
  if (draft.lines.length === 0) return null;
  const items = draft.lines.map(quoteItemOf);
  if (draft.orderType === 'pickup') return { order_type: 'pickup', items };
  if (draft.orderType === 'takeaway') return { order_type: 'takeaway', items };
  return null;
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
  return draft.lines.length > 0 || name !== '' || phone !== '' || note !== '';
}

// Leer: nichts aufgenommen, nichts getippt, nicht abgeschickt — kann ohne Verlust weiterverwendet oder
// ohne Rückfrage verworfen werden.
export function isEmptyDraft(draft: OrderDraft): boolean {
  return draft.submission.kind === 'editing' && !hasContent(draft);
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
