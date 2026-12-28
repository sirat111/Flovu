import { useId, useState, type RefObject } from 'react';
import { isAwaitingPlace, type DeliveryPlace, type StreetSuggestion } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import {
  returnsText,
  unavailableText,
  useOutageCause,
  type OutageCause,
} from '../connectivity/outage-cause';
import { ChevronIcon, InfoIcon, NoteIcon, TickIcon } from '../icons';
import { useInOperatorAccess } from '../operator/write-lock';
import type { LoadFailureKind } from '../orders/OverviewNotes';
import { formatCents } from '../orders/format';
import {
  FEE_FOLLOWS_TEXT,
  INVALID_PREVIEW_TEXT,
  PLACE_REJECTION_TEXT,
  TO_PICKUP_TEXT,
  placeSaid,
  previewFailedText,
  shortfallText,
} from './delivery-format';
import { CLOSED_ZONE_TEXT } from './opening-text';
import { rejectionText } from './OrderTicket';
import {
  ADDRESS_FIELD_LIMIT,
  type AddressErrorField,
  type AddressField,
  type AddressGapField,
  type DraftAddress,
  type DraftPlace,
  type StreetPlaceOutcome,
} from './order-draft';
import { describedBy } from './described-by';
import { StreetField, placeOf } from './StreetField';
import { isComboError } from './ticket-combos';
import { previewRejectionOf, type OrderPreviewState } from './use-order-preview';

// Schritt „Kunde und Adresse“ bei Lieferung, Abschnitt „Adresse“ (Prototyp annahme-bestellung,
// `addressFields`, `zoneBox`): Straße mit Vorschlägen (Combobox, siehe `StreetField`), Hausnummer als
// einfaches Textfeld, die Zone als Auswahl aus den Lieferzonen (`GET /api/delivery-places`, ADR 0053: Name, PLZ
// dahinter), Stockwerk freiwillig. Eine „andere Zone“ gibt es nicht; unter der Zone steht immer der Hinweis auf die
// Abholung. Im Code heißt die Auswahl weiter „Ort“ (`place`). Darunter das
// Liefergebiet so, wie die Vorschau des Servers es nennt: Zone, Liefergebühr, Mindestbestellwert
// erreicht oder Fehlbetrag — nie selbst gerechnet (Regel 5), nur zur aktuellen Antwort; während neu
// gerechnet wird, steht „wird geprüft“ da. Ist geschlossen, bestimmt der Server keine Zone: Die Box sagt das,
// und der Ort bleibt unmarkiert und wählbar. Die Zonenbox ist keine Live-Region (sie nennt Beträge);
// den Stand sagt die Seite ohne Betrag an (`deliveryStatusText`). Nach dem Absenden sind alle
// Felder nur lesbar, auch der Ort, und es gibt keine Auswege, die den Entwurf ändern würden. Kein
// Feld merkt sich etwas; nur die Straße schlägt vor, und auch dort bleibt freies Tippen möglich.

export type PlacesState =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly places: readonly DeliveryPlace[];
      // Wie viele Zonen der Server nicht anbieten kann (Fehlpflege) — nur die Zahl, keine Namen.
      readonly incompleteCount: number;
    }
  | { readonly kind: 'failed'; readonly failure: LoadFailureKind }
  | { readonly kind: 'expired' };

export type AddressFieldErrors = Readonly<Partial<Record<AddressErrorField, string>>>;

export const ADDRESS_FIELD_LABEL: Readonly<Record<AddressErrorField, string>> = {
  street: 'Straße',
  houseNumber: 'Hausnummer',
  floor: 'Stockwerk',
  place: 'Zone',
};

export const OUTSIDE_AREA_HINT = `Nicht im Liefergebiet? ${TO_PICKUP_TEXT}`;

export const PLACES_FAILED_TEXT = 'Zonen nicht geladen.';

// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier.
export function placesOfflineText(withPaper: boolean, cause: OutageCause): string {
  const lead = unavailableText('Zonenliste', cause);
  return withPaper
    ? `${lead} — auf Papier aufnehmen.`
    : `${lead}. Sie lädt, ${returnsText(cause)}.`;
}

