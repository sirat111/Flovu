import type { OwnerOffer, OwnerOffersResponse } from '@fluvo/schemas';
import { AlertIcon, InfoIcon, MinusIcon, PlusIcon, TickIcon } from '../icons';
import { formatCents } from '../orders/format';
import { useWriteLock } from '../operator/write-lock';
import { ActButton, EVERY_TAP } from './ActButton';
import {
  daysLine,
  firstWeekPosition,
  gapNotes,
  HOLIDAY_HINT,
  notCheaperTitle,
  pickText,
  stateWord,
  typesText,
  type GapNote,
} from './offers-text';
import { editKey, KEYS, unreadableKey } from './offer-sheet-text';
import { toggleKey } from './offer-toggle-text';
import type { ShownFailure } from './use-offer-toggle';

// Liste der Seite „Angebote“ (Prototyp inhaber-angebote): Zahl und Zusammenfassung im Kopf, je Angebot eine Karte. Was
// an einem Angebot nicht stimmt und wo es nicht wirkt, steht an seiner Karte, so wie der Server es meldet.

const RULE =
  'Annahme und KI rechnen den Preis automatisch, wenn Tag und Bestellart passen; es zählt der Tag, an dem das Essen rausgeht.';

// Unvollständige zuerst (nur dort ist etwas zu tun), dann nach dem ersten Wochentag ab Montag, sonst wie der Server.
// Nicht nach an/aus, damit eine Karte beim Umschalten nicht springt.
function ordered(offers: readonly OwnerOffer[], withGaps: ReadonlySet<string>): OwnerOffer[] {
  return offers
    .map((offer, index) => ({ offer, index }))
    .sort(
      (a, b) =>
        Number(withGaps.has(b.offer.id)) - Number(withGaps.has(a.offer.id)) ||
        firstWeekPosition(a.offer) - firstWeekPosition(b.offer) ||
        a.index - b.index,
    )
    .map(({ offer }) => offer);
}

export function WarningNote({ note, id }: { readonly note: GapNote; readonly id?: string }) {
  return (
    <div className="note note--warning" id={id}>
      <AlertIcon />
      <div>
        <b>{note.title}</b>
        <span>{note.detail}</span>
      </div>
    </div>
  );
}

function listTitle(listed: number, unreadable: number): string {
  if (listed > 0) return `Tagespreise · ${listed}`;
  return unreadable > 0 ? 'Keine lesbaren Angebote' : 'Noch keine Angebote';
}

export interface OfferListProps {
  readonly data: OwnerOffersResponse;
  // Wie viele Angebote einen Hinweis haben, aber nicht in der Liste stehen, und ihre IDs.
  readonly unreadable: number;
  readonly unreadableIds: readonly string[];
  readonly why: string | null;
  // Sperrgrund für „Neues Angebot“: nur ohne Verbindung; Bearbeiten öffnet immer.
  readonly newWhy: string | null;
  readonly busyId: string | null;
  // Bleibender Hinweis nach dem letzten Schalten; steht an der Karte, deren ID er trägt.
  readonly failure: ShownFailure | null;
  readonly headingId: string;
  // Schlüssel, unter dem die Seite den Fokus auf die Überschrift setzen kann.
  readonly headingFocusKey: string;
  readonly onBlocked: (why: string) => void;
  readonly onToggle: (offer: OwnerOffer) => void;
  readonly onNew: () => void;
  readonly onEdit: (offer: OwnerOffer) => void;
  // ID und Nummer (ab 1) eines nicht lesbaren Angebots.
  readonly onRemoveUnreadable: (offerId: string, index: number) => void;
}

