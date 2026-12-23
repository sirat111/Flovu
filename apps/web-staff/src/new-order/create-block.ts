import type { Cents, OrderPreviewResponse } from '@fluvo/schemas';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { formatCents } from '../orders/format';
import { placeSaid, placeSentence } from './delivery-format';
import { minimumLockText, openAddressLockText } from './person-exceptions';
import {
  addressGaps,
  canWaiveMinimum,
  hasContent,
  rememberAsked,
  type AddressGapField,
  type DraftLine,
  type OrderDraft,
  type SubmitOptions,
} from './order-draft';
import { previewRejectionOf, type OrderPreviewState } from './use-order-preview';

// Ob und warum „Bestellung anlegen“ auf der Seite „Neue Bestellung“ geht: Sperrgrund, Mindestbestellwert,
// fehlende Angaben für die Rückfrage und was beim Senden mitgeht. Alles aus Entwurf, Vorschau und
// Verbindung abgeleitet, ohne Zustand.

// Anlegen: geht es noch nicht, ist der Knopf da, aber als nicht verfügbar markiert und nennt den
// Grund — wie der Prototyp jedes noch nicht mögliche Anlegen zeigt. Ohne Ort gibt es keine Zone und
// keine Summe, also keine Lieferung; der Tipp führt zum Ort. Straße und Hausnummer dürfen fehlen, das
// nennt das Blatt vor dem Anlegen (ADR 0040, Nachtrag 2026-11-04).
const NO_ITEMS_TEXT = 'Noch kein Artikel auf dem Zettel.';
export const PLACE_MISSING_TEXT = 'Erst die Zone wählen: Liefergebühr und Lieferzeit hängen daran.';

// Warum „Bestellung anlegen“ nicht geht: `shown` steht sichtbar am Knopf, `said` ist die Ansage
// beim Tipp — eine Ansage nennt nie einen Betrag.
export interface BlockReason {
  readonly shown: string;
  readonly said: string;
  // Sperrt eine abgelehnte Kombi: die Kennung ihrer Gruppe.
  readonly comboRelease?: string;
  // Sperrt eine Ausnahme, die nur eine Person des Restaurants geben darf: was sie auflöst.
  readonly exception?: 'address' | 'minimum';
}

function blockOf(text: string): BlockReason {
  return { shown: text, said: text };
}

// Was die Vorschau einer Lieferung am Ort ablehnt, legt auch `createOrder` nicht an; Grund wie im
// Prototyp. Unter dem Mindestbestellwert sperrt nichts: angelegt wird dann nur als Ausnahme (FA-05
// Ausnahme 4b), nach Rückfrage im Blatt.
function deliveryBlockOf(preview: OrderPreviewResponse): BlockReason | null {
  if (preview.quote.order_type !== 'delivery') return null;
  switch (previewRejectionOf(preview)) {
    case 'outside_delivery_area':
      return {
        shown: placeSentence('outside_delivery_area'),
        said: placeSaid('outside_delivery_area'),
      };
    case 'delivery_unavailable':
      return {
        shown: placeSentence('delivery_unavailable'),
        said: placeSaid('delivery_unavailable'),
      };
    default:
      return null;
  }
}

// Stelle der Position, die das Urteil der Vorschau als „aus“ nennt. Wie im Prototyp sperrt das vorab; was
// sonst an einer Position hängt (nicht auf der Karte, kein Preis), entscheidet erst der Server beim Anlegen.
function unavailableIndexOf(preview: OrderPreviewResponse): number | null {
  const { goods } = preview.quote;
  if (previewRejectionOf(preview) !== 'item_unavailable' || goods.ok) return null;
  return goods.item_index;
}

// Fehlbetrag und Mindestwert einer Lieferung unter dem Mindestbestellwert, nur aus der Vorschau des
// Servers; `null` ohne eine solche Vorschau.
export interface MinimumShortfall {
  readonly shortfallCents: Cents;
  readonly minimumCents: Cents;
}

function minimumShortfallOf(preview: OrderPreviewState): MinimumShortfall | null {
  if (preview.kind !== 'ready') return null;
  const { quote } = preview.preview;
  if (previewRejectionOf(preview.preview) !== 'below_minimum_order') return null;
  if (quote.order_type !== 'delivery' || quote.charge === null) return null;
  return {
    shortfallCents: quote.charge.minimum_order_shortfall_cents,
    minimumCents: quote.delivery.terms.min_order_cents,
  };
}