// Eintrag der Auswahl: der Name der Zone, die PLZ dahinter (Prototyp). Die Adresse einer Bestellung ohne Ortsteil
// heißt schon nach ihrer PLZ; die PLZ steht dann nicht doppelt da.
export function placeLabel(place: { readonly name: string; readonly postal_code: string }): string {
  return place.name === `PLZ ${place.postal_code}`
    ? place.name
    : `${place.name} · ${place.postal_code}`;
}

// Lehnt die aktuelle Vorschau den Ort ab (außerhalb, nicht eingerichtet)? „Geschlossen“ liegt nicht
// am Ort: Dann ist die Zone gar nicht bestimmt.
export function previewRejectsPlace(preview: OrderPreviewState): boolean {
  if (preview.kind !== 'ready') return false;
  const { quote } = preview.preview;
  return (
    quote.open &&
    quote.order_type === 'delivery' &&
    !isAwaitingPlace(quote.delivery) &&
    !quote.delivery.ok
  );
}

// Der eine Satz zum Stand einer Lieferung, aus Zone und Urteil der aktuellen Vorschau, nie mit
// Betrag: Gebühr folgt (noch kein Ort), erreicht, nicht erreicht, außerhalb, nicht eingerichtet,
// Obergrenze, Position abgelehnt, gescheitert, gebremst, zurückgewiesen. `null`, solange keine Antwort zur
// aktuellen Fassung da ist, der Zettel leer ist oder geschlossen ist: Das sagt die Seite für alle
// Bestellarten gleich an. Er ersetzt bei Lieferung die Ansage der Summe.
export function deliveryStatusText(preview: OrderPreviewState): string | null {
  switch (preview.kind) {
    case 'empty':
    case 'pending':
    case 'expired':
    case 'offline':
    case 'held':
      return null;
    case 'failed':
      return `${previewFailedText(preview.failure)}.`;
    case 'rate_limited':
      return 'Summe kurz gebremst — gleich erneut.';
    case 'invalid':
      return 'Keine Summe für diese Angaben.';
    case 'ready':
      break;
  }
  const { quote } = preview.preview;
  if (!quote.open || quote.order_type !== 'delivery') return null;
  const raw = previewRejectionOf(preview.preview);
  // Eine abgelehnte Kombi sagt die Seite mit ihrem Namen an; Zone und Summe stehen ohne Kombi da.
  const rejection = raw !== null && isComboError(raw) ? null : raw;
  if (isAwaitingPlace(quote.delivery)) {
    return rejection === null ? FEE_FOLLOWS_TEXT : rejectionText(rejection);
  }
  if (!quote.delivery.ok) return placeSaid(quote.delivery.error);
  const zone = quote.delivery.terms.zone_name;
  if (rejection === null) return `${zone}, Mindestbestellwert erreicht.`;
  if (rejection === 'below_minimum_order') return `${zone}, Mindestbestellwert nicht erreicht.`;
  return rejectionText(rejection);
}

// Text unter dem Ort, wenn die Liste ihn braucht; `null`: nichts zu sagen.
function placesNoteText(state: PlacesState): string | null {
  if (state.kind !== 'ready') return null;
  const count = state.incompleteCount;
  const notSelectable =
    count === 1
      ? '1 Zone des Liefergebiets ist nicht wählbar — beim Inhaber melden.'
      : `${count} Zonen des Liefergebiets sind nicht wählbar — beim Inhaber melden.`;
  if (state.places.length === 0) {
    return count === 0
      ? 'Kein Liefergebiet eingerichtet — beim Inhaber melden. Bis dahin als Abholung aufnehmen.'
      : `${notSelectable} Bis dahin als Abholung aufnehmen.`;
  }
  return count === 0 ? null : notSelectable;
}

function Optional() {
  return (
    <>
      {' '}
      <span className="field__opt">(freiwillig)</span>
    </>
  );
}

