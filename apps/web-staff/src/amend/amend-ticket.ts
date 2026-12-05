import {
  type AmendOrderBody,
  type AmendOrderWarning,
  type CopyPrintState,
  type ReprintNotice,
  type AmendPreviewContext,
  type DeliveryPlace,
  type OrderDetail,
  type OrderDetailAddress,
  type OrderDetailPosition,
  type OrderingMenu,
  type OrderingMenuIngredient,
  type OrderingMenuItem,
  type OrderingMenuOption,
  type OrderPreviewResponse,
  type OrderType,
} from '@fluvo/schemas';
import type { AmendOrderOutcome, AmendRejectionCode } from '../api/orders';
import { withSize } from '../new-order/line-choices';
import { carriedPositionsOf, carryOriginOf, intactGroupsOf, type CarryOrigin } from './amend-carry';
import {
  combosOf,
  createDraft,
  dropComboChoice,
  draftPlaceOf,
  type ComboRelease,
  type DraftCombo,
  type DroppedCombo,
  type DraftAddress,
  type DraftLine,
  type DraftPlace,
  type OrderDraft,
} from '../new-order/order-draft';
import { placeSentence } from '../new-order/delivery-format';
import { previewRejectionOf } from '../new-order/use-order-preview';

// Bearbeitbarer Zettel einer angelegten Bestellung (FA-11, ADR 0022). Er trägt denselben Entwurf wie die
// Handannahme, damit Karte, Positionsblatt, Adressfelder und Vorschau wiederverwendet bleiben, und lebt nur
// im Arbeitsspeicher der Ansicht (ADR 0042). Die Bestellung kennt ihre Positionen nur als eingefrorene
// Texte, bestellt wird über IDs der aktuellen Karte: Was sich nicht eindeutig auflösen lässt, wird nie
// geraten, sondern markiert und sperrt das Speichern. Beträge stehen hier nicht, sie kommen vom Server
// (Regel 5).
//
// Genau eine Fassung (ADR 0043, Regeln wie beim Anlegen): `amendOrder` prüft beim Replay den Body nicht. Ein
// Schlüssel gilt deshalb für genau einen abgeschickten Body. Nach einem unklaren Ausgang ist der Zettel
// gesperrt und geht nur noch mit demselben Body und Schlüssel hinaus, sonst erzeugte ein geänderter Zettel mit
// neuem Schlüssel eine zweite Fassung. Eine Ablehnung ist nur beim ersten Senden sicher.

export const NO_POSITION_TEXT =
  'Keine Position mehr. Ganz absagen über „Stornieren“ in der Übersicht.';
export const NOTHING_CHANGED_TEXT = 'Noch nichts geändert.';
export const ADDRESS_MISSING_TEXT =
  'Für die Lieferung fehlt noch die Adresse (Straße, Hausnummer, Zone).';
export const NOT_OPEN_TEXT = 'Nicht mehr offen: nichts zu speichern.';
export const ZONE_TO_CHOOSE_TEXT = 'Bitte zuerst die Zone neu wählen.';
export const REVISION_CHANGED_TEXT = 'Die Bestellung wurde inzwischen geändert.';
export const OUTSIDE_AREA_TEXT = placeSentence('outside_delivery_area');

// Warum eine Position nicht auflösbar ist: Artikel, Größe, Extra oder eine weggelassene Zutat stehen nicht
// (mehr) auf der Karte.
export type GoneReason = 'item' | 'variant' | 'extra' | 'ingredient';

export interface GoneLine {
  readonly id: string;
  // Aus den eingefrorenen Texten der Bestellung.
  readonly label: string;
  readonly extras: readonly string[];
  readonly note: string;
  readonly quantity: number;
  readonly reason: GoneReason;
}

export interface AmendRejection {
  readonly error: AmendRejectionCode;
  readonly paths: readonly string[];
}