export function OfferList({
  data,
  unreadable,
  unreadableIds,
  why,
  newWhy,
  busyId,
  failure,
  headingId,
  headingFocusKey,
  onBlocked,
  onToggle,
  onNew,
  onEdit,
  onRemoveUnreadable,
}: OfferListProps) {
  const { offers } = data;
  // „Kein kommender Feiertag“ ist kein Mangel des Angebots: Es steht als Hinweis an der Karte, nicht als unvollständig.
  const incomplete = data.incomplete.filter((issue) => issue.problem !== 'no_upcoming_holiday');
  const waiting = new Set(
    data.incomplete
      .filter((issue) => issue.problem === 'no_upcoming_holiday')
      .map((issue) => issue.offer_id),
  );
  const withGaps = new Set(incomplete.map((issue) => issue.offer_id));
  const on = offers.filter((offer) => offer.active).length;
  return (
    <section className="panel owner-offers" aria-labelledby={headingId}>
      <div className="panel__head">
        <h2 id={headingId} tabIndex={-1} data-focus-key={headingFocusKey}>
          {listTitle(offers.length, unreadable)}
        </h2>
        <ActButton
          label="Neues Angebot"
          kind="primary"
          icon={<PlusIcon />}
          popup
          why={newWhy}
          focusKey={KEYS.newOffer}
          counts={EVERY_TAP}
          onBlocked={onBlocked}
          onPress={onNew}
        />
      </div>
      {offers.length === 0 ? (
        <>
          <p>
            Ein Angebot setzt an bestimmten Tagen einen festen Preis je Gericht, zum Beispiel
            montags jede kleine Pizza für 6,00 €.
          </p>
          <p className="panel__hint">
            Annahme und KI rechnen ihn automatisch, wenn Tag und Bestellart passen. Es zählt der
            Tag, an dem das Essen rausgeht.
          </p>
        </>
      ) : (
        <>
          <p className="panel__hint">{`${on} von ${offers.length} an. ${RULE}`}</p>
          {/* `role="list"`: Mit `list-style: none` lassen manche Vorleser (Safari) die Liste sonst fallen. */}
          {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe oben */}
          <ul className="ocards" role="list">
            {ordered(offers, withGaps).map((offer) => (
              <OfferCard
                key={offer.id}
                idBase={`${headingId}-${offer.id}`}
                offer={offer}
                gaps={gapNotes(
                  incomplete
                    .filter((issue) => issue.offer_id === offer.id)
                    .map((issue) => issue.problem),
                  offer,
                )}
                waitsForHoliday={waiting.has(offer.id)}
                why={why}
                busy={busyId === offer.id}
                failure={failure?.offerId === offer.id ? failure.text : null}
                onBlocked={onBlocked}
                onToggle={() => onToggle(offer)}
                onEdit={() => onEdit(offer)}
              />
            ))}
          </ul>
        </>
      )}
      <UnreadableRows ids={unreadableIds} onBlocked={onBlocked} onRemove={onRemoveUnreadable} />
    </section>
  );
}