// Straße und Hausnummer heißen weder Pflicht noch freiwillig: Fehlen sie, kommt der Hinweis beim Anlegen.
function TextField({
  field,
  value,
  optional = false,
  emptyHint = null,
  locked,
  error,
  inputRef,
  onChange,
}: {
  readonly field: AddressField;
  readonly value: string;
  readonly optional?: boolean;
  readonly emptyHint?: string | null;
  readonly locked: boolean;
  readonly error: string | undefined;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (field: AddressField, value: string) => void;
}) {
  const id = useId();
  const errorId = useId();
  const emptyId = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {ADDRESS_FIELD_LABEL[field]}
        {optional ? <Optional /> : null}
      </label>
      <input
        ref={inputRef}
        id={id}
        className="field__input"
        type="text"
        autoComplete="off"
        spellCheck={false}
        maxLength={ADDRESS_FIELD_LIMIT[field]}
        readOnly={locked}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(
          error === undefined ? null : errorId,
          emptyHint === null ? null : emptyId,
        )}
        value={value}
        onChange={(event) => onChange(field, event.target.value)}
      />
      {error === undefined ? null : (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
      {emptyHint === null ? null : (
        <p className="warn-note" id={emptyId}>
          {emptyHint}
        </p>
      )}
    </div>
  );
}

export const CHOOSE_PLACE_HINT =
  'Die Straße gehört zu keiner eindeutigen Zone — bitte Zone wählen.';
export const UNLISTED_PLACE_HINT = 'Die Zone dieser Straße ist nicht wählbar — Zone prüfen.';

// Hinweis am Ort nach der Übernahme einer Straße: Ort fehlt (bitte wählen), der Ort der Straße steht
// nicht in der Ortsliste (prüfen) oder ein gewählter Ort wurde überschrieben.
type PlaceNote =
  | { readonly kind: 'choose' }
  | { readonly kind: 'unlisted' }
  | { readonly kind: 'changed'; readonly name: string };

function placeNoteOf(
  outcome: StreetPlaceOutcome,
  place: DeliveryPlace | undefined,
): PlaceNote | null {
  switch (outcome) {
    case 'missing':
      return { kind: 'choose' };
    case 'unlisted':
      return { kind: 'unlisted' };
    case 'changed':
      return place === undefined ? null : { kind: 'changed', name: place.name };
    case 'set':
    case 'kept':
    case 'places_unavailable':
      return null;
    default: {
      const unknown: never = outcome;
      return unknown;
    }
  }
}

