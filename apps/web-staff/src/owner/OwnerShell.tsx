import { useEffect, useRef } from 'react';

// Inhalt des Inhaberbereichs, nachgeladen, damit das Tablet schlank bleibt (ADR 0050 Punkt 4). Die Fachseiten
// sind noch nicht gebaut; die Seite sagt das und zeigt nichts, was das Backend nicht hat.
export function OwnerShell() {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <main className="empty">
      <h1 ref={headingRef} tabIndex={-1}>
        Inhaberbereich
      </h1>
      <p>Dieser Bereich ist noch im Aufbau. Tipp aufs Logo meldet dich ab.</p>
    </main>
  );
}
