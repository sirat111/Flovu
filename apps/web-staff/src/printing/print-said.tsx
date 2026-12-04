import { createContext, useContext, useEffect, useState } from 'react';

// Wohin die Ansage zum Druck geht. Beide Detailblätter sind modale Dialoge (`aria-modal`): Vorleser blenden dann alles
// außerhalb aus, auch die Region der Hülle. Solange ein Blatt offen ist, sagt deshalb dessen eigene Region an, sonst die
// der Hülle — nie beide, damit nichts doppelt zu hören ist. Ein Blatt meldet sich mit `SheetPrintSaidRegion` an.
// Liegt eine weitere modale Ebene über Seite oder Blatt (Rückfrage, Grund-Blatt, „Bestellung ändern“ …), hört keine
// dieser Regionen jemand: Die Ebene meldet sich mit `useHoldPrintSaid` an, und bis sie zu ist, wird nichts angesagt.
// Danach sagt die dann oberste Region, was seither neu ist.

export interface PrintSaid {
  // Fortlaufend, damit auch ein gleicher Text wieder als neu eingefügt wird.
  readonly id: number;
  readonly text: string;
  // Beim Ansagen war ein Blatt offen: seine Region sagt es, nicht die der Hülle.
  readonly inSheet: boolean;
}

export interface PrintSaidChannel {
  readonly said: PrintSaid | null;
  // Ein Blatt ist offen; der Rückgabewert meldet es wieder ab.
  readonly claim: () => () => void;
  // Eine modale Ebene liegt darüber; der Rückgabewert meldet sie wieder ab.
  readonly hold: () => () => void;
}

export const PrintSaidContext = createContext<PrintSaidChannel | null>(null);

// Ansage-Region im Blatt: steht ab dem ersten Zeichnen leer im Baum, damit ein Vorleser den Eintrag hört. Sie zeigt nur,
// was nach ihrem Einhängen angesagt wird; eine ältere Ansage gehörte einem früheren Blatt. Ohne Ansage zum Druck darüber
// (keine Hülle) fehlt sie.
export function SheetPrintSaidRegion() {
  const channel = useContext(PrintSaidContext);
  const claim = channel?.claim;
  useEffect(() => claim?.(), [claim]);
  const [mountedAfter] = useState(() => channel?.said?.id ?? 0);
  if (channel === null) return null;
  const { said } = channel;
  return (
    <p role="alert" className="visually-hidden">
      {said !== null && said.inSheet && said.id > mountedAfter ? (
        <span key={said.id}>{said.text}</span>
      ) : null}
    </p>
  );
}

// Solange `active` gilt, liegt eine modale Ebene über Seite oder Blatt: Ansagen zum Druck warten, bis sie zu ist.
export function useHoldPrintSaid(active: boolean): void {
  const hold = useContext(PrintSaidContext)?.hold;
  useEffect(() => (active ? hold?.() : undefined), [active, hold]);
}
