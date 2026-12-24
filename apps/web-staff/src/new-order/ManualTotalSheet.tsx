import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import { useOutageCause, type OutageCause } from '../connectivity/outage-cause';
import { MAX_ORDER_TOTAL_CENTS, type Cents } from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { formatCents } from '../orders/format';
import { SheetHead } from '../SheetHead';
import { euroInputText, parseEuroInput } from './money-input';
import {
  MANUAL_TOTAL_EQUAL_TEXT,
  MANUAL_TOTAL_PENDING_TEXT,
  MANUAL_TOTAL_UNAVAILABLE_TEXT,
  type ManualTotalFacts,
  type ManualTotalOutcome,
  type ManualTotalSumState,
} from './use-manual-total';
import { useSheetTapGuard } from './use-sheet-tap-guard';

// Blatt „Gesamtpreis ändern“ (ADR 0046, ADR 0048 §8; Prototyp annahme-bestellung `totalSheet`): ein Feld
// für den Betrag in Euro, vorbelegt mit dem zahlbaren Betrag beim Öffnen; darüber die berechnete Summe der
// aktuellen Antwort des Servers (ohne Verbindung keine). Ist der Betrag gleich der berechneten Summe oder
// steht gerade keine Summe da, bleibt das Blatt offen und sagt es sichtbar am Feld, in einer dauerhaft
// vorhandenen Status-Region. Die Hinweise sind aus dem aktuellen Stand abgeleitet: „wird berechnet“ nur,
// solange gerechnet wird, „entspricht der berechneten Summe“ nur, solange die aktuelle Summe gleich dem
// getippten Betrag ist; ohne Verbindung steht nur der Offline-Hinweis. Das Blatt wandelt nur den Text in
// Cent (`parseEuroInput`); ob der Betrag gilt, sagt danach die Vorschau des Servers (Regel 5). Kein Grund-Feld: Freitext dürfte nie ins Ereignis
// (ADR 0046). Fokus beim Öffnen auf der Überschrift, Tab kreist im Blatt, die Seite dahinter ist inert.
// Escape, Schleier, „Abbrechen“ und die Zurück-Geste schließen ohne Wirkung. Ohne Verbindung bleibt das
// Blatt offen, „Übernehmen“ ist gesperrt und nennt den Grund (ADR 0013). Tipp-Schutz der Blätter
// (`useSheetTapGuard`) für Knöpfe und Schleier.

const MANUAL_TOTAL_OUTAGE_TEXT: Readonly<Record<OutageCause, string>> = {
  offline: 'Keine Verbindung — Betrag kann nicht geprüft werden.',
  degraded: 'Server gestört — Betrag kann nicht geprüft werden.',
};

const INVALID_TEXT = `Betrag in Euro eingeben, z. B. 12,50 — höchstens zwei Nachkommastellen und höchstens ${formatCents(MAX_ORDER_TOTAL_CENTS)}.`;

// Letzter Tipp auf „Übernehmen“, der nichts geändert hat: gleich der berechneten Summe (mit dem Betrag)
// oder ohne Summe; bis zur nächsten Eingabe.
type Attempt = { readonly kind: 'equal'; readonly cents: Cents } | { readonly kind: 'pending' };

