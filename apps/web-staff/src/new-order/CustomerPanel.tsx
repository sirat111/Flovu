import type { DeliveryPlace, OrderTimeChoice, StreetSuggestion } from '@fluvo/schemas';
import type { NewOrderApi } from '../api/new-order';
import { CustomerStep, type CustomerFieldErrors } from './CustomerFields';
import {
  DeliveryAddressSection,
  type AddressFieldErrors,
  type PlacesState,
} from './DeliveryFields';
import {
  rememberAsked,
  type AddressField,
  type CustomerField,
  type DraftWhen,
  type OrderDraft,
  type PreorderField,
  type RememberChoice,
  type StreetPlaceOutcome,
} from './order-draft';
import type { RequestedText } from './time-text';
import { RememberSection } from './RememberSection';
import { TimeSection } from './TimeSection';
import type { DraftFocus } from './use-draft-focus';
import type { OrderPreviewState } from './use-order-preview';

// Handgriffe im Schritt „Kunde“ (bei Lieferung „Kunde und Adresse“).
export interface CustomerEdits {
  readonly onStreetPick: (suggestion: StreetSuggestion) => StreetPlaceOutcome | null;
  readonly onAddressField: (field: AddressField, value: string) => void;
  readonly onPlaceChange: (place: DeliveryPlace | null) => void;
  readonly onRetryPlaces: () => void;
  readonly onMoreItems: () => void;
  readonly onWhen: (next: 'minutes' | 'preorder') => void;
  readonly onMinutes: (minutes: number) => void;
  readonly onPreorderField: (field: PreorderField, value: string) => void;
  readonly onCustomerField: (field: CustomerField, value: string) => void;
  readonly onRemember: (answer: RememberChoice) => void;
}

// Was die Zeit-Wahl zeigt; die Texte entstehen beim Zeichnen der Seite.
export interface CustomerTime {
  readonly choice: OrderTimeChoice | null;
  readonly zoneName: string | null;
  readonly closedText: string | null;
  readonly preorderText: RequestedText;
  readonly today: string;
}

// Ist zur gewählten Zeit geschlossen: bei einer Vorbestellung laut Rechnung zur Wunschzeit, sonst jetzt.
function closedFor(when: DraftWhen, preview: OrderPreviewState, closedNow: boolean): boolean {
  if (when !== 'preorder') return closedNow;
  return preview.kind === 'ready' && !preview.preview.quote.open;
}

// Der Schritt „Kunde“ der Seite „Neue Bestellung“: Name, Rufnummer, Notiz, Zeit und bei Lieferung die
// Adresse mit Zone und, sobald eine Straße dasteht, „Adresse merken?“.
export function CustomerPanel({
  api,
  onSessionExpired,
  draft,
  places,
  preview,
  locked,
  offline,
  when,
  closedNow,
  addressErrors,
  fieldErrors,
  emptyHints,
  focus,
  time,
  nameOptional,
  edits,
}: {
  readonly api: NewOrderApi;
  readonly onSessionExpired: () => void;
  readonly draft: OrderDraft;
  readonly places: PlacesState;
  readonly preview: OrderPreviewState;
  readonly locked: boolean;
  readonly offline: boolean;
  readonly when: DraftWhen;
  // Geschlossen laut Server, jetzt.
  readonly closedNow: boolean;
  readonly addressErrors: AddressFieldErrors;
  readonly fieldErrors: CustomerFieldErrors;
  readonly emptyHints: {
    readonly street: string | null;
    readonly houseNumber: string | null;
    readonly name: string | null;
    readonly remember: string | null;
  };
  readonly focus: DraftFocus;
  readonly time: CustomerTime;
  readonly nameOptional: boolean;
  readonly edits: CustomerEdits;
}) {
  return (
    <CustomerStep
      {...(draft.orderType === 'delivery'
        ? {
            orderType: 'delivery',
            address: (
              <DeliveryAddressSection
                api={api}
                onSessionExpired={onSessionExpired}
                onStreetPick={edits.onStreetPick}
                address={draft.address}
                places={places}
                preview={preview}
                locked={locked}
                errors={addressErrors}
                emptyHints={{ street: emptyHints.street, houseNumber: emptyHints.houseNumber }}
                streetRef={focus.streetRef}
                houseNumberRef={focus.houseNumberRef}
                floorRef={focus.floorRef}
                placeRef={focus.placeRef}
                placeReadOnlyRef={focus.placeReadOnlyRef}
                onFieldChange={edits.onAddressField}
                onPlaceChange={edits.onPlaceChange}
                onRetryPlaces={edits.onRetryPlaces}
                onMoreItems={edits.onMoreItems}
                offline={offline}
                closed={closedFor(when, preview, closedNow)}
              />
            ),
            remember: rememberAsked(draft) ? (
              <RememberSection
                answer={draft.remember}
                known={draft.knownCustomer}
                locked={locked}
                emptyHint={emptyHints.remember}
                yesRef={focus.rememberRef}
                onAnswer={edits.onRemember}
              />
            ) : null,
          }
        : { orderType: draft.orderType })}
      customer={draft.customer}
      time={
        <TimeSection
          orderType={draft.orderType}
          time={draft.time}
          when={when}
          choice={time.choice}
          zoneName={time.zoneName}
          closedText={time.closedText}
          preorderText={time.preorderText}
          today={time.today}
          locked={locked}
          dateRef={focus.preorderDateRef}
          clockRef={focus.preorderClockRef}
          onWhen={edits.onWhen}
          onMinutes={edits.onMinutes}
          onPreorderField={edits.onPreorderField}
        />
      }
      nameOptional={nameOptional}
      locked={locked}
      errors={fieldErrors}
      nameEmptyHint={emptyHints.name}
      headingRef={focus.stepHeadingRef}
      nameRef={focus.nameRef}
      noteRef={focus.noteRef}
      onChange={edits.onCustomerField}
    />
  );
}