export function DeliveryAddressSection({
  api,
  onSessionExpired,
  onStreetPick,
  address,
  places,
  preview,
  locked,
  errors,
  emptyHints = {},
  streetRef,
  houseNumberRef,
  floorRef,
  placeRef,
  placeReadOnlyRef,
  onFieldChange,
  onPlaceChange,
  onRetryPlaces,
  onMoreItems,
  offline = false,
  closed = false,
  title = 'Adresse',
  intro,
  zoneNote = null,
}: {
  readonly api: NewOrderApi;
  readonly onSessionExpired: () => void;
  // Übernimmt einen Vorschlag in den Entwurf; `null`: nichts übernommen (gesperrt, Grenze).
  readonly onStreetPick: (suggestion: StreetSuggestion) => StreetPlaceOutcome | null;
  readonly address: DraftAddress;
  readonly places: PlacesState;
  readonly preview: OrderPreviewState;
  readonly locked: boolean;
  readonly errors: AddressFieldErrors;
  // Nach „Zurück zum Ausfüllen“: jedes leere Feld, solange es leer ist.
  readonly emptyHints?: Readonly<Partial<Record<AddressGapField, string | null>>>;
  readonly streetRef: RefObject<HTMLInputElement | null>;
  readonly houseNumberRef: RefObject<HTMLInputElement | null>;
  readonly floorRef: RefObject<HTMLInputElement | null>;
  readonly placeRef: RefObject<HTMLSelectElement | null>;
  // Im gesperrten Entwurf steht statt der Auswahl ein nur lesbares Feld.
  readonly placeReadOnlyRef: RefObject<HTMLInputElement | null>;
  readonly onFieldChange: (field: AddressField, value: string) => void;
  readonly onPlaceChange: (place: DeliveryPlace | null) => void;
  readonly onRetryPlaces: () => void;
  readonly onMoreItems: () => void;
  // Keine Verbindung: keine Straßenvorschläge, die Ortsliste sagt, warum sie fehlt.
  readonly offline?: boolean;
  // Geschlossen, auch während neu gerechnet wird: Die Zonenbox sagt dann nicht „wird geprüft“.
  readonly closed?: boolean;
  // Beim Ändern heißt der Abschnitt anders und sagt vorab, was der Server neu rechnet (Prototyp).
  readonly title?: string;
  readonly intro?: string;
  // Beim Ändern: Die gespeicherte Adresse passt zu keiner Zone eindeutig, die Annahme wählt neu (ADR 0053).
  readonly zoneNote?: string | null;
}) {
  const ids = {
    title: useId(),
    place: useId(),
    placeError: useId(),
    placeState: useId(),
    outsideHint: useId(),
    placeNote: useId(),
    zoneNote: useId(),
    zone: useId(),
  };
  // Nach der Übernahme einer Straße steht ein Hinweis am Ort, bis die Straße frei geändert oder ein Ort
  // gewählt ist; „bitte Ort wählen“ erledigt auch ein anders gesetzter Ort.
  const [placeNote, setPlaceNote] = useState<PlaceNote | null>(null);
  if (placeNote?.kind === 'choose' && address.place !== null) setPlaceNote(null);
  const placeNoteShown = locked ? null : placeNote;
  const listed = places.kind === 'ready' ? places.places : [];
  // Ein gewählter Ort bleibt sichtbar, auch wenn die Liste (noch) nicht geladen ist.
  const chosen = address.place;
  const options: readonly (DeliveryPlace | DraftPlace)[] =
    chosen !== null && !listed.some((place) => place.zone_id === chosen.zone_id)
      ? [chosen, ...listed]
      : listed;
  const choose = (zoneId: string) => {
    setPlaceNote(null);
    if (zoneId === '') {
      onPlaceChange(null);
      return;
    }
    // Die schon gewählte Zone erneut: nichts zu ändern (auch die Adresse einer Bestellung außerhalb der Liste).
    if (zoneId === chosen?.zone_id) return;
    const place = listed.find((candidate) => candidate.zone_id === zoneId);
    if (place !== undefined) onPlaceChange(place);
  };
  const zoneNoteShown = locked || chosen !== null ? null : zoneNote;
  // Lehnt die Vorschau den Ort ab, ist er markiert und verweist auf die Zonenbox, die den Grund
  // nennt — außer eine Meldung am Feld sagt es schon (kein Satz doppelt). Eine 400 markiert den Ort
  // nicht: sie kann an einer Position liegen. Abgelehnt braucht der Ort auch den Ausweg: Der Hinweis zur
  // Abholung rückt in die Zonenbox (Prototyp: der Ausweg steht dort) und hängt am Feld, sonst hört ihn beim
  // Gang von Feld zu Feld niemand. Grund und Hinweis haben je eine Kennung, damit keiner doppelt kommt.
  const rejected = previewRejectsPlace(preview);
  const hintInZone = rejected && !locked;
  const placeInvalid = errors.place !== undefined || rejected;
  const noteShown = places.kind !== 'ready' || placesNoteText(places) !== null;
  const placeDescribedBy = describedBy(
    errors.place === undefined ? null : ids.placeError,
    rejected && errors.place === undefined ? ids.zone : null,
    hintInZone ? ids.outsideHint : null,
    !locked && noteShown ? ids.placeState : null,
    placeNoteShown === null ? null : ids.placeNote,
    zoneNoteShown === null ? null : ids.zoneNote,
  );
  const pickStreet = (suggestion: StreetSuggestion): StreetPlaceOutcome | null => {
    const outcome = onStreetPick(suggestion);
    if (outcome !== null) setPlaceNote(placeNoteOf(outcome, placeOf(suggestion, listed)));
    return outcome;
  };

  return (
    <section className="form__group" aria-labelledby={ids.title}>
      <h2 className="form__title" id={ids.title}>
        {title}
      </h2>
      {intro === undefined ? null : <p className="form__hint">{intro}</p>}
      <div className="form__row form__row--street">
        {locked ? (
          <TextField
            field="street"
            value={address.street}
            locked
            error={errors.street}
            inputRef={streetRef}
            onChange={onFieldChange}
          />
        ) : (
          <StreetField
            api={api}
            onSessionExpired={onSessionExpired}
            label={ADDRESS_FIELD_LABEL.street}
            value={address.street}
            places={listed}
            error={errors.street}
            emptyHint={emptyHints.street ?? null}
            inputRef={streetRef}
            onChange={(value) => {
              setPlaceNote(null);
              onFieldChange('street', value);
            }}
            onPick={pickStreet}
            nextFieldRef={houseNumberRef}
            offline={offline}
          />
        )}
        <TextField
          field="houseNumber"
          value={address.houseNumber}
          emptyHint={emptyHints.houseNumber ?? null}
          locked={locked}
          error={errors.houseNumber}
          inputRef={houseNumberRef}
          onChange={onFieldChange}
        />
      </div>
      <div className="form__row">
        <div className="field">
          <label className="field__label" htmlFor={ids.place}>
            {ADDRESS_FIELD_LABEL.place}
          </label>
          {locked ? (
            // Abgeschickt: nur lesbar wie die anderen Felder (fokussierbar, nicht deaktiviert).
            <input
              ref={placeReadOnlyRef}
              id={ids.place}
              className="field__input"
              type="text"
              readOnly
              aria-required
              aria-invalid={placeInvalid || undefined}
              aria-describedby={placeDescribedBy}
              value={chosen === null ? '' : placeLabel(chosen)}
            />
          ) : (
            <div className="field__box">
              <select
                ref={placeRef}
                id={ids.place}
                className="field__input field__select"
                aria-required
                aria-invalid={placeInvalid || undefined}
                aria-describedby={placeDescribedBy}
                value={chosen?.zone_id ?? ''}
                onChange={(event) => choose(event.target.value)}
              >
                <option value="">Bitte wählen</option>
                {options.map((place) => (
                  <option key={place.zone_id} value={place.zone_id}>
                    {placeLabel(place)}
                  </option>
                ))}
              </select>
              <ChevronIcon />
            </div>
          )}
          {errors.place === undefined ? null : (
            <p className="field__error" id={ids.placeError}>
              {errors.place}
            </p>
          )}
          {placeNoteShown === null ? null : placeNoteShown.kind === 'changed' ? (
            <p className="field__hint" id={ids.placeNote}>
              {`Zone geändert auf ${placeNoteShown.name}.`}
            </p>
          ) : (
            <p className="warn-note" id={ids.placeNote}>
              {placeNoteShown.kind === 'choose' ? CHOOSE_PLACE_HINT : UNLISTED_PLACE_HINT}
            </p>
          )}
          {zoneNoteShown === null ? null : (
            <p className="warn-note" id={ids.zoneNote}>
              {zoneNoteShown}
            </p>
          )}
          {locked ? null : (
            <PlacesNote
              state={places}
              id={ids.placeState}
              offline={offline}
              onRetry={onRetryPlaces}
            />
          )}
        </div>
        <TextField
          field="floor"
          value={address.floor}
          optional
          locked={locked}
          error={errors.floor}
          inputRef={floorRef}
          onChange={onFieldChange}
        />
      </div>
      {locked || hintInZone ? null : <p className="form__hint">{OUTSIDE_AREA_HINT}</p>}
      <ZoneBox
        hasPlace={chosen !== null}
        closed={closed}
        preview={preview}
        locked={locked}
        reasonId={ids.zone}
        outsideHintId={hintInZone ? ids.outsideHint : null}
        onMoreItems={onMoreItems}
      />
    </section>
  );
}