export function ManualTotalSheet({
  initialCents,
  withDeliveryFee,
  facts,
  sumState,
  isSet,
  onApply,
  onRevert,
  onDismiss,
}: {
  // Vorbelegung: der zahlbare Betrag beim Öffnen.
  readonly initialCents: Cents;
  // Lieferung: der Betrag enthält die Liefergebühr.
  readonly withDeliveryFee: boolean;
  // Beträge der aktuellen Antwort; `null`: gerade keine (offline, wird berechnet, nicht verfügbar).
  readonly facts: ManualTotalFacts | null;
  readonly sumState: ManualTotalSumState;
  // Am Entwurf ist ein Betrag gesetzt: dann gibt es „Zurücknehmen“.
  readonly isSet: boolean;
  readonly onApply: (cents: Cents) => ManualTotalOutcome;
  readonly onRevert: () => void;
  // Escape, Schleier und „Abbrechen“.
  readonly onDismiss: () => void;
}) {
  const titleId = useId();
  const computedId = useId();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const statusId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [text, setText] = useState(() => euroInputText(initialCents));
  const [invalid, setInvalid] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const offline = sumState === 'offline';
  const cause = useOutageCause();
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismissRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Ohne Verbindung steht der Grund schon in der Status-Region; nichts wird übernommen.
  const submit = () => {
    if (offline) return;
    const cents = parseEuroInput(text);
    if (cents === null) {
      setInvalid(true);
      setAttempt(null);
      return;
    }
    const outcome = onApply(cents);
    setAttempt(
      outcome === 'equal'
        ? { kind: 'equal', cents }
        : outcome === 'pending'
          ? { kind: 'pending' }
          : null,
    );
  };

  const { onPointerDown: touch, counts } = useSheetTapGuard();
  const onApplyClick = (event: MouseEvent) => {
    if (counts(event)) submit();
  };
  const onRevertClick = (event: MouseEvent) => {
    if (counts(event)) onRevert();
  };
  const onCancelClick = (event: MouseEvent) => {
    if (counts(event)) onDismissRef.current();
  };
  const onScrim = (event: MouseEvent) => {
    if (counts(event)) onDismissRef.current();
  };
  // Enter im Feld wie „Übernehmen“: die Bildschirmtastatur bietet dafür „Fertig“ (`enterKeyHint`).
  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submit();
  };

  // Ohne Verbindung kein Betrag des Servers im Blatt (ADR 0013); der Offline-Hinweis steht darunter.
  const computedText =
    sumState === 'offline'
      ? null
      : sumState === 'pending'
        ? 'Summe wird berechnet …'
        : facts === null || sumState === 'unavailable'
          ? MANUAL_TOTAL_UNAVAILABLE_TEXT
          : facts.deliveryFeeCents === null
            ? `berechnet: ${formatCents(facts.computedCents)}`
            : `berechnet: ${formatCents(facts.computedCents)} (inkl. Liefergebühr ${formatCents(facts.deliveryFeeCents)})`;
  // Abgeleitet aus dem aktuellen Stand, nicht gemerkt.
  const statusText = offline
    ? MANUAL_TOTAL_OUTAGE_TEXT[cause]
    : attempt?.kind === 'pending' && sumState === 'pending'
      ? MANUAL_TOTAL_PENDING_TEXT
      : attempt?.kind === 'equal' && facts !== null && facts.computedCents === attempt.cents
        ? MANUAL_TOTAL_EQUAL_TEXT
        : '';
  const fieldDescribedBy = [hintId, invalid ? errorId : null, statusText === '' ? null : statusId]
    .filter((id) => id !== null)
    .join(' ');

  return (
    <>
      <div className="scrim" aria-hidden="true" onPointerDown={touch} onClick={onScrim} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={offline ? statusId : computedId}
        onKeyDown={keepFocusInside}
        onPointerDown={touch}
      >
        <SheetHead titleId={titleId} title="Gesamtpreis ändern" headingRef={headingRef} />
        {computedText === null ? null : (
          <p id={computedId} className="sheet__hint">
            {computedText}
          </p>
        )}
        <div className="field">
          <label className="field__label" htmlFor={inputId}>
            Gesamtpreis in Euro
          </label>
          <input
            className="field__input"
            id={inputId}
            type="text"
            inputMode="decimal"
            enterKeyHint="done"
            autoComplete="off"
            value={text}
            aria-invalid={invalid || undefined}
            aria-describedby={fieldDescribedBy}
            onChange={(event) => {
              setText(event.target.value);
              setInvalid(false);
              setAttempt(null);
            }}
            // Vorbelegung markiert: der neue Betrag ersetzt sie beim Tippen.
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={onFieldKey}
          />
          <p className="form__hint" id={hintId}>
            Das zahlt der Kunde{withDeliveryFee ? ', mit Liefergebühr' : ''}.
          </p>
        </div>
        <p id={statusId} role="status" className={offline ? 'blocked' : 'sheet__hint'}>
          {statusText}
        </p>
        {invalid ? (
          <p className="blocked" id={errorId} role="alert">
            {INVALID_TEXT}
          </p>
        ) : null}
        <div className="sheet__actions">
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-disabled={offline || undefined}
            aria-describedby={offline ? statusId : undefined}
            onClick={onApplyClick}
          >
            Übernehmen
          </button>
          <div className="secondary">
            {isSet ? (
              <button type="button" className="btn" onClick={onRevertClick}>
                Zurücknehmen
              </button>
            ) : null}
            <button type="button" className="btn" onClick={onCancelClick}>
              Abbrechen
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