// Leeres Feld im Blatt; die Reihenfolge ist die, in der „Zurück zum Ausfüllen“ den Fokus setzt. `remember`: die
// unbeantwortete Frage „Adresse merken?“ (FA-05 T3).
export interface MissingField {
  readonly field: 'name' | 'phone' | AddressGapField | 'remember';
  readonly text: string;
}

const NAME_MISSING: MissingField = { field: 'name', text: 'Name leer.' };
const PHONE_MISSING: MissingField = { field: 'phone', text: 'Rufnummer leer.' };
// Wie im Prototyp: „Trotzdem anlegen“ legt dann ohne Kundeneintrag an.
const REMEMBER_MISSING: MissingField = {
  field: 'remember',
  text: 'Nicht gefragt: wird nicht gemerkt.',
};
const ADDRESS_GAP_MISSING: Readonly<Record<AddressGapField, MissingField>> = {
  street: { field: 'street', text: 'Straße leer.' },
  houseNumber: { field: 'houseNumber', text: 'Hausnummer leer.' },
};

export function isAddressGap(field: MissingField['field']): field is AddressGapField {
  return field === 'street' || field === 'houseNumber';
}

// Ohne gesicherte Verbindung kein Anlegen (ADR 0013: auf Papier, keine Warteschlange); der Grund steht
// am Knopf und geht jedem anderen vor. Bei gestörtem Server (5xx) ebenso, mit eigenem Grund. Während der
// Prüfung nur kurz warten.
const OFFLINE_REASON = 'Offline: diese Bestellung auf Papier aufnehmen.';
const DEGRADED_REASON = 'Server gestört: diese Bestellung auf Papier aufnehmen.';
const CHECKING_REASON = 'Verbindung wird geprüft — einen Moment.';
// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier: Der ist eine Anweisung an das Personal.
const OFFLINE_REASON_NO_PAPER = 'Offline: Anlegen geht erst wieder mit Verbindung.';
const DEGRADED_REASON_NO_PAPER =
  'Server gestört: Anlegen geht erst wieder, wenn der Server antwortet.';

export function connectionReasonOf(connection: ConnectionStatus, withPaper = true): string | null {
  switch (connection) {
    case 'offline':
      return withPaper ? OFFLINE_REASON : OFFLINE_REASON_NO_PAPER;
    case 'degraded':
      return withPaper ? DEGRADED_REASON : DEGRADED_REASON_NO_PAPER;
    case 'checking':
      return CHECKING_REASON;
    case 'online':
      return null;
  }
}

// Nach der Rückkehr, für Eingaben, die während der Störung offen waren: eine gesperrte wird nie von selbst
// gesendet (ADR 0043); eine änderbare mit Inhalt kann schon auf Papier stehen.
const BACK_ONLINE_LOCKED_TEXT =
  'Verbindung wieder da — erst in der Übersicht prüfen, dann erneut versuchen oder verwerfen.';
const OPEN_DURING_OUTAGE_TEXT =
  'Während der Störung offen — schon auf Papier aufgenommen? Dann verwerfen, nicht zusätzlich anlegen.';

// Hinweis nach der Rückkehr für eine Eingabe, die während der Störung offen war; er hängt am Knopf.
export function outageTextOf(
  draft: OrderDraft,
  openDuringOutage: boolean,
  offline: boolean,
  withPaper = true,
): string | null {
  if (!openDuringOutage || offline) return null;
  const { submission } = draft;
  if (submission.kind === 'locked') return BACK_ONLINE_LOCKED_TEXT;
  return withPaper && submission.kind === 'editing' && hasContent(draft)
    ? OPEN_DURING_OUTAGE_TEXT
    : null;
}

// Gründe, die schon vor dem Anlegen feststehen; die Reihenfolge ist der Vorrang.
interface BlockInput {
  readonly connectionReason: string | null;
  readonly lineCount: number;
  readonly choiceBlock: string | null;
  readonly closedReason: string | null;
  readonly preorderBlock: string | null;
  readonly comboBlock: { readonly comboId: string; readonly text: string } | null;
  readonly placeMissing: boolean;
  readonly unavailableLine: number | null;
  readonly unavailableName: string;
  readonly preview: OrderPreviewState;
  readonly exceptionBlock: BlockReason | null;
}