function PlacesNote({
  state,
  id,
  offline,
  onRetry,
}: {
  readonly state: PlacesState;
  readonly id: string;
  readonly offline: boolean;
  readonly onRetry: () => void;
}) {
  const withPaper = !useInOperatorAccess();
  const cause = useOutageCause();
  if (state.kind === 'ready') {
    const text = placesNoteText(state);
    return text === null ? null : (
      <p className="field__hint" id={id}>
        {text}
      </p>
    );
  }
  if (state.kind === 'loading') {
    return (
      <p className="field__hint" id={id}>
        Zonen werden geladen …
      </p>
    );
  }
  return (
    <div className="note note--warning">
      <NoteIcon />
      {/* Nur der Text beschreibt die Zone, nicht der Knopf daneben. */}
      <div id={id}>
        <b>{PLACES_FAILED_TEXT}</b>
        <span>
          {offline
            ? placesOfflineText(withPaper, cause)
            : state.kind === 'failed'
              ? `Ohne Zone keine Endsumme. Erneut laden${withPaper ? ' oder auf Papier aufnehmen' : ''}.`
              : 'Nach der Anmeldung werden die Zonen neu geladen.'}
        </span>
      </div>
      {state.kind === 'failed' && !offline ? (
        <div className="note__acts">
          <button type="button" className="btn" data-refocus="place" onClick={onRetry}>
            Zonen neu laden
          </button>
        </div>
      ) : null}
    </div>
  );
}