export type AmendSubmission =
  | { readonly kind: 'editing'; readonly rejection: AmendRejection | null }
  | {
      readonly kind: 'sending';
      readonly body: AmendOrderBody;
      // Der Sperrgrund vor dieser Wiederholung; `null` beim ersten Senden.
      readonly previous: AmendLockReason | null;
    }
  | { readonly kind: 'locked'; readonly body: AmendOrderBody; readonly reason: AmendLockReason }
  // Die Bestellung ist sicher nicht mehr offen; es wurde nichts geändert.
  | { readonly kind: 'closed' }
  // Ein anderes Gerät hat inzwischen gespeichert; es wurde nichts geändert. Der Zettel bleibt zum Lesen stehen,
  // bis die Person den aktuellen Stand lädt oder verwirft: Die eigene Eingabe geht nie ungefragt verloren.
  | { readonly kind: 'stale' }
  | {
      readonly kind: 'saved';
      readonly revision: number;
      readonly changed: boolean;
      readonly warnings: readonly AmendOrderWarning[];
      // Wo der Bon jedes Exemplars steht; fehlt, wenn der Server es nicht sagt.
      readonly printCopies?: readonly CopyPrintState[];
      // Pflicht-Hinweis des Servers (ADR 0022 Punkt 9); fehlt, wenn keiner fällig ist.
      readonly reprintNotice?: ReprintNotice;
    };

// `unclear`: keine sichere Antwort. `replay_rejected`: Die Wiederholung wurde abgelehnt; das sagt nichts
// über die erste Anfrage, also bleibt nur Verwerfen und Prüfen.
export type AmendLockReason = 'unclear' | 'replay_rejected';

// Stand der Bestellung beim Öffnen: nur um „nichts geändert“ und Adressänderung zu erkennen.
interface AmendOrigin {
  // Die Fassung, auf der der Zettel beruht: Der Server lehnt ab, wenn sie nicht mehr gilt.
  readonly revision: number;
  readonly orderType: OrderType;
  // Bestehende Lücke in Straße oder Hausnummer: Nachgetragen wird im Detailblatt, sie sperrt hier nichts.
  readonly addressGap: boolean;
  readonly addressKey: string;
  readonly linesKey: string;
  // Die Kombis beim Öffnen (`combosKeyOf`): Lösen und neu wählen ist eine Änderung, auch bei gleichen Zeilen.
  readonly combosKey: string;
  // Die Positionen der Bestellung, wie sie beim Öffnen auf dem Zettel stehen: Was davon unberührt bleibt, geht als
  // Verweis hinaus (ADR 0022).
  readonly carry: readonly CarryOrigin[];
  // Markierte Positionen beim Öffnen: Wer eine entfernt, hat etwas geändert.
  readonly goneCount: number;
  // Der Name der Zone der Bestellung, wenn sie nicht mehr angeboten wird (ADR 0053): Die Zone ist dann nicht
  // gewählt, die Annahme wählt neu, und Speichern wartet darauf. Sonst `null`.
  readonly zoneToChoose: string | null;
}

export interface AmendTicket {
  readonly origin: AmendOrigin;
  readonly draft: OrderDraft;
  readonly gone: readonly GoneLine[];
  readonly submission: AmendSubmission;
}

function itemsOf(menu: OrderingMenu): readonly OrderingMenuItem[] {
  return menu.categories.flatMap((category) => category.items);
}

// Über die Nummer (ein umbenannter Artikel bleibt derselbe), ohne Nummer über den Namen. Mehrdeutig zählt wie
// nicht gefunden: Der Server rechnete sonst womöglich ein anderes Gericht ab.
function findItem(
  items: readonly OrderingMenuItem[],
  position: OrderDetailPosition,
): OrderingMenuItem | undefined {
  const matches =
    position.item_number === null
      ? items.filter((item) => item.name === position.item_name)
      : items.filter((item) => item.item_number === position.item_number);
  return matches.length === 1 ? matches[0] : undefined;
}

function findOption(
  item: OrderingMenuItem,
  name: string,
  variantId: string,
): OrderingMenuOption | undefined {
  const matches = item.options.filter((option) => option.name === name);
  const option = matches.length === 1 ? matches[0] : undefined;
  // Ohne Aufpreis für diese Größe lehnte der Server das Extra ab (`price_missing`).
  return option?.surcharges.some((surcharge) => surcharge.variant_id === variantId) === true
    ? option
    : undefined;
}