// Ein Angebot, das sich nicht lesen lässt, hat keine Karte; entfernen lässt es sich über seine ID, im
// Betreiber-Zugriff (ADR 0075) nur mit der Befugnis `offers`.
function UnreadableRows({
  ids,
  onBlocked,
  onRemove,
}: {
  readonly ids: readonly string[];
  readonly onBlocked: (why: string) => void;
  readonly onRemove: (offerId: string, index: number) => void;
}) {
  const writeLock = useWriteLock('offers');
  if (ids.length === 0) return null;
  return (
    // eslint-disable-next-line jsx-a11y/no-redundant-roles -- `list-style: none` lässt manche Vorleser die Liste sonst fallen
    <ul className="setrows ounreadable" role="list">
      {ids.map((id, index) => (
        <li key={id} className="setrow">
          <div className="setrow__main">
            <b>{`Nicht lesbares Angebot ${index + 1}`}</b>
            <span>Wirkt für kein Gericht.</span>
          </div>
          <div className="setrow__acts">
            <ActButton
              label="Entfernen"
              srLabel={`nicht lesbares Angebot ${index + 1}`}
              why={writeLock}
              popup
              focusKey={unreadableKey(id)}
              counts={EVERY_TAP}
              onBlocked={onBlocked}
              onPress={() => onRemove(id, index + 1)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

// Karte je Angebot. Der Zustand steht als Wort mit Symbol da, nie nur als Farbe; der Schalter lässt Zustand und
// Hinweise seiner Karte mit vorlesen.
function OfferCard({
  idBase,
  offer,
  gaps,
  waitsForHoliday,
  why,
  busy,
  failure,
  onBlocked,
  onToggle,
  onEdit,
}: {
  readonly idBase: string;
  readonly offer: OwnerOffer;
  readonly gaps: readonly GapNote[];
  readonly waitsForHoliday: boolean;
  readonly why: string | null;
  readonly busy: boolean;
  readonly failure: string | null;
  readonly onBlocked: (why: string) => void;
  readonly onToggle: () => void;
  readonly onEdit: () => void;
}) {
  const word = stateWord(offer);
  const writeLock = useWriteLock('offers');
  // Wie im Prototyp: Bei einem unvollständigen Angebot sagen die Hinweise schon, wo es nicht wirkt.
  const weak = gaps.length === 0 && offer.not_cheaper_items.length > 0;
  const stateId = `${idBase}-state`;
  const gapId = (index: number) => `${idBase}-gap-${index}`;
  const weakId = `${idBase}-weak`;
  const holidayId = `${idBase}-holiday`;
  const failureId = `${idBase}-failure`;
  const described = [
    stateId,
    ...gaps.map((_gap, index) => gapId(index)),
    ...(waitsForHoliday ? [holidayId] : []),
    ...(weak ? [weakId] : []),
    ...(failure === null ? [] : [failureId]),
  ].join(' ');
  return (
    <li className="ocard">
      <div className="ocard__head">
        <h3 className="ocard__name">{offer.name}</h3>
        <span
          id={stateId}
          className={gaps.length > 0 ? 'ocard__state ocard__state--warn' : 'ocard__state'}
        >
          {gaps.length > 0 ? <AlertIcon /> : offer.active ? <TickIcon /> : <MinusIcon />}
          {gaps.length > 0 ? `unvollständig · ${word}` : word}
        </span>
      </div>
      <p className="ocard__price">
        {formatCents(offer.price_cents)}
        <span> je Gericht</span>
      </p>
      <dl className="ocard__vals">
        <div>
          <dt>Tage</dt>
          <dd>{daysLine(offer)}</dd>
        </div>
        <div>
          <dt>Bestellarten</dt>
          <dd>{typesText(offer.order_types)}</dd>
        </div>
        <div className="ocard__wide">
          <dt>Gerichte</dt>
          <dd>{pickText(offer)}</dd>
        </div>
      </dl>
      {gaps.map((gap, index) => (
        <WarningNote
          key={gap.title}
          id={gapId(index)}
          note={{ title: `Unvollständig: ${gap.title}`, detail: gap.detail }}
        />
      ))}
      {waitsForHoliday ? (
        <div className="note note--info" id={holidayId}>
          <InfoIcon />
          <div>
            <b>{HOLIDAY_HINT.title}</b>
            <span>{HOLIDAY_HINT.detail}</span>
          </div>
        </div>
      ) : null}
      {weak ? (
        <WarningNote
          id={weakId}
          note={{
            title: notCheaperTitle(offer),
            detail: `Dort ist die Karte nicht teurer als ${formatCents(offer.price_cents)}.`,
          }}
        />
      ) : null}
      {failure === null ? null : (
        <div className="note note--error" id={failureId}>
          <AlertIcon />
          <div>
            <span>{failure}</span>
          </div>
        </div>
      )}
      <div className="ocard__acts">
        <ActButton
          label={busy ? 'Wird gespeichert…' : offer.active ? 'Ausschalten' : 'Einschalten'}
          srLabel={offer.name}
          why={why}
          busy={busy}
          describedBy={described}
          focusKey={toggleKey(offer.id)}
          counts={EVERY_TAP}
          onBlocked={onBlocked}
          onPress={onToggle}
        />
        {/* Die Karte zeigt, was gespeichert ist; ohne Befugnis im Betreiber-Zugriff öffnet sich deshalb kein Blatt. */}
        <ActButton
          label="Bearbeiten"
          srLabel={offer.name}
          why={writeLock}
          popup
          focusKey={editKey(offer.id)}
          counts={EVERY_TAP}
          onBlocked={onBlocked}
          onPress={onEdit}
        />
      </div>
    </li>
  );
}