// Liefergebiet nach der Vorschau des Servers; ohne aktuelle Antwort keine Zone und kein Betrag.
function ZoneBox({
  hasPlace,
  closed,
  preview,
  locked,
  reasonId,
  outsideHintId,
  onMoreItems,
}: {
  readonly hasPlace: boolean;
  readonly closed: boolean;
  readonly preview: OrderPreviewState;
  readonly locked: boolean;
  // Kennung des Grundes bei abgelehntem Ort, für die Beschreibung am Feld.
  readonly reasonId: string;
  // Kennung des Hinweises zur Abholung, wenn er hier steht; `null` sonst.
  readonly outsideHintId: string | null;
  readonly onMoreItems: () => void;
}) {
  const cause = useOutageCause();
  if (!hasPlace) {
    return (
      <p className="zone">
        <InfoIcon />
        <span>Liefergebiet steht fest, sobald die Zone gewählt ist.</span>
      </p>
    );
  }
  // Ohne Antwort kein Betrag: derselbe Satz wie im Zettel, damit die Box nicht verschwindet.
  const plain = (text: string) => (
    <p className="zone">
      <InfoIcon />
      <span>{text}</span>
    </p>
  );
  if (closed) return plain(CLOSED_ZONE_TEXT);
  switch (preview.kind) {
    case 'empty':
      return plain('Liefergebiet steht fest, sobald ein Artikel auf dem Zettel ist.');
    case 'pending':
      return plain('Liefergebiet wird geprüft …');
    case 'rate_limited':
      return plain('Liefergebiet kurz gebremst — gleich erneut.');
    case 'failed':
      return plain(`${previewFailedText(preview.failure)}.`);
    case 'invalid':
      return plain(INVALID_PREVIEW_TEXT.delivery);
    case 'expired':
      return plain('Liefergebiet nach der Anmeldung erneut prüfen.');
    case 'offline':
      return plain(`${unavailableText('Liefergebiet', cause)}.`);
    case 'held':
      return plain('Liefergebiet prüft der Server beim Speichern.');
    case 'ready':
      break;
  }
  const { quote } = preview.preview;
  if (!quote.open) return plain(CLOSED_ZONE_TEXT);
  if (quote.order_type !== 'delivery') return null;
  // Eine Antwort ohne Ort gehört nie zur Fassung mit Ort; der Zweig grenzt nur den Typ ein.
  if (isAwaitingPlace(quote.delivery)) return plain('Liefergebiet wird geprüft …');
  if (!quote.delivery.ok) {
    return (
      <div className="zone zone--out">
        <NoteIcon />
        <div>
          <div id={reasonId}>
            <b>{PLACE_REJECTION_TEXT[quote.delivery.error].title}</b>
            <span>Keine Liefergebühr, also keine Endsumme.</span>
          </div>
          {outsideHintId === null ? null : <span id={outsideHintId}>{OUTSIDE_AREA_HINT}</span>}
        </div>
      </div>
    );
  }
  const { terms } = quote.delivery;
  const { charge } = quote;
  if (charge !== null && charge.minimum_order_shortfall_cents > 0) {
    return (
      <div className="zone zone--short">
        <NoteIcon />
        <div>
          <b>
            {`${terms.zone_name} · ${shortfallText(
              charge.minimum_order_shortfall_cents,
              terms.min_order_cents,
            )}`}
          </b>
          <span>
            {`Liefergebühr ${formatCents(terms.delivery_fee_cents)}, gezählt wird der Warenwert ohne Gebühr.`}
          </span>
          {locked ? null : (
            <div className="zone__acts">
              <button type="button" className="btn" onClick={onMoreItems}>
                Artikel ergänzen
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (charge === null) {
    return (
      <p className="zone">
        <InfoIcon />
        <span>
          <b>{terms.zone_name}</b>
          {` · Liefergebühr ${formatCents(terms.delivery_fee_cents)}`}
        </span>
      </p>
    );
  }
  return (
    <p className="zone zone--ok">
      <TickIcon />
      <span>
        <b>{terms.zone_name}</b>
        {` · Liefergebühr ${formatCents(terms.delivery_fee_cents)} · Mindestbestellwert ${formatCents(
          terms.min_order_cents,
        )} erreicht`}
      </span>
    </p>
  );
}