// Über den Namen wie beim Extra. Mehrdeutig zählt wie nicht gefunden: Es zählte sonst womöglich ein anderer
// Ausgleich. Eine archivierte Zutat steht nicht mehr auf der Karte, kommt hier also nie an.
function findIngredient(item: OrderingMenuItem, name: string): OrderingMenuIngredient | undefined {
  const matches = item.ingredients.filter((ingredient) => ingredient.name === name);
  return matches.length === 1 ? matches[0] : undefined;
}

function goneLabel(position: OrderDetailPosition): string {
  const name =
    position.item_number === null
      ? position.item_name
      : `${position.item_number} ${position.item_name}`;
  return withSize(name, position.variant_name);
}

function goneLine(position: OrderDetailPosition, reason: GoneReason): GoneLine {
  return {
    id: `g${position.position_no}`,
    label: goneLabel(position),
    extras: [
      ...position.removals.map((removal) => `− ${removal.name}`),
      ...position.options.map((option) => `+ ${option.name}`),
    ],
    note: position.note ?? '',
    quantity: position.quantity,
    reason,
  };
}

function resolveLine(
  items: readonly OrderingMenuItem[],
  position: OrderDetailPosition,
  lineId: string,
): DraftLine | GoneLine {
  const item = findItem(items, position);
  if (item === undefined) return goneLine(position, 'item');
  const variants = item.variants.filter((variant) => variant.name === position.variant_name);
  const variant = variants.length === 1 ? variants[0] : undefined;
  if (variant === undefined) return goneLine(position, 'variant');
  // Die Wahl über Gruppen- und Optionsnamen (ADR 0055). Fehlt sie heute, bleibt die Position mit offener Wahl
  // stehen: Gewählt wird im Blatt neu, statt die Position zu verwerfen.
  const former: Record<string, string> = {};
  const choiceIds = position.choices.flatMap(({ group, name }) => {
    const found = item.choice_groups
      .find((candidate) => candidate.name === group)
      ?.choices.find((choice) => choice.name === name);
    if (found === undefined) {
      former[group] = name;
      return [];
    }
    return [found.id];
  });
  const optionIds: string[] = [];
  for (const { name } of position.options) {
    const option = findOption(item, name, variant.id);
    if (option === undefined) return goneLine(position, 'extra');
    optionIds.push(option.id);
  }
  const removedIngredientIds: string[] = [];
  for (const { name } of position.removals) {
    const ingredient = findIngredient(item, name);
    if (ingredient === undefined) return goneLine(position, 'ingredient');
    removedIngredientIds.push(ingredient.id);
  }
  return {
    lineId,
    itemId: item.id,
    variantId: variant.id,
    quantity: position.quantity,
    choiceIds,
    ...(Object.keys(former).length === 0 ? {} : { formerChoiceNames: former }),
    optionIds,
    removedIngredientIds,
    note: position.note ?? '',
  };
}

function isGone(line: DraftLine | GoneLine): line is GoneLine {
  return 'reason' in line;
}

// Beim Ändern gilt die gespeicherte Zone der Bestellung (ADR 0053). Der Server nennt sie (`delivery.zone_name`,
// eingefroren, mit ihrem heutigen Namen); steht sie in der Auswahl, ist sie vorgewählt. Steht sie nicht mehr darin,
// ist keine gewählt (`toChoose`): Die Annahme wählt neu. Der Zettel leitet die Zone nie selbst aus PLZ oder Ortsteil
// ab. Ist die Auswahl nicht geladen, bleibt die Adresse der Bestellung mit ihrem Ortsteil, damit die Vorschau weiter
// rechnet; sie steht dann als eigener Eintrag in der Auswahl.
type StoredPlace = { readonly place: DraftPlace | null; readonly toChoose: string | null };

function storedAddressPlace(address: OrderDetailAddress): DraftPlace {
  return {
    zone_id: 'order-zone',
    name: address.city_district ?? `PLZ ${address.postal_code}`,
    postal_code: address.postal_code,
    district: address.city_district,
  };
}

function placeOf(
  address: OrderDetailAddress,
  zoneName: string | null,
  places: readonly DeliveryPlace[] | null,
): StoredPlace {
  if (places === null) return { place: storedAddressPlace(address), toChoose: null };
  const listed = zoneName === null ? undefined : places.find((place) => place.name === zoneName);
  if (listed !== undefined) return { place: draftPlaceOf(listed), toChoose: null };
  return { place: null, toChoose: zoneName ?? address.city_district ?? address.postal_code };
}

