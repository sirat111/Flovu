import { useId } from 'react';
import type { BusinessDayClosingResponse, ClosingActor } from '@fluvo/schemas';
import { formatCents } from '../orders/format';

// Zahlen des Tages und Storno je Person auf der Seite Tagesabschluss (Prototyp `figures()`). Gezählt wird dieselbe
// Tagesmenge wie auf der Übersicht; die Summe laut Bons rechnet der Server. fluvo kassiert nicht (ADR 0033), deshalb
// der Hinweis darunter.

const ACTOR_LABEL: Readonly<Record<Exclude<ClosingActor['kind'], 'staff'>, string>> = {
  voice: 'KI am Telefon',
  device: 'Gerät',
  system: 'System',
  operator: 'Betreiber',
  website: 'Website',
  unknown: 'Unbekannt',
};

function actorLabel(who: ClosingActor): string {
  if (who.kind === 'staff') return who.name ?? 'Unbekannte Person';
  return ACTOR_LABEL[who.kind];
}

export function ClosingFigures({ closing }: { readonly closing: BusinessDayClosingResponse }) {
  const ids = useId();
  const { counts } = closing;
  // Jede Bestellung der Tagesmenge ist offen, storniert, ohne Übergabe beendet oder übergeben (Zustände des Piloten).
  const handedOver = counts.orders - counts.open - counts.cancelled - counts.ended_unpaid;
  const figuresId = `${ids}-figures`;
  const peopleId = `${ids}-people`;
  return (
    <>
      <section className="panel" aria-labelledby={figuresId}>
        <h2 id={figuresId}>Zahlen des Tages</h2>
        <dl className="stats">
          <div>
            <dt>Bestellungen</dt>
            <dd>{counts.orders}</dd>
          </div>
          <div>
            <dt>Geliefert oder abgeholt</dt>
            <dd>{handedOver}</dd>
          </div>
          <div>
            <dt>Storniert</dt>
            <dd>{counts.cancelled}</dd>
          </div>
          <div>
            <dt>Nicht abgeholt oder zugestellt</dt>
            <dd>{counts.ended_unpaid}</dd>
          </div>
        </dl>
        <p className="panel__hint">{`Noch offen: ${counts.open}.`}</p>
        <p className="sumline">
          <span>Summe laut Bons, geliefert oder abgeholt</span>
          <span className="visually-hidden">: </span>
          <b>{formatCents(closing.completed_total_cents)}</b>
        </p>
        <p className="panel__hint">Summe der Bons, nicht das Geld in der Kasse.</p>
      </section>
      <section className="panel" aria-labelledby={peopleId}>
        <h2 id={peopleId}>Storno und Nicht abgeholt je Person</h2>
        {closing.by_person.length === 0 ? (
          <p className="panel__hint">
            {closing.is_today ? 'Heute nichts.' : 'An diesem Tag nichts.'}
          </p>
        ) : (
          <table className="byperson">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col" className="num">
                  Storniert
                </th>
                <th scope="col" className="num">
                  Nicht abgeholt oder zugestellt
                </th>
              </tr>
            </thead>
            <tbody>
              {closing.by_person.map((row, index) => (
                // Zwei Personen können gleich heißen; die Reihenfolge des Servers ist fest.
                <tr key={index}>
                  <th scope="row">{actorLabel(row.who)}</th>
                  <td className="num">{row.cancelled}</td>
                  <td className="num">{row.ended_unpaid}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