function createBlockOf(input: BlockInput): BlockReason | null {
  if (input.connectionReason !== null) return blockOf(input.connectionReason);
  if (input.lineCount === 0) return blockOf(NO_ITEMS_TEXT);
  if (input.choiceBlock !== null) return blockOf(input.choiceBlock);
  if (input.closedReason !== null) return blockOf(input.closedReason);
  if (input.preorderBlock !== null) return blockOf(input.preorderBlock);
  if (input.comboBlock !== null) {
    return { ...blockOf(input.comboBlock.text), comboRelease: input.comboBlock.comboId };
  }
  if (input.placeMissing) return blockOf(PLACE_MISSING_TEXT);
  if (input.unavailableLine !== null) {
    return blockOf(`${input.unavailableName} ist inzwischen aus. Entfernen oder ersetzen.`);
  }
  const place = input.preview.kind === 'ready' ? deliveryBlockOf(input.preview.preview) : null;
  return place ?? input.exceptionBlock;
}

// Was nur als Ausnahme einer Person des Restaurants ginge und hier gesperrt ist: erst die leeren Adressfelder, dann der
// Mindestbestellwert.
function exceptionBlockOf(
  draft: OrderDraft,
  belowMinimum: boolean,
  shortfall: MinimumShortfall | null,
): BlockReason | null {
  const gaps = draft.orderType === 'delivery' ? addressGaps(draft.address) : [];
  if (gaps.length > 0) return { ...blockOf(openAddressLockText(gaps)), exception: 'address' };
  if (!belowMinimum) return null;
  return {
    shown: minimumLockText(shortfall?.minimumCents ?? null),
    said: minimumLockText(null),
    exception: 'minimum',
  };
}

// Unter dem Mindestbestellwert, laut Vorschau oder letzter sicherer Ablehnung: Anlegen nur als
// Ausnahme.
function isBelowMinimum(draft: OrderDraft, shortfall: MinimumShortfall | null): boolean {
  const { submission } = draft;
  return (
    canWaiveMinimum(draft) &&
    (shortfall !== null ||
      (submission.kind === 'editing' && submission.rejection?.error === 'below_minimum_order'))
  );
}

// Der Hinweis am Knopf nennt den Mindestwert nur aus der Vorschau. Ohne Vorschau, die den Mindestwert
// nennt (etwa nach einer 409 bei Vorschau „erreicht“), ohne Betrag.
function minimumHintOf(belowMinimum: boolean, shortfall: MinimumShortfall | null): string | null {
  if (!belowMinimum) return null;
  return shortfall === null
    ? 'Unter dem Mindestbestellwert — Anlegen nur als Ausnahme.'
    : `Unter dem Mindestbestellwert von ${formatCents(shortfall.minimumCents)} — Anlegen nur als Ausnahme.`;
}

// Wie im Prototyp (`empties`): bei Abholung und Lieferung fehlen Name und Rufnummer, bei
// Mitnehmen nur ein erwarteter Name (keine Rufnummer am Tresen), bei Lieferung auch Straße und
// Hausnummer und, sobald eine Straße dasteht, die Antwort auf „Adresse merken?“. Nur ein Hinweis — „Trotzdem
// anlegen“ bleibt möglich.
function missingFieldsOf(draft: OrderDraft, nameExpected: boolean): readonly MissingField[] {
  return [
    ...(draft.orderType !== 'takeaway' && draft.customer.phone.trim() === ''
      ? [PHONE_MISSING]
      : []),
    ...(nameExpected && draft.customer.name.trim() === '' ? [NAME_MISSING] : []),
    ...(draft.orderType === 'delivery'
      ? addressGaps(draft.address).map((gap) => ADDRESS_GAP_MISSING[gap])
      : []),
    ...(rememberAsked(draft) && draft.remember === null ? [REMEMBER_MISSING] : []),
  ];
}

export interface CreateFactsInput {
  readonly draft: OrderDraft;
  readonly preview: OrderPreviewState;
  readonly connectionReason: string | null;
  // Eine offene Pflicht-Auswahl (ADR 0055).
  readonly choiceBlock: string | null;
  readonly closedReason: string | null;
  readonly preorderBlock: string | null;
  // Name eines Artikels der geladenen Karte zu einer Größe; `undefined`, wenn sie ihn nicht kennt.
  readonly itemNameOf: (variantId: string) => string | undefined;
  // Eine Kombi, deren Wahl die Vorschau ablehnt (ADR 0065 Punkt 6): Mit ihr legt `createOrder` nichts an.
  readonly rejectedCombo?: { readonly comboId: string; readonly text: string } | null;
  // Ob die Ausnahmen einer Person erlaubt sind; ohne Angabe ja. Sonst sperren sie, statt nachzufragen.
  readonly exceptionsAllowed?: boolean;
}