const EMPTY_ADDRESS: DraftAddress = { street: '', houseNumber: '', floor: '', place: null };

function addressOf(
  order: OrderDetail,
  places: readonly DeliveryPlace[] | null,
): { readonly address: DraftAddress; readonly zoneToChoose: string | null } {
  const address = order.customer?.address;
  if (address === null || address === undefined) {
    return { address: EMPTY_ADDRESS, zoneToChoose: null };
  }
  const stored = placeOf(address, order.delivery?.zone_name ?? null, places);
  return {
    address: {
      street: address.street ?? '',
      houseNumber: address.house_number ?? '',
      floor: address.floor ?? '',
      place: stored.place,
    },
    zoneToChoose: stored.toChoose,
  };
}

// Die Zone zählt über ihre ID und PLZ: Ein neuer Name derselben Zone ändert die Adresse nicht.
function addressKeyOf(address: DraftAddress): string {
  return JSON.stringify([
    address.street.trim(),
    address.houseNumber.trim(),
    address.floor.trim(),
    address.place?.zone_id ?? null,
    address.place?.postal_code ?? null,
  ]);
}

// Welche Gruppen übernommen sind und welche Angebote neu gewählt; die Reihenfolge zählt nicht.
function combosKeyOf(combos: readonly DraftCombo[]): string {
  return JSON.stringify(
    combos.map((combo) => combo.carriedGroupNo ?? `new:${combo.offerId}`).sort(),
  );
}

// Die gespeicherten Kombi-Gruppen als übernommene Kombis über ihren Zeilen, in der Ordnung ihrer Nummer wie beim
// Server. Steht eine ihrer Positionen nicht mehr auf der Karte, lässt sich die Gruppe nicht als Ganzes übernehmen: Sie
// steht dann nicht als Kombi da, ihre übrigen Positionen rechnen frisch, und der Hinweis nennt die erste solche Gruppe.
function carriedCombosOf(
  order: OrderDetail,
  lineIdOf: ReadonlyMap<number, string>,
): { readonly combos: readonly DraftCombo[]; readonly dropped: DroppedCombo | null } {
  const combos: DraftCombo[] = [];
  let dropped: DroppedCombo | null = null;
  for (const group of [...order.combo_groups].sort((a, b) => a.group_no - b.group_no)) {
    const lineIds = group.positions.map((part) => lineIdOf.get(part.position_no));
    if (lineIds.some((lineId) => lineId === undefined)) {
      dropped ??= { offerId: group.offer_id, name: group.name, reason: 'gone' };
      continue;
    }
    combos.push({
      comboId: `k${combos.length + 1}`,
      offerId: group.offer_id,
      name: group.name,
      lineIds: lineIds.flatMap((lineId) => (lineId === undefined ? [] : [lineId])),
      carriedGroupNo: group.group_no,
    });
  }
  return { combos, dropped };
}

// Die Reihenfolge der Positionen zählt nicht als Änderung, Extras und Weggelassenes sind eine Menge.
function linesKeyOf(lines: readonly DraftLine[]): string {
  return JSON.stringify(
    lines
      .map((line) =>
        JSON.stringify([
          line.itemId,
          line.variantId,
          line.quantity,
          [...line.choiceIds].sort(),
          [...line.optionIds].sort(),
          [...line.removedIngredientIds].sort(),
          line.note.trim(),
        ]),
      )
      .sort(),
  );
}

