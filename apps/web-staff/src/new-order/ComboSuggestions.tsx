import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { DisclosureIcon } from '../icons';
import { formatCents } from '../orders/format';
import { COMBO_AGAIN_TEXT, comboTitle, type SuggestionRow } from './ticket-combos';

// Kombi-Vorschläge als ruhige Hinweiszeile direkt über der Summe (Prototyp annahme-bestellung `comboHint`, ADR 0065):
// kein Ton, keine Unterbrechung, der größte Vorschlag oben, weitere aufklappbar. Name und Ersparnis nennt
// der Server. Kurz nach „Wählen“ (`busy`) nimmt die Zeile keinen Tipp an: Sonst wählte ein Doppel-Tipp den nächsten
// Vorschlag, der an dieselbe Stelle rückt. „Wählen“ hat die Höhe eines Standardknopfs (52 px). `againOfferId`: Diese
// Kombi ist eben aufgelöst und passt noch. Sehend sagt das die Zeile selbst („passt · spart … · Wählen“); nur für
// Vorleser steht dazu, dass hier neu gewählt wird. Sichtbar kostete der Satz Zeilen, die dem Fuß fehlten.
export function ComboSuggestions({
  rows,
  busy,
  expanded,
  onToggle,
  onPick,
  onFocusLost,
  againOfferId = null,
}: {
  readonly rows: readonly SuggestionRow[];
  // Gesperrt: kurz nach „Wählen“ und solange neu gerechnet wird.
  readonly busy: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onPick: (row: SuggestionRow) => void;
  // Ein Knopf der Zeile verschwindet, während er den Fokus hat (Vorschlag gilt nicht mehr, Fehler): dann zum Zettel.
  readonly onFocusLost: () => void;
  readonly againOfferId?: string | null;
}) {
  const restId = useId();
  const lostRef = useRef(onFocusLost);
  useLayoutEffect(() => {
    lostRef.current = onFocusLost;
  });
  const [top, ...rest] = rows;
  if (top === undefined) return null;
  const row = (entry: SuggestionRow) => {
    const again = entry.again ? ' noch einmal' : '';
    const title = comboTitle(entry.suggestion.name);
    return (
      <div className="combo-hint__row" key={entry.key}>
        <p className="combo-hint__text">
          <b>
            {title} passt{again}
          </b>{' '}
          · spart {formatCents(entry.suggestion.saving_cents)}
          {entry.split === null ? null : <small>Teilt auf: {entry.split} in der Kombi</small>}
          {entry.key === againOfferId ? (
            <span className="visually-hidden"> {COMBO_AGAIN_TEXT}</span>
          ) : null}
        </p>
        <GuardedButton
          className="btn"
          data={{ 'data-combo-pick': entry.key }}
          disabled={busy}
          lostRef={lostRef}
          onClick={() => onPick(entry)}
        >
          {/* Der ganze Name in einem versteckten Stück (wie „Zurücknehmen“). */}
          <span aria-hidden="true">Wählen</span>
          <span className="visually-hidden">{`Wählen: ${title}${again}`}</span>
        </GuardedButton>
      </div>
    );
  };
  return (
    <div
      className="combo-hint"
      role="group"
      aria-label="Kombi-Vorschläge"
      aria-busy={busy || undefined}
    >
      {row(top)}
      {rest.length === 0 ? null : (
        <>
          <GuardedButton
            className="combo-hint__more"
            data={{ 'aria-expanded': expanded, 'aria-controls': restId }}
            disabled={false}
            lostRef={lostRef}
            onClick={onToggle}
          >
            <DisclosureIcon />
            {rest.length === 1 ? '1 weitere Kombi passt' : `${rest.length} weitere Kombis passen`}
          </GuardedButton>
          <div className="combo-hint__rest" id={restId} hidden={!expanded}>
            {rest.map(row)}
          </div>
        </>
      )}
    </div>
  );
}

// Der zuletzt gezeichnete Rückruf: Beim Aufräumen gilt der aktuelle, nicht der beim Einhängen.
function callLatest(ref: RefObject<() => void>): void {
  ref.current();
}

// Ein Knopf, der beim Verschwinden mit Fokus den Fokus weitergibt (`lostRef`), statt ihn ins Leere fallen zu lassen.
// Das Aufräumen läuft, solange der Knopf noch im Baum steht und den Fokus hält.
function GuardedButton({
  className,
  data,
  disabled,
  lostRef,
  onClick,
  children,
}: {
  readonly className: string;
  readonly data: Readonly<Record<string, string | boolean>>;
  readonly disabled: boolean;
  readonly lostRef: RefObject<() => void>;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current;
    return () => {
      if (button !== null && document.activeElement === button) callLatest(lostRef);
    };
  }, [lostRef]);
  return (
    <button
      ref={ref}
      type="button"
      className={className}
      {...data}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onClick();
      }}
    >
      {children}
    </button>
  );
}
