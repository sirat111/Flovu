import { useEffect, useId, useRef, useState } from 'react';
import {
  MAX_END_REASON_NOTE_LENGTH,
  type CancelReason,
  type EndedUnpaidReason,
} from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { NoteIcon } from '../icons';
import { useInputHold } from '../pwa/work-holds';
import { SheetHead } from '../SheetHead';
import { BlockedSaidRegion } from './BlockedSaidRegion';
import {
  COMMAND_FAILURE_TEXT,
  type BlockedSaid,
  type CommandFailure,
  type EndKind,
  type EndSheetDetail,
  type OrderTarget,
} from './end-actions';
import { formatDetailAddress } from './detail-content';
import { ORDER_TYPE_LABEL, formatCents, formatStreetLine } from './format';
import { REASON_LABEL } from './reason-labels';
import { CANCEL_REASON_OPTIONS, unpaidReasonOptions } from './reason-options';

// Grund-Blatt für Stornieren und „Nie abgeholt / Nicht zugestellt" (Prototyp `cancelSheet()`, FA-11,
// FA-15): ein Grund aus der festen Liste ist Pflicht, Freitext nur bei „Sonstiges" — mit Hinweis, keine
// Personendaten einzutragen, denn er wird gespeichert. Bestätigen bleibt bedienbar, aber per
// `aria-disabled` gesperrt, bis ein Grund gewählt ist, damit Vorleser den Grund der Sperre hören. Fällt
// die Verbindung weg, bleibt das Blatt samt Wahl offen; der Ausfall geht als Grund der Sperre vor. Unter
// der Überschrift steht, worum es geht: Adresse oder sonst Name und die Summe, aus dem Detail des Servers;
// ohne Detail nur Nummer und Art. Angesagt wird davon nichts.

export type EndChoice =
  | { readonly kind: 'cancel'; readonly reason: CancelReason; readonly note?: string }
  | { readonly kind: 'unpaid'; readonly reason: EndedUnpaidReason; readonly note?: string };

interface EndText {
  readonly title: string;
  readonly noteTitle: string;
  readonly noteText: string;
  readonly confirm: string;
}

function endText(kind: EndKind, target: OrderTarget): EndText {
  const no = target.orderNumber;
  if (kind === 'cancel') {
    return {
      title: `Bestellung ${no} stornieren`,
      noteTitle: 'Vorher mit der Küche klären.',
      noteText: 'Es gibt keinen Storno-Bon: der Küche Bescheid sagen.',
      confirm: 'Stornieren',
    };
  }
  if (target.orderType === 'delivery') {
    return {
      title: `Bestellung ${no} nicht zugestellt`,
      noteTitle: 'Für Lieferungen, die zurückkommen.',
      noteText:
        'Kein Storno: die Bestellung endet als nicht zugestellt und zählt im Tagesabschluss getrennt.',
      confirm: 'Als nicht zugestellt beenden',
    };
  }
  return {
    title: `Bestellung ${no} nie abgeholt`,
    noteTitle: 'Kein Storno.',
    noteText: 'Die Bestellung endet als nicht abgeholt und zählt im Tagesabschluss getrennt.',
    confirm: 'Als nie abgeholt beenden',
  };
}

export interface CancelSheetProps {
  readonly kind: EndKind;
  readonly target: OrderTarget;
  readonly detail: EndSheetDetail | null;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  readonly blockedReason: string | null;
  readonly blockedSaid: BlockedSaid | null;
  // Tipp auf den wegen des Ausfalls gesperrten Knopf, auch solange kein Grund gewählt ist.
  readonly onBlockedTap: () => void;
  readonly onBack: () => void;
  readonly onConfirm: (choice: EndChoice) => void;
  // Nur im Inhaber-Bereich: Der Aufrufer fragt nach, bevor ein gewählter Grund verloren geht, und behandelt Escape
  // selbst. `asking`: Seine Rückfrage steht gerade darüber.
  readonly asking?: boolean;
  readonly onChosen?: () => void;
}

function useEscape(active: boolean, onEscape: () => void): void {
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);
  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onEscapeRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [active]);
}