export function createAmendTicket(
  order: OrderDetail,
  menu: OrderingMenu,
  places: readonly DeliveryPlace[] | null,
): AmendTicket {
  const items = itemsOf(menu);
  const lines: DraftLine[] = [];
  const gone: GoneLine[] = [];
  const carry: CarryOrigin[] = [];
  const groupOf = new Map(
    order.combo_groups.flatMap((group) =>
      group.positions.map((part) => [part.position_no, group.group_no] as const),
    ),
  );
  const lineIdOf = new Map<number, string>();
  order.positions.forEach((position, index) => {
    const resolved = resolveLine(items, position, `p${index + 1}`);
    if (isGone(resolved)) {
      gone.push(resolved);
      return;
    }
    const groupNo = groupOf.get(position.position_no);
    const line = groupNo === undefined ? resolved : { ...resolved, comboGroupNo: groupNo };
    lines.push(line);
    lineIdOf.set(position.position_no, line.lineId);
    carry.push(carryOriginOf(line, position.position_no, groupNo ?? null));
  });
  const { address, zoneToChoose } = addressOf(order, places);
  const { combos, dropped } = carriedCombosOf(order, lineIdOf);
  const draft: OrderDraft = {
    ...createDraft(order.id, order.order_type),
    lines,
    nextLineNo: order.positions.length + 1,
    address,
    combos,
    nextComboNo: combos.length + 1,
    droppedCombo: dropped,
  };
  return {
    origin: {
      revision: order.current_revision,
      orderType: order.order_type,
      addressGap: order.delivery_address_pending,
      addressKey: addressKeyOf(address),
      linesKey: linesKeyOf(lines),
      combosKey: combosKeyOf(combos),
      carry,
      goneCount: gone.length,
      zoneToChoose,
    },
    draft,
    gone,
    submission: { kind: 'editing', rejection: null },
  };
}

// Abgeschickt oder am Ende: Am Zettel ist nichts mehr änderbar.
export function isTicketLocked(ticket: AmendTicket): boolean {
  return ticket.submission.kind !== 'editing';
}

// Änderung des Entwurfs; am gesperrten Zettel wirkungslos. Eine Ablehnung gilt für den Stand, an dem sie
// entstand, und fällt mit der nächsten Änderung weg: Die Vorschau sagt dann, was jetzt gilt.
export function withDraft(ticket: AmendTicket, draft: OrderDraft): AmendTicket {
  if (isTicketLocked(ticket) || draft === ticket.draft) return ticket;
  return { ...ticket, draft, submission: { kind: 'editing', rejection: null } };
}

// Die Bestellung ist nicht mehr offen: Es gibt nichts mehr zu speichern und nichts mehr zu verlieren.
export function closeAmendTicket(ticket: AmendTicket): AmendTicket {
  return { ...ticket, submission: { kind: 'closed' } };
}

export function removeGoneLine(ticket: AmendTicket, id: string): AmendTicket {
  if (isTicketLocked(ticket)) return ticket;
  const gone = ticket.gone.filter((line) => line.id !== id);
  return gone.length === ticket.gone.length
    ? ticket
    : { ...ticket, gone, submission: { kind: 'editing', rejection: null } };
}

// Bekommt eine bestehende Lieferung eine andere Adresse?
export function addressChanged(ticket: AmendTicket): boolean {
  return (
    ticket.draft.orderType === 'delivery' &&
    ticket.origin.orderType === 'delivery' &&
    addressKeyOf(ticket.draft.address) !== ticket.origin.addressKey
  );
}

// Wechsel zu Lieferung: Der Server verlangt die ganze Adresse.
export function needsNewAddress(ticket: AmendTicket): boolean {
  return ticket.draft.orderType === 'delivery' && ticket.origin.orderType !== 'delivery';
}

// Die Zone der Bestellung wird nicht mehr angeboten und noch ist keine neue gewählt (ADR 0053).
export function zoneToChoose(ticket: AmendTicket): boolean {
  return (
    ticket.draft.orderType === 'delivery' &&
    ticket.origin.zoneToChoose !== null &&
    ticket.draft.address.place === null
  );
}

// Schritt „Adresse“ gibt es bei jeder Lieferung, außer eine Lücke wartet aufs Nachtragen im Detailblatt: Dort
// bleiben PLZ und Ort fest (Prototyp `addressStep`).
export function hasAddressStep(ticket: AmendTicket): boolean {
  return ticket.draft.orderType === 'delivery' && !ticket.origin.addressGap;
}

function differsFromOrigin(ticket: AmendTicket): boolean {
  return (
    ticket.draft.orderType !== ticket.origin.orderType ||
    addressChanged(ticket) ||
    linesKeyOf(ticket.draft.lines) !== ticket.origin.linesKey ||
    combosKeyOf(ticket.draft.combos) !== ticket.origin.combosKey ||
    ticket.gone.length !== ticket.origin.goneCount
  );
}