// Was am Knopf „Bestellung anlegen“ steht und was ein Tipp darauf entscheidet.
export interface CreateFacts {
  readonly placeMissing: boolean;
  // Die Position, die das Urteil der Vorschau als „aus“ nennt.
  readonly unavailableEntry: DraftLine | undefined;
  readonly block: BlockReason | null;
  readonly blockReason: string | null;
  // Sperrt die abgelehnte Kombi, die Kennung ihrer Gruppe: Der Tipp führt zu ihrem „Kombi lösen“. Fehlt sie, sperrt
  // keine Kombi.
  readonly comboRelease?: string;
  readonly shortfall: MinimumShortfall | null;
  readonly belowMinimum: boolean;
  readonly minimumHint: string | null;
  readonly createHint: string | null;
  readonly nameExpected: boolean;
  readonly missing: readonly MissingField[];
}

export function createFactsOf(input: CreateFactsInput): CreateFacts {
  const { draft, preview } = input;
  const delivery = draft.orderType === 'delivery';
  const placeMissing = delivery && draft.address.place === null;
  const unavailableLine = preview.kind === 'ready' ? unavailableIndexOf(preview.preview) : null;
  const unavailableEntry = unavailableLine === null ? undefined : draft.lines[unavailableLine];
  const unavailableName =
    unavailableEntry === undefined
      ? 'Ein Artikel'
      : (input.itemNameOf(unavailableEntry.variantId) ?? 'Ein Artikel');
  const shortfall = delivery ? minimumShortfallOf(preview) : null;
  const underMinimum = isBelowMinimum(draft, shortfall);
  const allowed = input.exceptionsAllowed ?? true;
  const block = createBlockOf({
    connectionReason: input.connectionReason,
    lineCount: draft.lines.length,
    choiceBlock: input.choiceBlock,
    closedReason: input.closedReason,
    preorderBlock: input.preorderBlock,
    comboBlock: input.rejectedCombo ?? null,
    placeMissing,
    unavailableLine,
    unavailableName,
    preview,
    exceptionBlock: allowed ? null : exceptionBlockOf(draft, underMinimum, shortfall),
  });
  const blockReason = block?.shown ?? null;
  const belowMinimum = allowed && underMinimum;
  const minimumHint = minimumHintOf(belowMinimum, shortfall);
  // Ob der Server einen Namen erwartet, sagt die Vorschau; ohne sie gilt er als erwartet (nur ein Hinweis).
  const nameExpected = preview.kind === 'ready' ? preview.preview.contact_name_expected : true;
  return {
    placeMissing,
    unavailableEntry,
    block,
    blockReason,
    ...(block?.comboRelease === undefined ? {} : { comboRelease: block.comboRelease }),
    shortfall,
    belowMinimum,
    minimumHint,
    createHint: blockReason ?? minimumHint,
    nameExpected,
    missing: missingFieldsOf(draft, nameExpected),
  };
}

// Summe der Vorschau beim Absenden, für den Abgleich in der Bestätigung: eine angenommene, mit der
// Ausnahme auch die unter dem Mindestbestellwert (sie ist vollständig gerechnet). Bewusst die aktuelle
// Vorschau, nicht der beim Öffnen des Blatts festgehaltene Stand: der Body entsteht aus dem aktuellen
// Entwurf, und die Bestätigung vergleicht mit der Summe genau dieses Bodys.
export function submittedTotalOf(
  preview: OrderPreviewState,
  draft: OrderDraft,
  waive: boolean,
  shortfall: MinimumShortfall | null,
): Cents | null {
  const ready = preview.kind === 'ready' ? preview.preview : null;
  const charge =
    ready !== null && (ready.verdict.ok || (waive && shortfall !== null))
      ? ready.quote.charge
      : null;
  // Zahlbar laut Vorschau: ein gesetzter Betrag nur, wenn der Server ihn in dieser Antwort nennt.
  // Ist ein Betrag gesetzt, nennt die Vorschau ihn aber nicht (etwa unter dem Mindestwert), gibt es
  // keinen Vergleichswert.
  if (ready === null || charge === null) return null;
  if (ready.manual_total !== null) return ready.manual_total.total_cents;
  return draft.manualTotalCents === null ? charge.computed_total_cents : null;
}

// Mit „Trotzdem anlegen“ unter dem Mindestwert die Ausnahme; die vom Server vorausgewählte Dauer geht
// mit, wenn die Annahme nichts anderes gewählt hat.
export function submitOptionsOf(waive: boolean, preselectedMinutes: number | null): SubmitOptions {
  return {
    ...(waive ? { waiveMinimumOrder: true } : {}),
    ...(preselectedMinutes === null ? {} : { preselectedMinutes }),
  };
}