export function CancelSheet({
  kind,
  target,
  detail,
  busy,
  failure,
  blockedReason,
  blockedSaid,
  onBlockedTap,
  onBack,
  onConfirm,
  asking,
  onChosen,
}: CancelSheetProps) {
  const titleId = useId();
  const reasonTitleId = useId();
  const whyId = useId();
  const noteId = useId();
  const noteHintId = useId();
  const noteCountId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [cancelReason, setCancelReason] = useState<CancelReason | null>(null);
  const [unpaidReason, setUnpaidReason] = useState<EndedUnpaidReason | null>(null);
  const [note, setNote] = useState('');
  const text = endText(kind, target);
  const reason = kind === 'cancel' ? cancelReason : unpaidReason;
  useInputHold(reason !== null);
  const whyText = blockedReason ?? (reason === null ? 'Erst einen Grund wählen.' : null);
  const address = detail?.customer?.address ?? null;
  const name = detail?.customer?.contact_name;
  // Vor dem endgültigen Storno erkennt man eine Lieferung ohne Straße eher am Namen als an Ort oder PLZ.
  const who =
    address === null
      ? name
      : formatStreetLine(address) === ''
        ? (name ?? formatDetailAddress(address))
        : formatDetailAddress(address);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEscape(asking === undefined, onBack);

  const confirm = () => {
    if (busy) return;
    // Der Text zählt nur bei „Sonstiges"; leer bleibt er weg, weil das Schema mindestens ein Zeichen
    // verlangt.
    const trimmed = note.trim();
    const withNote = reason === 'sonstiges' && trimmed.length > 0 ? { note: trimmed } : {};
    if (kind === 'cancel' && cancelReason !== null) {
      onConfirm({ kind: 'cancel', reason: cancelReason, ...withNote });
    } else if (kind === 'unpaid' && unpaidReason !== null) {
      onConfirm({ kind: 'unpaid', reason: unpaidReason, ...withNote });
    }
  };

  let onConfirmTap: (() => void) | undefined = confirm;
  if (blockedReason !== null) onConfirmTap = onBlockedTap;
  else if (reason === null) onConfirmTap = undefined;

  const chips =
    kind === 'cancel'
      ? CANCEL_REASON_OPTIONS.map((code) => (
          <button
            key={code}
            type="button"
            className="btn"
            aria-pressed={cancelReason === code}
            onClick={() => {
              setCancelReason(code);
              onChosen?.();
            }}
          >
            {REASON_LABEL[code]}
          </button>
        ))
      : unpaidReasonOptions(target.orderType).map((code) => (
          <button
            key={code}
            type="button"
            className="btn"
            aria-pressed={unpaidReason === code}
            onClick={() => {
              setUnpaidReason(code);
              onChosen?.();
            }}
          >
            {REASON_LABEL[code]}
          </button>
        ));

  return (
    <>
      {/* Tipp neben das Grund-Blatt führt zurück zum Detail-Blatt (Prototyp); Tastatur hat Escape
          und „Zurück“, deshalb bleibt der Schleier aus Fokus und Zugänglichkeitsbaum. */}
      <div className="scrim" aria-hidden="true" onClick={onBack} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss */}
      <aside
        className="sheet sheet--line"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        inert={asking}
        onKeyDown={keepFocusInside}
      >
        <SheetHead titleId={titleId} title={text.title} headingRef={headingRef} onBack={onBack} />
        <p className="cancel__what">
          <b>
            {target.orderNumber} · {ORDER_TYPE_LABEL[target.orderType]}
          </b>
          {who !== undefined && who !== null ? ` · ${who}` : null}
          {detail !== null ? ` · ${formatCents(detail.total_cents)}` : null}
          {detail !== null && detail.manual_total !== null ? ' · Preis von Hand' : null}
        </p>
        <div className="note note--info">
          <NoteIcon />
          <div>
            <b>{text.noteTitle}</b>
            <span>{text.noteText}</span>
          </div>
        </div>
        <div className="cancel">
          <h3 className="form__title" id={reasonTitleId}>
            Grund
          </h3>
          <div className="chips" role="group" aria-labelledby={reasonTitleId}>
            {chips}
          </div>
          {reason === 'sonstiges' ? (
            <div className="field">
              <label className="field__label" htmlFor={noteId}>
                Was ist passiert? <span className="field__opt">· freiwillig</span>
              </label>
              <textarea
                className="field__input field__input--area"
                id={noteId}
                rows={2}
                maxLength={MAX_END_REASON_NOTE_LENGTH}
                aria-describedby={`${noteHintId} ${noteCountId}`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <p className="field__hint" id={noteHintId}>
                Bitte keine Namen, Telefonnummern oder Adressen.
              </p>
              <p className="field__hint" id={noteCountId}>
                {note.length} von {MAX_END_REASON_NOTE_LENGTH} Zeichen
              </p>
            </div>
          ) : null}
        </div>
        <div className="sheet__actions">
          {failure !== null ? (
            <p className="blocked" role="alert">
              {COMMAND_FAILURE_TEXT[failure]}
            </p>
          ) : null}
          {whyText !== null ? (
            <p className="blocked" id={whyId}>
              {whyText}
            </p>
          ) : null}
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-disabled={whyText !== null ? true : undefined}
            aria-describedby={whyText !== null ? whyId : undefined}
            aria-busy={busy}
            onClick={onConfirmTap}
          >
            {text.confirm}
          </button>
        </div>
        <BlockedSaidRegion said={blockedSaid} />
      </aside>
    </>
  );
}
