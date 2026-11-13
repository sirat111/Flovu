import { NoteIcon } from '../icons';
import { ConfirmSheet } from './ConfirmSheet';
import { isAddressGap, type MinimumShortfall, type MissingField } from './create-block';
import { shortfallText } from './delivery-format';

// Rückfrage vor dem Anlegen: ein Blatt für alle offenen Punkte (unter dem Mindestbestellwert, leere
// Felder), damit ein Doppeltipp auf „Trotzdem anlegen“ nie zwei Rückfragen ungesehen bestätigt. Die
// Überschrift richtet sich nach dem Inhalt. Der Betrag steht nie in einer Live-Ansage; im Text des
// Blatts und im Hinweis am Knopf ist er zulässig (nur sichtbar bzw. Beschreibung).
const MINIMUM_SHEET_TITLE = 'Unter dem Mindestbestellwert — trotzdem anlegen?';
const MISSING_SHEET_TITLE = 'Nicht alles ausgefüllt';
const BOTH_SHEET_TITLE = 'Unter dem Mindestbestellwert, nicht alles ausgefüllt — trotzdem anlegen?';
const MINIMUM_SHEET_TEXT = 'Angelegt wird dann als Ausnahme; das wird protokolliert.';
const ADDRESS_GAP_SHEET_TEXT =
  'Die Bestellung trägt dann „Adresse nachtragen“. Nachtragen geht später im Detailblatt der Übersicht.';

// Inhalt der Rückfrage, festgehalten beim Öffnen: ändert sich der Stand (etwa eine Vorschau trifft
// erst danach ein), bleibt das Blatt, wie es gesehen wurde, und „Trotzdem anlegen“ wirkt nur so.
export interface CreateSheet {
  readonly kind: 'create';
  readonly belowMinimum: boolean;
  readonly shortfall: MinimumShortfall | null;
  readonly missing: readonly MissingField[];
}

function createSheetTitle(belowMinimum: boolean, missingCount: number): string {
  if (!belowMinimum) return MISSING_SHEET_TITLE;
  return missingCount === 0 ? MINIMUM_SHEET_TITLE : BOTH_SHEET_TITLE;
}

// Die eine Rückfrage vor dem Anlegen; liest nur den beim Öffnen festgehaltenen Inhalt.
export function CreateSheetView({
  sheet,
  onConfirm,
  onBack,
  onDismiss,
}: {
  readonly sheet: CreateSheet;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  readonly onDismiss: () => void;
}) {
  const { belowMinimum, shortfall, missing } = sheet;
  return (
    <ConfirmSheet
      title={createSheetTitle(belowMinimum, missing.length)}
      confirmLabel="Trotzdem anlegen"
      backLabel={missing.length > 0 ? 'Zurück zum Ausfüllen' : 'Artikel ergänzen'}
      onConfirm={onConfirm}
      onBack={onBack}
      // Mit dem Mindestwert hat der Nebenknopf eine eigene Wirkung; Escape und Schleier schließen
      // dann nur. Fehlen nur Angaben, wirken sie wie „Zurück zum Ausfüllen“ (wie bisher).
      {...(belowMinimum ? { onDismiss } : {})}
    >
      {/* `role="list"`: Safari mit VoiceOver lässt eine Liste mit `list-style: none` sonst als Liste
          fallen; das Tablet der Annahme kann ein iPad sein. */}
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- siehe Kommentar oben (Safari/VoiceOver) */}
      <ul className="empty-list" role="list">
        {belowMinimum ? (
          <li>
            <NoteIcon />
            <span>
              {shortfall === null
                ? 'Unter dem Mindestbestellwert.'
                : `Unter dem Mindestbestellwert: ${shortfallText(shortfall.shortfallCents, shortfall.minimumCents)}.`}
            </span>
          </li>
        ) : null}
        {missing.map(({ field, text }) => (
          <li key={field}>
            <NoteIcon />
            <span>{text}</span>
          </li>
        ))}
      </ul>
      {belowMinimum ? <p className="sheet__hint">{MINIMUM_SHEET_TEXT}</p> : null}
      {missing.some(({ field }) => isAddressGap(field)) ? (
        <p className="sheet__hint">{ADDRESS_GAP_SHEET_TEXT}</p>
      ) : null}
    </ConfirmSheet>
  );
}
