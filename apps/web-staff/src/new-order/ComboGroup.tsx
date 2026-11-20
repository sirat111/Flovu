import { useId } from 'react';
import type { QuoteLine } from '@fluvo/schemas';
import { formatCents } from '../orders/format';
import type { TicketLine } from './ticket-line';
import {
  COMBO_CARRIED_TEXT,
  COMBO_PART_REJECTED_TEXT,
  COMBO_WAITING_TEXT,
  comboPriceOf,
  comboTitle,
  type ComboGroupView,
} from './ticket-combos';

// Gewählte Kombi auf dem Bestellzettel als Block an der Stelle ihres ersten Teils, wie auf dem Bon (Prototyp
// annahme-bestellung `comboGroup`): Name und Kombipreis vom Server, darunter die Teile mit dem, was ihre Zeile
// obendrauf trägt (`on_top_cents` des Servers, rechts wie im Detail); ein Teil ohne Aufpreis heißt für Vorleser „im
// Kombipreis“. Extras stehen nur als „+ Name“ da, ihr Aufpreis steckt schon im Betrag rechts; inklusive Beläge tragen
// „(inkl.)“. Ein Teil antippen öffnet „Extras und Notiz“; Menge und Entfernen gibt es nur über „Kombi lösen“, weil
// jedes Teil genau ein Stück ist. Lehnt der Server die Wahl ab, steht der Grund an der Gruppe und hängt an „Kombi
// lösen“; die Teile stehen dann mit ihrem Kartenpreis da. Beim Ändern trägt eine übernommene Gruppe unter dem Kopf
// „Übernommen, Preise wie bestellt“. Hier wird nichts gerechnet (Regel 5).

export interface ComboPart {
  readonly line: TicketLine;
  // Zeile der Rechnung zu diesem Teil, nur wenn sie zum Zettel passt.
  readonly serverLine: QuoteLine | undefined;
  // Grund an der Position (Artikel aus, Wahl fehlt); `null`: keiner.
  readonly rejected: string | null;
  // An diesem Teil scheitert die Wahl.
  readonly blamed: boolean;
  // Was die Zeile zum Anteil obendrauf trägt, wie der Server es nennt; `null`: Er rechnet die Gruppe gerade nicht.
  readonly onTopCents: number | null;
}

// „(inkl.)“ liest ein Vorleser als Abkürzung; er hört „inklusive“.
function Included() {
  return (
    <>
      {' '}
      <span aria-hidden="true">(inkl.)</span>
      <span className="visually-hidden">(inklusive)</span>
    </>
  );
}

// Extras eines Teils: mit Rechnung aus ihr, nur „+ Name“ und bei einem inklusiven Belag „(inkl.)“; sonst wie an jeder
// Position.
function PartExtras({
  line,
  serverLine,
  applied,
}: {
  readonly line: TicketLine;
  readonly serverLine: QuoteLine | undefined;
  readonly applied: boolean;
}) {
  if (serverLine === undefined) {
    return line.extras.length === 0 ? null : <small>{line.extras.join(', ')}</small>;
  }
  const removals = serverLine.removals_snapshot.map((removal) => `− ${removal.name}`);
  const options = serverLine.options_snapshot;
  if (removals.length === 0 && options.length === 0) return null;
  return (
    <small>
      {removals.join(', ')}
      {removals.length > 0 && options.length > 0 ? ', ' : null}
      {options.map((option, at) => (
        <span key={`${option.name}-${at}`}>
          {at > 0 ? ', ' : null}+ {option.name}
          {applied && option.included === true ? <Included /> : null}
        </span>
      ))}
    </small>
  );
}

// Rechts am Teil: in einer angewandten Kombi der Aufpreis vom Server, sonst der Zeilenbetrag nach Karte.
function PartSum({ part }: { readonly part: ComboPart }) {
  if (part.onTopCents !== null) {
    return (
      <span className="cart__sum">
        {part.onTopCents > 0 ? (
          `+${formatCents(part.onTopCents)}`
        ) : (
          <span className="visually-hidden">im Kombipreis</span>
        )}
      </span>
    );
  }
  return (
    <span className="cart__sum">
      {part.serverLine === undefined ? null : formatCents(part.serverLine.line_total_cents)}
    </span>
  );
}