// Geht beim Verlassen etwas verloren? Dann fragt „Abbrechen“ nach. Nach einem unklaren Ausgang immer: Offen
// ist, ob gespeichert wurde.
export function hasUnsavedChange(ticket: AmendTicket): boolean {
  switch (ticket.submission.kind) {
    case 'locked':
    case 'sending':
    case 'stale':
      return true;
    case 'closed':
    case 'saved':
      return false;
    case 'editing':
      return differsFromOrigin(ticket);
  }
}

function addressComplete({ street, houseNumber, place }: DraftAddress): boolean {
  return street.trim() !== '' && houseNumber.trim() !== '' && place !== null;
}

const GONE_TEXT = 'steht nicht mehr auf der Karte';

export interface SaveBlockFacts {
  // Verbindung gestört oder offline: Der Grund geht jedem anderen vor.
  readonly connectionReason: string | null;
  // Was die aktuelle Vorschau vorab ablehnt (`previewBlockText`).
  readonly previewReason: string | null;
  // Eine Position mit offener Pflicht-Auswahl (`choiceBlockText`, ADR 0055).
  readonly choiceReason: string | null;
}

// Warum „Änderung speichern“ gerade nicht geht; `null`: Es geht. Der Mindestwert steht hier bewusst nicht:
// Er warnt nur, Speichern geht (FA-11). Die Öffnungszeit ebenso nicht, sie sperrt nur das Anlegen.
export function saveBlockOf(ticket: AmendTicket, facts: SaveBlockFacts): string | null {
  if (facts.connectionReason !== null) return facts.connectionReason;
  if (ticket.submission.kind === 'closed') return NOT_OPEN_TEXT;
  if (ticket.submission.kind === 'stale') return REVISION_CHANGED_TEXT;
  const { draft, gone } = ticket;
  const first = gone[0];
  if (first !== undefined) return `${first.label} ${GONE_TEXT}. Entfernen oder ersetzen.`;
  if (draft.lines.length === 0) return NO_POSITION_TEXT;
  if (facts.choiceReason !== null) return facts.choiceReason;
  if (zoneToChoose(ticket)) return ZONE_TO_CHOOSE_TEXT;
  if (facts.previewReason !== null) return facts.previewReason;
  if ((needsNewAddress(ticket) || addressChanged(ticket)) && !addressComplete(draft.address)) {
    return ADDRESS_MISSING_TEXT;
  }
  return differsFromOrigin(ticket) ? null : NOTHING_CHANGED_TEXT;
}

// Was die Vorschau schon vor dem Senden ablehnt und auch `amendOrder` ablehnte. Gezielt ausgewählt:
// `closed` und `below_minimum_order` gibt es nur beim Anlegen.
export function previewBlockText(
  preview: OrderPreviewResponse,
  nameOfLine: (index: number) => string,
): string | null {
  const { goods } = preview.quote;
  if (!goods.ok) {
    const name = nameOfLine(goods.item_index);
    switch (goods.error) {
      case 'item_unavailable':
        return `${name} ist inzwischen aus. Entfernen oder ersetzen.`;
      case 'not_found':
        return `${name} ${GONE_TEXT}. Entfernen oder ersetzen.`;
      case 'price_missing':
        return `${name} hat keinen Preis auf der Karte. Entfernen oder ersetzen.`;
    }
  }
  const rejection = previewRejectionOf(preview);
  switch (rejection) {
    case 'outside_delivery_area':
      return OUTSIDE_AREA_TEXT;
    case 'delivery_unavailable':
      return placeSentence('delivery_unavailable');
    case 'invalid_input':
      return 'Über der Obergrenze für eine Bestellung.';
    default:
      return null;
  }
}

type AmendBodyItem = NonNullable<AmendOrderBody['items']>[number];

