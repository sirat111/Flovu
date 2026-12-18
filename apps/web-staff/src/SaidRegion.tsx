import { useState } from 'react';

// Eine Ansage für Vorleser. Jede ist ein eigenes Objekt: Auch ein gleicher Text gilt damit wieder als neu.
export interface Said {
  readonly text: string;
}

// Ansage-Region der Hülle: steht immer im Baum. Hörte sie gerade niemand (`silent`: ein Blatt liegt offen, eine andere
// Ansicht ist zu sehen), wartet die jüngste Ansage und kommt danach einmal.
export function SaidRegion({
  said,
  silent,
}: {
  readonly said: Said | null;
  readonly silent: boolean;
}) {
  const [heard, setHeard] = useState<{ readonly said: Said | null; readonly key: number }>({
    said: null,
    key: 0,
  });
  if (!silent && said !== heard.said) setHeard({ said, key: heard.key + 1 });
  return (
    <p className="visually-hidden" role="status">
      {heard.said === null ? null : <span key={heard.key}>{heard.said.text}</span>}
    </p>
  );
}