export function ComboGroup({
  view,
  parts,
  why,
  onEditLine,
  onRelease,
}: {
  readonly view: ComboGroupView;
  readonly parts: readonly ComboPart[];
  // Grund an der Gruppe, wenn der Server genau diese Wahl ablehnt; sonst `null`.
  readonly why: string | null;
  // Teil antippen öffnet das Positionsblatt; fehlt er (gesperrte Eingabe), ist es kein Knopf.
  readonly onEditLine: ((lineId: string) => void) | undefined;
  readonly onRelease: ((comboId: string) => void) | undefined;
}) {
  const nameId = useId();
  const whyId = useId();
  const waitId = useId();
  const { state } = view;
  const applied = state.kind === 'applied';
  const off = state.kind === 'rejected' || state.kind === 'waiting';
  const price = comboPriceOf(view);
  const title = comboTitle(view.name);
  return (
    <li className="cart__combo">
      <div className={off ? 'combo combo--off' : 'combo'} role="group" aria-labelledby={nameId}>
        <div className="combo__head">
          <h3 className="combo__name" id={nameId}>
            <span className="combo__word">Kombi</span>
            {view.name === '' ? null : ` ${view.name}`}
          </h3>
          <span className="combo__price">
            {price !== null ? formatCents(price) : off ? 'gilt nicht' : null}
          </span>
        </div>
        {view.combo.carriedGroupNo === undefined ? null : (
          <p className="combo__desc">{COMBO_CARRIED_TEXT}</p>
        )}
        <ul className="combo__parts" aria-label={`Teile der ${title}`}>
          {parts.map((part) => {
            const content = (
              <>
                <span className="cart__name">{part.line.label}</span>
                {part.rejected === null ? null : (
                  <small className="cart__off">{part.rejected}</small>
                )}
                {part.line.open === null ? null : (
                  <small className="cart__off">{part.line.open}</small>
                )}
                {part.blamed ? (
                  <small className="cart__off">{COMBO_PART_REJECTED_TEXT}</small>
                ) : null}
                <PartExtras line={part.line} serverLine={part.serverLine} applied={applied} />
                {part.line.note === '' ? null : (
                  <small className="itemnote">Notiz: {part.line.note}</small>
                )}
              </>
            );
            return (
              <li key={part.line.lineId} className="combo__part">
                {onEditLine === undefined ? (
                  <div className="cart__what">{content}</div>
                ) : (
                  <button
                    type="button"
                    className="cart__what"
                    data-edit-line-id={part.line.lineId}
                    onClick={() => onEditLine(part.line.lineId)}
                  >
                    {content}
                    <span className="visually-hidden">: Extras und Notiz</span>
                  </button>
                )}
                <PartSum part={part} />
              </li>
            );
          })}
        </ul>
        {why !== null ? (
          <p className="blocked" id={whyId}>
            {why}
          </p>
        ) : state.kind === 'waiting' ? (
          <p className="combo__wait" id={waitId}>
            {COMBO_WAITING_TEXT}
          </p>
        ) : null}
        {onRelease === undefined ? null : (
          <button
            type="button"
            className="btn"
            data-combo-release={view.combo.comboId}
            aria-describedby={why !== null ? whyId : state.kind === 'waiting' ? waitId : undefined}
            onClick={() => onRelease(view.combo.comboId)}
          >
            {/* Der ganze Name in einem versteckten Stück (wie „Zurücknehmen“): Ein versteckter Zusatz allein bekäme in
                Chrome ein Leerzeichen davor. */}
            <span aria-hidden="true">Kombi lösen</span>
            <span className="visually-hidden">
              {view.name === '' ? 'Kombi lösen' : `Kombi lösen: ${view.name}`}
            </span>
          </button>
        )}
      </div>
    </li>
  );
}