// Eine unberührte Zeile als Verweis auf ihre eingefrorene Position, jede andere voll: Nur die volle löst der Server
// gegen die aktuelle Karte auf (ADR 0022).
function bodyItemOf(line: DraftLine, carriedFrom: number | null): AmendBodyItem {
  const note = line.note.trim();
  if (carriedFrom !== null) {
    return {
      from_position_no: carriedFrom,
      quantity: line.quantity,
      ...(note === '' ? {} : { note }),
    };
  }
  return {
    item_id: line.itemId,
    variant_id: line.variantId,
    quantity: line.quantity,
    ...(line.choiceIds.length === 0 ? {} : { choice_ids: line.choiceIds }),
    ...(line.optionIds.length === 0 ? {} : { option_ids: line.optionIds }),
    ...(line.removedIngredientIds.length === 0
      ? {}
      : { removed_ingredient_ids: line.removedIngredientIds }),
    ...(note === '' ? {} : { note }),
  };
}

function carriedOf(ticket: AmendTicket): readonly (number | null)[] {
  const { carry } = ticket.origin;
  return carriedPositionsOf(carry, ticket.draft.lines, ticket.draft.combos);
}

// Für die Vorschau: welche Zeilen des Zettels unberührt sind und aus welcher Position sie stammen. `null`, wenn
// keine übernommen wird; dann rechnet die Vorschau wie beim Anlegen.
export function amendPreviewContextOf(ticket: AmendTicket): AmendPreviewContext | null {
  const carried = carriedOf(ticket).flatMap((positionNo, index) =>
    positionNo === null ? [] : [{ item_index: index, from_position_no: positionNo }],
  );
  if (carried.length === 0) return null;
  return { order_id: ticket.draft.id, expected_revision: ticket.origin.revision, carried };
}

// Die Zeilen, die der Server gegen die aktuelle Karte prüft: alle außer den unberührten. Nur sie brauchen eine
// vollständige Pflicht-Auswahl; eine übernommene Zeile behält ihre eingefrorene Wahl, auch wenn es sie auf der Karte
// nicht mehr gibt (ADR 0022, ADR 0055).
export function linesToCheckOf(ticket: AmendTicket): readonly DraftLine[] {
  const carried = carriedOf(ticket);
  return ticket.draft.lines.filter((_, index) => carried[index] === null);
}

// Immer alle Positionen, weil `amendOrder` mit `items` die ganze Liste samt Notizen ersetzt: die unberührten als
// Verweis, die neuen und geänderten voll. Bestellart nur bei einem Wechsel; die Adresse nur, wenn sie neu ist: Ohne
// sie bleiben Zone und Gebühr eingefroren.
export function amendBodyOf(ticket: AmendTicket, idempotencyKey: string): AmendOrderBody {
  const { draft } = ticket;
  const carried = carriedOf(ticket);
  const common = {
    idempotency_key: idempotencyKey,
    expected_revision: ticket.origin.revision,
    items: draft.lines.map((line, index) => bodyItemOf(line, carried[index] ?? null)),
    // Nur neu gewählte Kombis auf neuen Positionen; eine übernommene Gruppe geht über ihre Verweise (ADR 0065).
    ...combosOf(draft),
  };
  if (draft.orderType !== 'delivery') {
    return draft.orderType === ticket.origin.orderType
      ? common
      : { ...common, order_type: draft.orderType };
  }
  const { place } = draft.address;
  if ((!needsNewAddress(ticket) && !addressChanged(ticket)) || place === null) return common;
  const floor = draft.address.floor.trim();
  return {
    ...common,
    order_type: 'delivery',
    delivery_address: {
      street: draft.address.street.trim(),
      house_number: draft.address.houseNumber.trim(),
      postal_code: place.postal_code,
      ...(place.district === null ? {} : { city_district: place.district }),
      ...(floor === '' ? {} : { floor }),
    },
  };
}

// --- Kombi beim Ändern (ADR 0065, Nachtrag 2026-11-19) ---------------------------------------------------

export interface CarriedSettle {
  readonly ticket: AmendTicket;
  // Die eben aufgelösten Kombis: Kennung, Name für die Ansage und die erste ihrer Zeilen für den Fokus.
  readonly dissolved: readonly {
    readonly comboId: string;
    readonly name: string;
    readonly lineId: string;
  }[];
}

// Eine übernommene Gruppe, deren Zeile berührt ist (Extra, Notiz, Größe, Wahl), löst sich sichtbar auf: Die Wahl fällt
// weg, die Zeilen bleiben, wie sie stehen, der Hinweis bleibt stehen, und alle ihre Positionen rechnen frisch. Gilt die
// Kombi noch, schlägt der Server sie wieder vor. Ohne berührte Gruppe derselbe Zettel. Die Seite ruft es, wenn das
// Positionsblatt schließt: Solange es offen ist, bleibt die Gruppe beisammen, geht aber schon nicht mehr per Verweis.
export function settleCarriedCombos(ticket: AmendTicket): CarriedSettle {
  if (isTicketLocked(ticket)) return { ticket, dissolved: [] };
  const { draft } = ticket;
  const intact = intactGroupsOf(ticket.origin.carry, draft.lines, draft.combos);
  const touched = draft.combos.filter(
    (combo) => combo.carriedGroupNo !== undefined && !intact.has(combo.carriedGroupNo),
  );
  if (touched.length === 0) return { ticket, dissolved: [] };
  let next = draft;
  for (const combo of touched) {
    const drop = dropComboChoice(next, combo.comboId, 'changed');
    if (drop.ok) next = drop.draft;
  }
  return {
    ticket: withDraft(ticket, next),
    dissolved: touched.map((combo) => ({
      comboId: combo.comboId,
      name: combo.name ?? '',
      lineId: draft.lines.find((line) => combo.lineIds.includes(line.lineId))?.lineId ?? '',
    })),
  };
}

// „Kombi lösen“ beim Ändern: Die Teile rechnen nach Karte, je für sich (nicht zusammengelegt), und der Hinweis bleibt
// stehen, weil die Preise nicht mehr wie bestellt gelten.
export function releaseAmendCombo(draft: OrderDraft, comboId: string): ComboRelease {
  return dropComboChoice(draft, comboId, 'released');
}

export interface AmendSend {
  readonly ticket: AmendTicket;
  readonly body: AmendOrderBody;
}

// Beginnt das Senden; `null`, wenn gerade nichts hinaus darf. Im gesperrten Zettel genau derselbe Body
// (dasselbe Objekt), `key` wird dann nicht gebraucht.
export function beginAmendSend(ticket: AmendTicket, key: string): AmendSend | null {
  const { submission } = ticket;
  switch (submission.kind) {
    case 'editing': {
      const body = amendBodyOf(ticket, key);
      return { ticket: { ...ticket, submission: { kind: 'sending', body, previous: null } }, body };
    }
    case 'locked':
      if (submission.reason === 'replay_rejected') return null;
      return {
        ticket: {
          ...ticket,
          submission: { kind: 'sending', body: submission.body, previous: submission.reason },
        },
        body: submission.body,
      };
    case 'sending':
    case 'closed':
    case 'stale':
    case 'saved':
      return null;
  }
}

// Ausgang einer Anfrage, nur wenn der Zettel noch genau in ihrem Sendestand ist.
export function applyAmendOutcome(
  ticket: AmendTicket,
  body: AmendOrderBody,
  outcome: AmendOrderOutcome,
): AmendTicket {
  const { submission } = ticket;
  if (submission.kind !== 'sending' || submission.body !== body) return ticket;
  const lock = (reason: AmendLockReason): AmendTicket => ({
    ...ticket,
    submission: { kind: 'locked', body, reason },
  });
  switch (outcome.status) {
    case 'ok':
      return {
        ...ticket,
        submission: {
          kind: 'saved',
          revision: outcome.revision,
          changed: outcome.changed,
          warnings: outcome.warnings,
          ...(outcome.printCopies === undefined ? {} : { printCopies: outcome.printCopies }),
          ...(outcome.reprintNotice === undefined ? {} : { reprintNotice: outcome.reprintNotice }),
        },
      };
    case 'unclear':
      return lock('unclear');
    case 'session_expired':
      return submission.previous === null
        ? { ...ticket, submission: { kind: 'editing', rejection: null } }
        : lock(submission.previous);
    case 'rejected':
      if (submission.previous !== null) return lock('replay_rejected');
      if (outcome.error === 'not_amendable') return closeAmendTicket(ticket);
      if (outcome.error === 'revision_changed') {
        return { ...ticket, submission: { kind: 'stale' } };
      }
      return {
        ...ticket,
        submission: {
          kind: 'editing',
          rejection: { error: outcome.error, paths: outcome.paths },
        },
      };
  }
}
